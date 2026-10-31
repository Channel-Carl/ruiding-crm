import {
  ASSET_AUDIT_COLUMNS,
  assetStoredSnapshot,
  assetHistoryAudit,
} from '../../db/transaction/asset-audit';
import {
  beijingCalendarDate,
  type AssetLifecycleStatus,
  type AssetSourceType,
  type WarrantyStartRule,
  type WarrantyViewStatus,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText, firstOrganizationUnitId } from '../../lib/form-defaults';
import { normalizeBrand, normalizeModel, normalizeSerial } from '../../lib/asset-normalize';
import { escapeLike } from '../../lib/query';
import {
  computeWarrantyUntil,
  deriveWarrantyViewStatus,
  resolveWarrantyStartDate,
} from '../../lib/warranty';
import {
  auditStatement,
  guardedAuditStatement,
  auditObjectSql,
} from '../../db/transaction/audit-and-settings';
import { isGuardedAuditFailure, runGuardedBatch } from '../../db/transaction/guarded-batch';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  AssetRepository,
  type AssetHistoryRow,
  type AssetRow,
  assetSortColumn,
} from '../../db/repositories/asset.repository';
import {
  ContractRepository,
  type ContractItemRow,
  type ContractRow,
} from '../../db/repositories/contract.repository';
import { OrganizationRepository } from '../../db/repositories/organization.repository';
import { ProductMaintenanceRepository } from '../../db/repositories/product-maintenance.repository';

export interface ServiceBase {
  actor: AccountRow;
  now: string;
  requestId: string;
  ipHash: string | null;
}

export function toPublicAsset(row: AssetRow, nowIso: string) {
  const warrantyView: WarrantyViewStatus = deriveWarrantyViewStatus({
    warrantyStartDate: row.warranty_start_date,
    warrantyUntil: row.warranty_until,
    lifecycleStatus: row.lifecycle_status,
    nowIso,
  });
  return {
    id: row.id,
    sourceType: row.source_type as AssetSourceType,
    contractItemId: row.contract_item_id,
    productId: row.product_id,
    brand: row.brand,
    model: row.model,
    serialNo: row.serial_no,
    ownerOrganizationUnitId: row.owner_organization_unit_id,
    installedOrganizationUnitId: row.installed_organization_unit_id,
    custodianContactId: row.custodian_contact_id,
    quantity: row.quantity,
    purchaseDate: row.purchase_date,
    deliveryDate: row.delivery_date,
    installDate: row.install_date,
    acceptanceDate: row.acceptance_date,
    warrantyStartDate: row.warranty_start_date,
    warrantyUntil: row.warranty_until,
    lifecycleStatus: row.lifecycle_status as AssetLifecycleStatus,
    serviceOwnerAccountId: row.service_owner_account_id,
    lastServiceDate: row.last_service_date,
    nextServiceDueDate: row.next_service_due_date,
    conditionNote: row.condition_note,
    remark: row.remark,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    contractId: row.source_contract_id ?? null,
    contractNo: row.contract_no ?? null,
    endUserName: null as string | null,
    endUserOrganizationLabel: null as string | null,
    derived: { warrantyView },
  };
}

function toPublicHistory(row: AssetHistoryRow) {
  return {
    id: row.id,
    eventType: row.event_type,
    eventDate: row.event_date,
    fromOrganizationUnitId: row.from_organization_unit_id,
    toOrganizationUnitId: row.to_organization_unit_id,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    description: row.description,
    createdByAccountId: row.created_by_account_id,
    createdAt: row.created_at,
  };
}

function assetSnapshot(row: AssetRow) {
  return Object.fromEntries(
    Object.entries(ASSET_AUDIT_COLUMNS).map(([key, column]) => [
      key,
      row[column as keyof AssetRow],
    ]),
  );
}
export class AssetService {
  constructor(private readonly db: D1Database) {}

  private maintenanceDefaults(input: ServiceBase, operationId: string, generated: boolean) {
    return new ProductMaintenanceRepository(this.db).initializeStatements(
      {
        sql: `a.id IN (SELECT entity_id FROM audit_log WHERE action='asset.create'
        AND json_extract(after_json,'$._audit.${generated ? 'causedByOperationId' : 'operationId'}')=?)`,
        params: [operationId],
      },
      {
        accountId: input.actor.id,
        createdAt: input.now,
        requestId: input.requestId,
        ipHash: input.ipHash,
        metadata: { causedByOperationId: operationId },
      },
    );
  }

  private repo(): AssetRepository {
    return new AssetRepository(this.db);
  }

  private historyAudit(input: ServiceBase, operationId: string) {
    const audit = assetHistoryAudit(
      {
        accountId: input.actor.id,
        requestId: input.requestId,
        ipHash: input.ipHash,
        createdAt: input.now,
      },
      operationId,
    );
    return this.db.prepare(audit.sql).bind(...audit.params);
  }

  private async loadMutable(id: number, rowVersion: number): Promise<AssetRow> {
    const row = await this.repo().findById(id);
    if (!row || row.archived_at) {
      throw new AppError('NOT_FOUND', '找不到这台设备。请返回列表刷新后再打开。');
    }
    if (row.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    return row;
  }

  private validateSourceRules(input: {
    sourceType: AssetSourceType;
    contractItemId?: number | null;
  }) {
    if (input.sourceType === 'our_contract' && !input.contractItemId) {
      throw new AppError(
        'ASSET_SOURCE_CONTRACT_REQUIRED',
        '我方合同设备必须选对应的合同产品行，请补上后再保存',
      );
    }
    if (input.sourceType !== 'our_contract' && input.contractItemId) {
      throw new AppError(
        'VALIDATION_ERROR',
        '竞品或其他来源的设备不要关联我方合同明细。请清空合同明细后再保存',
      );
    }
  }

  private validateSerialQuantity(serialNo: string | null | undefined, quantity: number) {
    if (serialNo && quantity !== 1) {
      throw new AppError(
        'VALIDATION_ERROR',
        '填了序列号时，数量只能是 1。请改成 1 台，或去掉序列号',
      );
    }
  }

  private async assertSerialUnique(
    brandNorm: string,
    serialNorm: string | null,
    excludeId = 0,
  ): Promise<void> {
    if (!serialNorm) return;
    const dup = await this.db
      .prepare(
        `SELECT id FROM asset WHERE brand_normalized = ? AND serial_no_normalized = ?
           AND archived_at IS NULL AND id != ?`,
      )
      .bind(brandNorm, serialNorm, excludeId)
      .first<{ id: number }>();
    if (dup) {
      throw new AppError('ASSET_SERIAL_DUPLICATE', '这个序列号已经在用，请核对后换一个');
    }
  }

  private validateDateSequence(input: {
    deliveryDate: string | null;
    installDate: string | null;
    acceptanceDate: string | null;
    strict?: boolean;
  }) {
    const { deliveryDate: d, installDate: i, acceptanceDate: a } = input;
    if (d && i && i < d) {
      throw new AppError(
        'ASSET_DATE_SEQUENCE_INVALID',
        '安装日期不能早于交付日期。请改成交付当天或之后。',
      );
    }
    if (i && a && a < i) {
      throw new AppError(
        'ASSET_DATE_SEQUENCE_INVALID',
        '验收日期不能早于安装日期。请改成安装当天或之后。',
      );
    }
    if (d && a && a < d && input.strict) {
      throw new AppError(
        'ASSET_DATE_SEQUENCE_INVALID',
        '验收日期不能早于交付日期。请改成交付当天或之后。',
      );
    }
  }

  private async allocationSyncStatements(
    input: ServiceBase & {
      contractItemId: number;
      assetId: number;
      next: { brand: string; model: string; serialNo: string | null };
      operationId: string;
    },
  ) {
    const assets = await this.db
      .prepare(
        'SELECT id,product_id,brand,model,serial_no,serial_no_normalized,row_version FROM asset WHERE contract_item_id=? AND archived_at IS NULL ORDER BY id',
      )
      .bind(input.contractItemId)
      .all<{
        id: number;
        product_id: number | null;
        brand: string;
        model: string;
        serial_no: string | null;
        serial_no_normalized: string | null;
        row_version: number;
      }>();
    const expected = JSON.stringify(assets.results.map((row) => [row.id, row.row_version]));
    const desired = assets.results
      .map((row) =>
        row.id === input.assetId
          ? {
              ...row,
              brand: input.next.brand,
              model: input.next.model,
              serial_no: input.next.serialNo,
              serial_no_normalized: input.next.serialNo
                ? normalizeSerial(input.next.serialNo)
                : null,
            }
          : row,
      )
      .filter((row) => row.serial_no?.trim())
      .map((row) => ({
        productId: row.product_id,
        brand: row.brand,
        model: row.model,
        serial: row.serial_no!.trim(),
        normalized: row.serial_no_normalized || normalizeSerial(row.serial_no!),
      }));
    const desiredJson = JSON.stringify(desired);
    // Keep the existing identity match and custody rule; evaluate inventory and allocations inside the consuming batch.
    const targets = `SELECT DISTINCT inv.id FROM json_each(?) specs JOIN inventory_item inv ON inv.id=(SELECT candidate.id FROM inventory_item candidate WHERE (candidate.product_id=json_extract(specs.value,'$.productId') OR (candidate.brand=json_extract(specs.value,'$.brand') AND candidate.model=json_extract(specs.value,'$.model'))) AND (candidate.normalized_serial_no=json_extract(specs.value,'$.normalized') OR candidate.serial_no=json_extract(specs.value,'$.serial')) AND candidate.archived_at IS NULL LIMIT 1) WHERE inv.custody_status='company' AND inv.ownership='company'`;
    const condition = {
      sql: `(SELECT json_group_array(json_array(id,row_version)) FROM (SELECT id,row_version FROM asset WHERE contract_item_id=? AND archived_at IS NULL ORDER BY id))=? AND NOT EXISTS(SELECT 1 FROM supply_allocation WHERE inventory_item_id IN (${targets}) AND status='active' AND contract_item_id!=?)`,
      params: [input.contractItemId, expected, desiredJson, input.contractItemId],
    };
    const fields = {
      id: 'id',
      contractItemId: 'contract_item_id',
      allocationSourceType: 'allocation_source_type',
      inventoryItemId: 'inventory_item_id',
      inventoryBatchId: 'inventory_batch_id',
      purchaseOrderItemId: 'purchase_order_item_id',
      allocatedQuantity: 'allocated_quantity',
      status: 'status',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    };
    const snapshot = (overrides: Record<string, { sql: string; params?: unknown[] }> = {}) =>
      auditObjectSql({
        ...Object.fromEntries(
          Object.entries(fields).map(([key, column]) => [key, { sql: `sa.${column}` }]),
        ),
        ...overrides,
      });
    const releaseWhere = `sa.contract_item_id=? AND sa.status='active' AND sa.inventory_item_id IS NOT NULL AND sa.inventory_item_id NOT IN (${targets})`;
    const provenance = {
      accountId: input.actor.id,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { causedByOperationId: input.operationId },
    };
    const released = auditStatement({
      ...provenance,
      action: 'supply_allocation.release',
      entityType: 'supply_allocation',
      entityId: { sql: 'sa.id', params: [] },
      before: snapshot(),
      after: snapshot({
        status: { sql: "'released'" },
        updatedAt: { sql: '?', params: [input.now] },
      }),
      rowSource: {
        sql: `FROM supply_allocation sa WHERE ${releaseWhere}`,
        params: [input.contractItemId, desiredJson],
      },
    });
    const created = auditStatement({
      ...provenance,
      action: 'supply_allocation.create',
      entityType: 'supply_allocation',
      entityId: { sql: 'sa.id', params: [] },
      after: snapshot(),
      rowSource: {
        sql: 'FROM supply_allocation sa WHERE sa.id=last_insert_rowid() AND changes()=1',
        params: [],
      },
    });
    const statements = [
      this.db.prepare(released.sql).bind(...released.params),
      this.db
        .prepare(
          `UPDATE supply_allocation AS sa SET status='released',updated_at=? WHERE ${releaseWhere}`,
        )
        .bind(input.now, input.contractItemId, desiredJson),
    ];
    // One INSERT per desired physical identity keeps final IDs exact without timestamp/newest inference.
    for (const spec of desired) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO supply_allocation(contract_item_id,allocation_source_type,inventory_item_id,allocated_quantity,status,created_at,updated_at) SELECT ?,'on_hand_item',target.id,1,'active',?,? FROM (${targets}) target WHERE NOT EXISTS(SELECT 1 FROM supply_allocation existing WHERE existing.contract_item_id=? AND existing.inventory_item_id=target.id AND existing.status='active')`,
          )
          .bind(
            input.contractItemId,
            input.now,
            input.now,
            JSON.stringify([spec]),
            input.contractItemId,
          ),
        this.db.prepare(created.sql).bind(...created.params),
      );
    }
    return { condition, statements };
  }

  private async contactNameMap(contactIds: number[]): Promise<Map<number, string>> {
    const map = new Map<number, string>();
    if (contactIds.length === 0) return map;
    const placeholders = contactIds.map(() => '?').join(',');
    const result = await this.db
      .prepare(`SELECT id, name FROM contact WHERE id IN (${placeholders})`)
      .bind(...contactIds)
      .all<{ id: number; name: string }>();
    for (const row of result.results) {
      map.set(row.id, row.name);
    }
    return map;
  }

  private async enrichListUserDisplay(items: ReturnType<typeof toPublicAsset>[], rows: AssetRow[]) {
    type MutableListItem = ReturnType<typeof toPublicAsset> & {
      endUserName: string | null;
      endUserOrganizationLabel: string | null;
    };
    const contractIds = [
      ...new Set(
        rows
          .map((row) => row.source_contract_id)
          .filter((id): id is number => typeof id === 'number' && id > 0),
      ),
    ];
    const contactIds = [
      ...new Set(
        rows
          .filter((row) => !row.source_contract_id && row.custodian_contact_id)
          .map((row) => row.custodian_contact_id as number),
      ),
    ];
    const orgIds = new Set<number>();
    for (const row of rows) {
      if (!row.source_contract_id) {
        orgIds.add(row.installed_organization_unit_id);
      }
    }

    const contractRepo = new ContractRepository(this.db);
    const [partyNames, contactNames] = await Promise.all([
      contractRepo.partyNames(contractIds),
      this.contactNameMap(contactIds),
    ]);
    for (const orgId of partyNames.endUserOrganizationIds.values()) {
      orgIds.add(orgId);
    }

    const orgPaths = await new OrganizationRepository(this.db).pathsFor([...orgIds]);
    const formatOrg = (orgId: number | undefined) => {
      if (!orgId) return null;
      const path = orgPaths.get(orgId);
      return path && path.length > 0 ? path.join(' / ') : null;
    };

    for (let i = 0; i < items.length; i += 1) {
      const row = rows[i];
      const item = items[i] as MutableListItem;
      if (!row || !item) continue;
      const contractId = row.source_contract_id;
      if (contractId) {
        item.endUserName = partyNames.endUserNames.get(contractId) ?? null;
        item.endUserOrganizationLabel = formatOrg(
          partyNames.endUserOrganizationIds.get(contractId),
        );
      } else {
        item.endUserName = row.custodian_contact_id
          ? (contactNames.get(row.custodian_contact_id) ?? null)
          : null;
        item.endUserOrganizationLabel = formatOrg(row.installed_organization_unit_id);
      }
    }
  }

  async list(input: {
    q?: string;
    brand?: string;
    model?: string;
    productId?: number;
    contractId?: number;
    ownerOrganizationUnitId?: number;
    installedOrganizationUnitId?: number;
    custodianContactId?: number;
    sourceType?: AssetSourceType;
    lifecycleStatus?: AssetLifecycleStatus;
    serviceOwnerAccountId?: number;
    purchaseDateFrom?: string;
    purchaseDateTo?: string;
    installDateFrom?: string;
    installDateTo?: string;
    olderThanFiveYears?: boolean;
    warrantyExpiring?: boolean;
    maintenanceOverdue?: boolean;
    competitor?: boolean;
    archived?: boolean;
    sort?: string;
    page: number;
    pageSize: number;
    nowIso: string;
  }) {
    const { rows, total, totalUnits } = await this.repo().list({
      ...input,
      q: input.q ? escapeLike(input.q.trim()) : undefined,
      brand: input.brand ? normalizeBrand(input.brand) : undefined,
      model: input.model ? normalizeModel(input.model) : undefined,
      sortColumn: assetSortColumn(input.sort),
    });
    const items = rows.map((row) => toPublicAsset(row, input.nowIso));
    await this.enrichListUserDisplay(items, rows);
    return {
      items,
      page: input.page,
      pageSize: input.pageSize,
      total,
      totalUnits,
    };
  }

  async aggregations(
    input: Omit<Parameters<AssetService['list']>[0], 'page' | 'pageSize' | 'sort'> & {
      groupLimit?: number;
    },
  ) {
    const result = await this.repo().aggregations({
      ...input,
      q: input.q ? escapeLike(input.q.trim()) : undefined,
      brand: input.brand ? normalizeBrand(input.brand) : undefined,
      model: input.model ? normalizeModel(input.model) : undefined,
      groupLimit: input.groupLimit ?? 12,
    });
    return {
      totalUnits: result.totalUnits,
      recordCount: result.recordCount,
      contractCount: result.contractCount,
      deviceTypeCount: result.deviceTypeCount,
      byContract: result.byContract.map((row) => ({
        contractId: row.contract_id,
        contractNo: row.contract_no,
        unitCount: row.unit_count,
        label: row.contract_no ?? '无合同',
      })),
      byDevice: result.byDevice.map((row) => ({
        brand: row.brand,
        model: row.model,
        brandNormalized: row.brand_normalized,
        modelNormalized: row.model_normalized,
        unitCount: row.unit_count,
        label: `${row.brand} ${row.model}`,
      })),
    };
  }

  async get(id: number, nowIso: string) {
    const row = await this.repo().findById(id);
    if (!row) throw new AppError('NOT_FOUND', '找不到这台设备。请返回列表刷新后再打开。');
    const history = await this.repo().history(id);
    return {
      ...toPublicAsset(row, nowIso),
      history: history.map(toPublicHistory),
    };
  }

  async create(
    input: ServiceBase & {
      sourceType?: AssetSourceType;
      contractItemId?: number | null;
      productId?: number | null;
      brand?: string;
      model?: string;
      serialNo?: string | null;
      ownerOrganizationUnitId?: number;
      installedOrganizationUnitId?: number;
      custodianContactId?: number | null;
      quantity?: number;
      purchaseDate?: string | null;
      deliveryDate?: string | null;
      installDate?: string | null;
      acceptanceDate?: string | null;
      warrantyStartDate?: string | null;
      warrantyUntil?: string | null;
      lifecycleStatus?: AssetLifecycleStatus;
      conditionNote?: string | null;
      remark?: string | null;
    },
  ) {
    const ownerOrganizationUnitId =
      input.ownerOrganizationUnitId ?? (await firstOrganizationUnitId(this.db));
    const installedOrganizationUnitId =
      input.installedOrganizationUnitId ?? ownerOrganizationUnitId;
    const brand = defaultText(input.brand, '待定');
    const model = defaultText(input.model, '待定');
    const sourceType = input.sourceType ?? 'unknown';
    this.validateSourceRules({ sourceType, contractItemId: input.contractItemId });
    const quantity = input.quantity ?? 1;
    const serial = input.serialNo?.trim() || null;
    this.validateSerialQuantity(serial, quantity);
    this.validateDateSequence({
      deliveryDate: input.deliveryDate ?? null,
      installDate: input.installDate ?? null,
      acceptanceDate: input.acceptanceDate ?? null,
    });

    const brandNorm = normalizeBrand(brand);
    const modelNorm = normalizeModel(model);
    const serialNorm = serial ? normalizeSerial(serial) : null;
    await this.assertSerialUnique(brandNorm, serialNorm);

    const insert = this.db
      .prepare(
        `INSERT INTO asset (
           source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized,
           serial_no, serial_no_normalized, owner_organization_unit_id, installed_organization_unit_id,
           custodian_contact_id, quantity, purchase_date, delivery_date, install_date, acceptance_date,
           warranty_start_date, warranty_until, lifecycle_status, condition_note, remark,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        sourceType,
        input.contractItemId ?? null,
        input.productId ?? null,
        brand,
        brandNorm,
        model,
        modelNorm,
        serial,
        serialNorm,
        ownerOrganizationUnitId,
        installedOrganizationUnitId,
        input.custodianContactId ?? null,
        quantity,
        input.purchaseDate ?? null,
        input.deliveryDate ?? null,
        input.installDate ?? null,
        input.acceptanceDate ?? null,
        input.warrantyStartDate ?? null,
        input.warrantyUntil ?? null,
        input.lifecycleStatus ?? 'active',
        input.conditionNote ?? null,
        input.remark ?? null,
        input.now,
        input.now,
      );
    const audit = auditStatement({
      accountId: input.actor.id,
      action: 'asset.create',
      entityType: 'asset',
      entityId: { sql: 'a.id', params: [] },
      after: assetStoredSnapshot(),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      rowSource: { sql: 'FROM asset a WHERE a.id = last_insert_rowid()', params: [] },
    });
    const history = this.db
      .prepare(
        `INSERT INTO asset_history (asset_id, event_type, event_date, description, created_by_account_id, created_at)
      VALUES ((SELECT entity_id FROM audit_log WHERE id = last_insert_rowid() AND action = 'asset.create'), 'created', ?, ?, ?, ?)`,
      )
      .bind(
        input.purchaseDate ?? beijingCalendarDate(input.now),
        '创建设备台账',
        input.actor.id,
        input.now,
      );
    const results = await this.db.batch([
      insert,
      this.db.prepare(audit.sql).bind(...audit.params),
      history,
      this.historyAudit(input, audit.operationId),
      ...this.maintenanceDefaults(input, audit.operationId, false),
    ]);
    const id = Number(results[0]!.meta.last_row_id);
    return this.get(id, input.now);
  }

  async patch(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      brand?: string;
      model?: string;
      serialNo?: string | null;
      ownerOrganizationUnitId?: number;
      installedOrganizationUnitId?: number;
      custodianContactId?: number | null;
      quantity?: number;
      purchaseDate?: string | null;
      deliveryDate?: string | null;
      installDate?: string | null;
      acceptanceDate?: string | null;
      warrantyStartDate?: string | null;
      warrantyUntil?: string | null;
      lifecycleStatus?: AssetLifecycleStatus;
      serviceOwnerAccountId?: number | null;
      conditionNote?: string | null;
      remark?: string | null;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    if (input.ownerOrganizationUnitId !== undefined && current.contract_item_id !== null) {
      throw new AppError('VALIDATION_ERROR', '合同设备的所属客户不能在这里修改');
    }
    for (const orgId of new Set([
      input.ownerOrganizationUnitId,
      input.installedOrganizationUnitId,
    ])) {
      if (orgId === undefined) continue;
      const org = await this.db
        .prepare('SELECT id FROM organization_unit WHERE id = ? AND archived_at IS NULL')
        .bind(orgId)
        .first();
      if (!org) throw new AppError('VALIDATION_ERROR', '客户不存在或已归档，请重新选择');
    }
    const next = {
      ownerOrganizationUnitId: input.ownerOrganizationUnitId ?? current.owner_organization_unit_id,
      brand: input.brand ?? current.brand,
      model: input.model ?? current.model,
      serialNo: input.serialNo === undefined ? current.serial_no : input.serialNo,
      installedOrganizationUnitId:
        input.installedOrganizationUnitId ?? current.installed_organization_unit_id,
      custodianContactId:
        input.custodianContactId === undefined
          ? current.custodian_contact_id
          : input.custodianContactId,
      quantity: input.quantity ?? current.quantity,
      purchaseDate: input.purchaseDate === undefined ? current.purchase_date : input.purchaseDate,
      deliveryDate: input.deliveryDate === undefined ? current.delivery_date : input.deliveryDate,
      installDate: input.installDate === undefined ? current.install_date : input.installDate,
      acceptanceDate:
        input.acceptanceDate === undefined ? current.acceptance_date : input.acceptanceDate,
      warrantyStartDate:
        input.warrantyStartDate === undefined
          ? current.warranty_start_date
          : input.warrantyStartDate,
      warrantyUntil:
        input.warrantyUntil === undefined ? current.warranty_until : input.warrantyUntil,
      lifecycleStatus: (input.lifecycleStatus ?? current.lifecycle_status) as AssetLifecycleStatus,
      serviceOwnerAccountId:
        input.serviceOwnerAccountId === undefined
          ? current.service_owner_account_id
          : input.serviceOwnerAccountId,
      conditionNote:
        input.conditionNote === undefined ? current.condition_note : input.conditionNote,
      remark: input.remark === undefined ? current.remark : input.remark,
    };
    this.validateSerialQuantity(next.serialNo, next.quantity);
    // 数量只能通过拆分调整（>1 占位补序列号前必须先拆），避免改小数量静默丢失台数。
    if (input.quantity !== undefined && input.quantity !== current.quantity) {
      throw new AppError(
        'ASSET_SPLIT_INVALID',
        '不能直接改设备数量。批量占位请在设备详情里拆分，补序列号请先拆成单台。',
      );
    }
    this.validateDateSequence({
      deliveryDate: next.deliveryDate,
      installDate: next.installDate,
      acceptanceDate: next.acceptanceDate,
    });

    const brandNorm = normalizeBrand(next.brand);
    const modelNorm = normalizeModel(next.model);
    const serialNorm = next.serialNo ? normalizeSerial(next.serialNo) : null;

    if (current.contract_item_id && next.serialNo && next.serialNo !== current.serial_no) {
      const inv = await this.db
        .prepare(
          `SELECT ii.id, ii.serial_no
           FROM inventory_item ii
           WHERE (ii.product_id = ? OR (ii.brand = ? AND ii.model = ?))
             AND (ii.normalized_serial_no = ? OR ii.serial_no = ?)
             AND ii.archived_at IS NULL
           LIMIT 1`,
        )
        .bind(current.product_id, next.brand, next.model, serialNorm, next.serialNo)
        .first<{ id: number; serial_no: string }>();

      if (inv) {
        const otherAlloc = await this.db
          .prepare(
            `SELECT sa.id, c.contract_no
             FROM supply_allocation sa
             JOIN contract_item ci ON ci.id = sa.contract_item_id
             JOIN contract c ON c.id = ci.contract_id
             WHERE sa.inventory_item_id = ? AND sa.status = 'active'
               AND sa.contract_item_id != ?
             LIMIT 1`,
          )
          .bind(inv.id, current.contract_item_id)
          .first<{ id: number; contract_no: string }>();

        if (otherAlloc) {
          throw new AppError(
            'SUPPLY_ALLOCATION_CONFLICT',
            `实物设备 ${inv.serial_no} 已被合同 ${otherAlloc.contract_no} 锁定，请更换其他序列号`,
          );
        }
      }
    }

    await this.assertSerialUnique(brandNorm, serialNorm, input.id);

    const operationId = crypto.randomUUID();
    const sync =
      current.contract_item_id && next.serialNo !== current.serial_no
        ? await this.allocationSyncStatements({
            ...input,
            contractItemId: current.contract_item_id,
            assetId: input.id,
            next,
            operationId,
          })
        : undefined;
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'asset.patch',
      entityType: 'asset',
      entityId: input.id,
      before: assetStoredSnapshot(),
      after: assetStoredSnapshot({
        ...Object.fromEntries(
          Object.entries(next).map(([key, value]) => [key, { sql: '?', params: [value] }]),
        ),
        updatedAt: { sql: '?', params: [input.now] },
        rowVersion: { sql: 'a.row_version+1' },
      }),
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { operationId },
      guards: [{ table: 'asset', id: input.id, expectedRowVersion: input.rowVersion }],
      requireCondition: {
        sql: `a.archived_at IS NULL ${sync ? `AND (${sync.condition.sql})` : ''}`,
        params: sync?.condition.params ?? [],
      },
      rowSource: { sql: 'FROM (SELECT 1) seed LEFT JOIN asset a ON a.id=?', params: [input.id] },
    });
    const update = this.db
      .prepare(
        `UPDATE asset SET brand=?, brand_normalized=?, model=?, model_normalized=?,
           serial_no=?, serial_no_normalized=?, owner_organization_unit_id=?, installed_organization_unit_id=?, custodian_contact_id=?,
           quantity=?, purchase_date=?, delivery_date=?, install_date=?, acceptance_date=?,
           warranty_start_date=?, warranty_until=?, lifecycle_status=?, service_owner_account_id=?,
           condition_note=?, remark=?, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(
        next.brand,
        brandNorm,
        next.model,
        modelNorm,
        next.serialNo,
        serialNorm,
        next.ownerOrganizationUnitId,
        next.installedOrganizationUnitId,
        next.custodianContactId,
        next.quantity,
        next.purchaseDate,
        next.deliveryDate,
        next.installDate,
        next.acceptanceDate,
        next.warrantyStartDate,
        next.warrantyUntil,
        next.lifecycleStatus,
        next.serviceOwnerAccountId,
        next.conditionNote,
        next.remark,
        input.now,
        input.id,
        input.rowVersion,
      );
    await runGuardedBatch(this.db, [
      this.db.prepare(audit.sql).bind(...audit.params),
      update,
      ...(sync?.statements ?? []),
    ]);
    return this.get(input.id, input.now);
  }

  async archive(input: ServiceBase & { id: number; rowVersion: number; reason: string }) {
    const _current = await this.loadMutable(input.id, input.rowVersion);
    if (await this.repo().hasActiveServiceCases(input.id)) {
      throw new AppError(
        'ASSET_HAS_ACTIVE_SERVICE_CASES',
        '这台设备还有未关闭的售后，请先结案或取消后再归档',
      );
    }
    const update = this.db
      .prepare(
        `UPDATE asset SET archived_at=?, archived_by_account_id=?, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(input.now, input.actor.id, input.now, input.id, input.rowVersion);
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'asset.archive',
      entityType: 'asset',
      entityId: input.id,
      before: assetSnapshot(_current),
      after: assetStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: {
        sql: `changes() = 1 AND NOT EXISTS (
          SELECT 1 FROM service_case sc JOIN service_case_asset sca ON sca.service_case_id=sc.id
          WHERE sca.asset_id=? AND sc.archived_at IS NULL AND sc.status NOT IN ('closed','cancelled')
        )`,
        params: [input.id],
      },
      rowSource: { sql: 'FROM (SELECT 1) seed LEFT JOIN asset a ON a.id = ?', params: [input.id] },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.get(input.id, input.now);
  }

  async restore(input: ServiceBase & { id: number; rowVersion: number; reason: string }) {
    if (
      await this.db
        .prepare(
          "SELECT 1 FROM audit_log WHERE entity_type='asset' AND entity_id=? AND action='asset.undo_contract_sign' LIMIT 1",
        )
        .bind(input.id)
        .first()
    )
      throw new AppError(
        'VALIDATION_ERROR',
        '该设备已随合同签署撤销，请重新签署合同生成设备，不能单独恢复。',
      );
    const row = await this.repo().findById(input.id);
    if (!row || !row.archived_at)
      throw new AppError('NOT_FOUND', '找不到这台已归档设备。请确认它已归档后再恢复。');
    if (row.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if (row.serial_no_normalized) {
      const dup = await this.db
        .prepare(
          `SELECT id FROM asset WHERE brand_normalized=? AND serial_no_normalized=? AND archived_at IS NULL AND id != ?`,
        )
        .bind(row.brand_normalized, row.serial_no_normalized, input.id)
        .first<{ id: number }>();
      if (dup) {
        throw new AppError(
          'ASSET_SERIAL_DUPLICATE',
          '恢复后会和现有设备序列号冲突。请先处理重复序列号，再恢复',
        );
      }
    }
    const update = this.db
      .prepare(
        `UPDATE asset SET archived_at=NULL, archived_by_account_id=NULL, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=? AND NOT EXISTS(SELECT 1 FROM audit_log WHERE entity_type='asset' AND entity_id=asset.id AND action='asset.undo_contract_sign')`,
      )
      .bind(input.now, input.id, input.rowVersion);
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'asset.restore',
      entityType: 'asset',
      entityId: input.id,
      before: assetSnapshot(row),
      after: assetStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: { sql: 'FROM (SELECT 1) seed LEFT JOIN asset a ON a.id = ?', params: [input.id] },
    });
    await runGuardedBatch(this.db, [update, this.db.prepare(audit.sql).bind(...audit.params)]);
    return this.get(input.id, input.now);
  }

  async generateFromContractItem(
    input: ServiceBase & {
      contractItemId: number;
      quantity: number;
      mode: 'per_unit' | 'batch';
      confirmEndUserOrganizationId: number;
      skipItems?: boolean;
    },
  ) {
    if (input.quantity <= 0) {
      throw new AppError('VALIDATION_ERROR', '生成数量必须大于 0。请填写要生成的台数。');
    }
    const item = await this.db
      .prepare('SELECT * FROM contract_item WHERE id = ?')
      .bind(input.contractItemId)
      .first<ContractItemRow>();
    if (!item) throw new AppError('NOT_FOUND', '找不到对应的合同产品行。请刷新合同后再试。');
    const contract = await this.db
      .prepare('SELECT * FROM contract WHERE id = ?')
      .bind(item.contract_id)
      .first<ContractRow>();
    if (!contract) throw new AppError('NOT_FOUND', '找不到这份合同。请返回列表刷新后再打开。');
    if (!['signed', 'performing', 'completed'].includes(contract.status)) {
      throw new AppError(
        'CONTRACT_STATUS_TRANSITION_INVALID',
        '只有已签署、执行中或已完成的合同才能生成设备。请先签署合同',
      );
    }
    const endUser = await this.db
      .prepare(
        `SELECT organization_unit_id FROM contract_party WHERE contract_id = ? AND role = 'end_user' LIMIT 1`,
      )
      .bind(contract.id)
      .first<{ organization_unit_id: number }>();
    if (!endUser) {
      throw new AppError(
        'CONTRACT_PARTY_REQUIRED',
        '合同还没有最终用户，无法生成设备。请先指定最终用户',
      );
    }
    if (endUser.organization_unit_id !== input.confirmEndUserOrganizationId) {
      throw new AppError('VALIDATION_ERROR', '最终用户和合同上的不一致，请按合同选择后再生成');
    }

    const existing = await this.repo().generatedQuantityForItem(input.contractItemId);
    if (existing + input.quantity > item.quantity) {
      throw new AppError(
        'ASSET_CONTRACT_QUANTITY_EXCEEDED',
        '生成数量超过这行合同还能生成的台数。请改小数量后再试',
      );
    }

    const { statements, insertIndexes } = this.contractGenerationStatements(input, item, contract);
    let createdIds: number[] = [];
    try {
      const results = await this.db.batch(statements);
      createdIds = insertIndexes.map((index) => Number(results[index]!.meta.last_row_id));
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        const fresh = await this.repo().generatedQuantityForItem(input.contractItemId);
        if (fresh + input.quantity > item.quantity) {
          throw new AppError(
            'ASSET_CONTRACT_QUANTITY_EXCEEDED',
            '生成数量超过这行合同还能生成的台数。请改小数量后再试',
          );
        }
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }

    return {
      createdIds,
      items: input.skipItems
        ? []
        : await Promise.all(createdIds.map((id) => this.get(id, input.now))),
    };
  }

  /** Used by both explicit generation and the enclosing contract-sign transaction. */
  contractGenerationStatements(
    input: ServiceBase & {
      contractItemId: number;
      quantity: number;
      mode: 'per_unit' | 'batch';
      confirmEndUserOrganizationId: number;
      causedByOperationId?: string;
    },
    item: ContractItemRow,
    contract: ContractRow,
  ) {
    const inserts = input.mode === 'per_unit' ? input.quantity : 1;
    const eachQty = input.mode === 'per_unit' ? 1 : input.quantity;
    const statements: D1PreparedStatement[] = [];
    // 批内守卫：累计已生成 + 本次 <= 合同明细数量，并发调用不能超生成；
    // 并以合同 row_version 守卫，避免基于过期快照写入。
    const guard = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'asset.generate_from_contract_item',
      entityType: 'contract',
      entityId: contract.id,
      after: { contractItemId: input.contractItemId, quantity: input.quantity, mode: input.mode },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { causedByOperationId: input.causedByOperationId },
      guards: [{ table: 'contract', id: contract.id, expectedRowVersion: contract.row_version }],
      requireCondition: {
        sql: `COALESCE((SELECT SUM(quantity) FROM asset WHERE contract_item_id = ? AND archived_at IS NULL), 0) + ? <= (SELECT quantity FROM contract_item WHERE id=?) AND EXISTS(SELECT 1 FROM contract WHERE id=? AND archived_at IS NULL AND status IN ('signed','performing','completed')) AND EXISTS(SELECT 1 FROM contract_party WHERE contract_id=? AND role='end_user' AND organization_unit_id=?)`,
        params: [
          input.contractItemId,
          input.quantity,
          input.contractItemId,
          contract.id,
          contract.id,
          input.confirmEndUserOrganizationId,
        ],
      },
    });
    statements.push(this.db.prepare(guard.sql).bind(...guard.params));
    for (let i = 0; i < inserts; i += 1) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO asset (
             source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized,
             owner_organization_unit_id, installed_organization_unit_id, quantity, lifecycle_status,
             created_at, updated_at
           ) VALUES ('our_contract', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?)`,
          )
          .bind(
            input.contractItemId,
            item.product_id,
            item.brand_snapshot,
            normalizeBrand(item.brand_snapshot),
            item.model_snapshot,
            normalizeModel(item.model_snapshot),
            input.confirmEndUserOrganizationId,
            input.confirmEndUserOrganizationId,
            eachQty,
            input.now,
            input.now,
          ),
      );
      statements.push(
        this.db
          .prepare(
            `INSERT INTO asset_history(asset_id,event_type,event_date,description,created_by_account_id,created_at) VALUES(last_insert_rowid(),'created',?,'由合同明细生成设备占位',?,?)`,
          )
          .bind(beijingCalendarDate(input.now), input.actor.id, input.now),
      );
      statements.push(this.historyAudit(input, guard.operationId));
      const created = auditStatement({
        accountId: input.actor.id,
        action: 'asset.create',
        entityType: 'asset',
        entityId: { sql: 'a.id', params: [] },
        after: assetStoredSnapshot(),
        requestId: input.requestId,
        ipHash: input.ipHash,
        createdAt: input.now,
        metadata: { causedByOperationId: guard.operationId },
        rowSource: {
          sql: "FROM asset a WHERE a.id=(SELECT json_extract(after_json,'$.assetId') FROM audit_log WHERE id=last_insert_rowid() AND action='asset_history.create')",
          params: [],
        },
      });
      statements.push(this.db.prepare(created.sql).bind(...created.params));
    }
    statements.push(...this.maintenanceDefaults(input, guard.operationId, true));
    return {
      statements,
      insertIndexes: Array.from({ length: inserts }, (_, index) => 1 + index * 4),
    };
  }

  async split(
    input: ServiceBase & { id: number; rowVersion: number; quantities: number[]; reason: string },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    const sum = input.quantities.reduce((a, b) => a + b, 0);
    if (sum !== current.quantity) {
      throw new AppError(
        'ASSET_SPLIT_INVALID',
        '拆分后的数量加起来必须等于原来的数量。请核对后再拆',
      );
    }
    if (current.serial_no_normalized) {
      throw new AppError(
        'ASSET_SPLIT_INVALID',
        '已经有序列号的单台设备不能再拆。如需调整，请直接改这台设备的信息。',
      );
    }
    if (input.quantities.length < 2) {
      throw new AppError('ASSET_SPLIT_INVALID', '拆分至少要拆成两条。请增加一条拆分数量后再试。');
    }

    const newIds: number[] = [];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'asset.split',
      entityType: 'asset',
      entityId: input.id,
      before: assetSnapshot(current),
      after: assetStoredSnapshot(),
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes()=1', params: [] },
      rowSource: { sql: 'FROM (SELECT 1) seed LEFT JOIN asset a ON a.id=?', params: [input.id] },
    });
    const statements = [
      this.db
        .prepare(
          `UPDATE asset SET quantity=?, updated_at=?, row_version=row_version+1 WHERE id=? AND row_version=?`,
        )
        .bind(input.quantities[0], input.now, input.id, input.rowVersion),
    ];
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    statements.push(
      this.db
        .prepare(
          `INSERT INTO asset_history(asset_id,event_type,event_date,description,created_by_account_id,created_at) VALUES(?,'correction',?,?,?,?)`,
        )
        .bind(
          input.id,
          beijingCalendarDate(input.now),
          `拆分：${input.reason}`,
          input.actor.id,
          input.now,
        ),
      this.historyAudit(input, audit.operationId),
    );
    const insertIndexes: number[] = [];
    for (let i = 1; i < input.quantities.length; i += 1) {
      insertIndexes.push(statements.length);
      statements.push(
        this.db
          .prepare(
            `INSERT INTO asset (
             source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized,
             owner_organization_unit_id, installed_organization_unit_id, custodian_contact_id, quantity,
             purchase_date, delivery_date, install_date, acceptance_date, warranty_start_date, warranty_until,
             lifecycle_status, service_owner_account_id, condition_note, remark, created_at, updated_at
           ) SELECT source_type, contract_item_id, product_id, brand, brand_normalized, model, model_normalized,
             owner_organization_unit_id, installed_organization_unit_id, custodian_contact_id, ?,
             purchase_date, delivery_date, install_date, acceptance_date, warranty_start_date, warranty_until,
             lifecycle_status, service_owner_account_id, condition_note, remark, ?, ?
           FROM asset WHERE id=?`,
          )
          .bind(input.quantities[i], input.now, input.now, input.id),
      );
      statements.push(
        this.db
          .prepare(
            `INSERT INTO asset_history(asset_id,event_type,event_date,description,created_by_account_id,created_at) VALUES(last_insert_rowid(),'correction',?,?,?,?)`,
          )
          .bind(beijingCalendarDate(input.now), `拆分：${input.reason}`, input.actor.id, input.now),
        this.historyAudit(input, audit.operationId),
      );
      const created = auditStatement({
        accountId: input.actor.id,
        action: 'asset.create',
        entityType: 'asset',
        entityId: { sql: 'a.id', params: [] },
        after: assetStoredSnapshot(),
        requestId: input.requestId,
        ipHash: input.ipHash,
        createdAt: input.now,
        metadata: {
          causedByOperationId: audit.operationId,
          affectedEntities: [{ entityType: 'asset', entityId: input.id }],
        },
        rowSource: {
          sql: "FROM asset a WHERE a.id=(SELECT json_extract(after_json,'$.assetId') FROM audit_log WHERE id=last_insert_rowid() AND action='asset_history.create')",
          params: [],
        },
      });
      statements.push(this.db.prepare(created.sql).bind(...created.params));
    }
    statements.push(...this.maintenanceDefaults(input, audit.operationId, true));
    const results = await runGuardedBatch(this.db, statements);
    newIds.push(
      input.id,
      ...insertIndexes.map((index) => Number(results[index]!.meta.last_row_id)),
    );
    return {
      assetIds: newIds,
      items: await Promise.all(newIds.map((id) => this.get(id, input.now))),
    };
  }

  private async lifecycleEvent(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      eventType:
        'delivery' | 'installation' | 'acceptance' | 'transfer' | 'status_change' | 'retirement';
      date: string;
      note?: string;
      toOrganizationUnitId?: number | null;
      custodianContactId?: number | null;
      newLifecycleStatus?: AssetLifecycleStatus;
      reason?: string;
    },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    const nextDelivery = input.eventType === 'delivery' ? input.date : current.delivery_date;
    const nextInstall = input.eventType === 'installation' ? input.date : current.install_date;
    const nextAcceptance = input.eventType === 'acceptance' ? input.date : current.acceptance_date;
    this.validateDateSequence({
      deliveryDate: nextDelivery,
      installDate: nextInstall,
      acceptanceDate: nextAcceptance,
      strict: true,
    });

    let installedOrg = current.installed_organization_unit_id;
    let custodian = current.custodian_contact_id;
    let fromOrg: number | null = null;
    let toOrg: number | null = null;
    if (input.eventType === 'transfer') {
      fromOrg = current.installed_organization_unit_id;
      toOrg = input.toOrganizationUnitId ?? null;
      if (!toOrg) throw new AppError('VALIDATION_ERROR', '请选择调拨到哪个单位');
      installedOrg = toOrg;
      custodian = input.custodianContactId === undefined ? custodian : input.custodianContactId;
    }

    let lifecycle = current.lifecycle_status as AssetLifecycleStatus;
    if (input.eventType === 'delivery') lifecycle = 'delivering';
    if (input.eventType === 'installation') lifecycle = 'installing';
    if (input.eventType === 'acceptance') lifecycle = 'active';
    if (input.newLifecycleStatus) lifecycle = input.newLifecycleStatus;
    if (input.eventType === 'retirement') lifecycle = 'retired';

    // retired 是终态：报废设备不能被任何事件或状态变更复活。
    if (current.lifecycle_status === 'retired' && lifecycle !== 'retired') {
      throw new AppError(
        'ASSET_LIFECYCLE_TRANSITION_INVALID',
        '这台设备已报废，不能再变更状态。如需恢复使用，请新建设备记录。',
      );
    }

    let warrantyStart = current.warranty_start_date;
    let warrantyUntil = current.warranty_until;
    if (
      current.contract_item_id &&
      (input.eventType === 'delivery' ||
        input.eventType === 'installation' ||
        input.eventType === 'acceptance')
    ) {
      const item = await this.db
        .prepare(
          'SELECT warranty_months, warranty_start_rule, specified_warranty_start_date FROM contract_item WHERE id=?',
        )
        .bind(current.contract_item_id)
        .first<{
          warranty_months: number;
          warranty_start_rule: WarrantyStartRule;
          specified_warranty_start_date: string | null;
        }>();
      if (item) {
        const start = resolveWarrantyStartDate({
          rule: item.warranty_start_rule,
          specifiedDate: item.specified_warranty_start_date,
          deliveryDate: nextDelivery,
          installDate: nextInstall,
          acceptanceDate: nextAcceptance,
        });
        if (start) {
          warrantyStart = start;
          warrantyUntil = computeWarrantyUntil(start, item.warranty_months);
        }
      }
    }

    const statements = [
      this.db
        .prepare(
          `UPDATE asset SET delivery_date=?, install_date=?, acceptance_date=?,
             installed_organization_unit_id=?, custodian_contact_id=?,
             warranty_start_date=?, warranty_until=?, lifecycle_status=?,
             updated_at=?, row_version=row_version+1
           WHERE id=? AND row_version=?`,
        )
        .bind(
          nextDelivery,
          nextInstall,
          nextAcceptance,
          installedOrg,
          custodian,
          warrantyStart,
          warrantyUntil,
          lifecycle,
          input.now,
          input.id,
          input.rowVersion,
        ),
      this.db
        .prepare(
          `INSERT INTO asset_history (
             asset_id, event_type, event_date, from_organization_unit_id, to_organization_unit_id,
             from_status, to_status, description, created_by_account_id, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.id,
          input.eventType === 'retirement' ? 'retirement' : input.eventType,
          input.date,
          fromOrg,
          toOrg,
          current.lifecycle_status,
          lifecycle,
          input.note ?? input.reason ?? input.eventType,
          input.actor.id,
          input.now,
        ),
    ];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: `asset.${input.eventType}`,
      entityType: 'asset',
      entityId: input.id,
      before: assetSnapshot(current),
      after: assetStoredSnapshot(),
      reason: input.reason ?? input.note ?? null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
      rowSource: { sql: 'FROM (SELECT 1) seed LEFT JOIN asset a ON a.id = ?', params: [input.id] },
    });
    statements.splice(1, 0, this.db.prepare(audit.sql).bind(...audit.params));
    statements.push(this.historyAudit(input, audit.operationId));
    await runGuardedBatch(this.db, statements);
    return this.get(input.id, input.now);
  }

  recordDelivery(
    input: ServiceBase & { id: number; rowVersion: number; date: string; note?: string },
  ) {
    return this.lifecycleEvent({ ...input, eventType: 'delivery' });
  }

  recordInstallation(
    input: ServiceBase & { id: number; rowVersion: number; date: string; note?: string },
  ) {
    return this.lifecycleEvent({ ...input, eventType: 'installation' });
  }

  recordAcceptance(
    input: ServiceBase & { id: number; rowVersion: number; date: string; note?: string },
  ) {
    return this.lifecycleEvent({ ...input, eventType: 'acceptance' });
  }

  transfer(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      toOrganizationUnitId: number;
      custodianContactId?: number | null;
      date: string;
      note?: string;
    },
  ) {
    return this.lifecycleEvent({
      ...input,
      eventType: 'transfer',
      toOrganizationUnitId: input.toOrganizationUnitId,
      custodianContactId: input.custodianContactId,
    });
  }

  changeStatus(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      lifecycleStatus: AssetLifecycleStatus;
      reason: string;
    },
  ) {
    if (input.lifecycleStatus === 'retired') {
      return this.lifecycleEvent({
        ...input,
        eventType: 'retirement',
        date: beijingCalendarDate(input.now),
        newLifecycleStatus: 'retired',
        reason: input.reason,
      });
    }
    return this.lifecycleEvent({
      ...input,
      eventType: 'status_change',
      date: beijingCalendarDate(input.now),
      newLifecycleStatus: input.lifecycleStatus,
      reason: input.reason,
    });
  }

  async history(id: number) {
    const row = await this.repo().findById(id);
    if (!row) throw new AppError('NOT_FOUND', '找不到这台设备。请返回列表刷新后再打开。');
    const history = await this.repo().history(id);
    return { items: history.map(toPublicHistory) };
  }
}
