import type {
  AssetLifecycleStatus,
  AssetSourceType,
  WarrantyStartRule,
  WarrantyViewStatus,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText, firstOrganizationUnitId } from '../../lib/form-defaults';
import { normalizeBrand, normalizeModel, normalizeSerial } from '../../lib/asset-normalize';
import {
  computeWarrantyUntil,
  deriveWarrantyViewStatus,
  resolveWarrantyStartDate,
} from '../../lib/warranty';
import { auditStatement, guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import type { AccountRow } from '../../db/repositories/account.repository';
import {
  AssetRepository,
  type AssetHistoryRow,
  type AssetRow,
  assetSortColumn,
} from '../../db/repositories/asset.repository';
import type { ContractItemRow, ContractRow } from '../../db/repositories/contract.repository';

export interface ServiceBase {
  actor: AccountRow;
  now: string;
  requestId: string;
  ipHash: string | null;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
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

export class AssetService {
  constructor(private readonly db: D1Database) {}

  private repo(): AssetRepository {
    return new AssetRepository(this.db);
  }

  private audit(input: ServiceBase & {
    action: string;
    entityId: number;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
  }) {
    return auditStatement({
      accountId: input.actor.id,
      action: input.action,
      entityType: 'asset',
      entityId: input.entityId,
      before: input.before,
      after: input.after,
      reason: input.reason ?? null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
  }

  private async loadMutable(id: number, rowVersion: number): Promise<AssetRow> {
    const row = await this.repo().findById(id);
    if (!row || row.archived_at) {
      throw new AppError('NOT_FOUND', '设备不存在');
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
      throw new AppError('ASSET_SOURCE_CONTRACT_REQUIRED', '我方合同设备必须关联合同明细');
    }
    if (input.sourceType !== 'our_contract' && input.contractItemId) {
      throw new AppError('VALIDATION_ERROR', '非合同来源设备不能关联合同明细');
    }
  }

  private validateSerialQuantity(serialNo: string | null | undefined, quantity: number) {
    if (serialNo && quantity !== 1) {
      throw new AppError('VALIDATION_ERROR', '填写序列号时数量必须为 1');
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
      throw new AppError('ASSET_SERIAL_DUPLICATE', '序列号与现有未归档设备重复');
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
      throw new AppError('ASSET_DATE_SEQUENCE_INVALID', '安装日期不能早于交付日期');
    }
    if (i && a && a < i) {
      throw new AppError('ASSET_DATE_SEQUENCE_INVALID', '验收日期不能早于安装日期');
    }
    if (d && a && a < d && input.strict) {
      throw new AppError('ASSET_DATE_SEQUENCE_INVALID', '验收日期不能早于交付日期');
    }
  }

  async list(input: {
    q?: string;
    brand?: string;
    model?: string;
    productId?: number;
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
    const { rows, total } = await this.repo().list({
      ...input,
      q: input.q ? escapeLike(input.q.trim()) : undefined,
      brand: input.brand ? normalizeBrand(input.brand) : undefined,
      model: input.model ? normalizeModel(input.model) : undefined,
      sortColumn: assetSortColumn(input.sort),
    });
    return {
      items: rows.map((row) => toPublicAsset(row, input.nowIso)),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async get(id: number, nowIso: string) {
    const row = await this.repo().findById(id);
    if (!row) throw new AppError('NOT_FOUND', '设备不存在');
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

    const insert = await this.db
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
      )
      .run();
    const id = Number(insert.meta.last_row_id);
    await this.db
      .prepare(
        `INSERT INTO asset_history (
           asset_id, event_type, event_date, description, created_by_account_id, created_at
         ) VALUES (?, 'created', ?, ?, ?, ?)`,
      )
      .bind(id, input.purchaseDate ?? input.now.slice(0, 10), '创建设备台账', input.actor.id, input.now)
      .run();
    const createAudit = this.audit({ ...input, action: 'asset.create', entityId: id, after: { id } });
    await this.db.prepare(createAudit.sql).bind(...createAudit.params).run();
    return this.get(id, input.now);
  }

  async patch(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      brand?: string;
      model?: string;
      serialNo?: string | null;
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
    const next = {
      brand: input.brand ?? current.brand,
      model: input.model ?? current.model,
      serialNo: input.serialNo === undefined ? current.serial_no : input.serialNo,
      installedOrganizationUnitId:
        input.installedOrganizationUnitId ?? current.installed_organization_unit_id,
      custodianContactId:
        input.custodianContactId === undefined ? current.custodian_contact_id : input.custodianContactId,
      quantity: input.quantity ?? current.quantity,
      purchaseDate: input.purchaseDate === undefined ? current.purchase_date : input.purchaseDate,
      deliveryDate: input.deliveryDate === undefined ? current.delivery_date : input.deliveryDate,
      installDate: input.installDate === undefined ? current.install_date : input.installDate,
      acceptanceDate:
        input.acceptanceDate === undefined ? current.acceptance_date : input.acceptanceDate,
      warrantyStartDate:
        input.warrantyStartDate === undefined ? current.warranty_start_date : input.warrantyStartDate,
      warrantyUntil: input.warrantyUntil === undefined ? current.warranty_until : input.warrantyUntil,
      lifecycleStatus: (input.lifecycleStatus ?? current.lifecycle_status) as AssetLifecycleStatus,
      serviceOwnerAccountId:
        input.serviceOwnerAccountId === undefined
          ? current.service_owner_account_id
          : input.serviceOwnerAccountId,
      conditionNote: input.conditionNote === undefined ? current.condition_note : input.conditionNote,
      remark: input.remark === undefined ? current.remark : input.remark,
    };
    this.validateSerialQuantity(next.serialNo, next.quantity);
    this.validateDateSequence({
      deliveryDate: next.deliveryDate,
      installDate: next.installDate,
      acceptanceDate: next.acceptanceDate,
    });

    const brandNorm = normalizeBrand(next.brand);
    const modelNorm = normalizeModel(next.model);
    const serialNorm = next.serialNo ? normalizeSerial(next.serialNo) : null;
    await this.assertSerialUnique(brandNorm, serialNorm, input.id);

    const result = await this.db
      .prepare(
        `UPDATE asset SET brand=?, brand_normalized=?, model=?, model_normalized=?,
           serial_no=?, serial_no_normalized=?, installed_organization_unit_id=?, custodian_contact_id=?,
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
      )
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const audit = this.audit({
      ...input,
      action: 'asset.patch',
      entityId: input.id,
      before: toPublicAsset(current, input.now),
      after: next,
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    return this.get(input.id, input.now);
  }

  async archive(input: ServiceBase & { id: number; rowVersion: number; reason: string }) {
    const _current = await this.loadMutable(input.id, input.rowVersion);
    if (await this.repo().hasActiveServiceCases(input.id)) {
      throw new AppError('ASSET_HAS_ACTIVE_SERVICE_CASES', '设备存在未关闭的售后事件，不能归档');
    }
    const result = await this.db
      .prepare(
        `UPDATE asset SET archived_at=?, archived_by_account_id=?, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(input.now, input.actor.id, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const audit = this.audit({
      ...input,
      action: 'asset.archive',
      entityId: input.id,
      reason: input.reason,
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    return this.get(input.id, input.now);
  }

  async restore(input: ServiceBase & { id: number; rowVersion: number; reason: string }) {
    const row = await this.repo().findById(input.id);
    if (!row || !row.archived_at) throw new AppError('NOT_FOUND', '设备不存在或未归档');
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
        throw new AppError('ASSET_SERIAL_DUPLICATE', '恢复后与现有未归档设备序列号冲突');
      }
    }
    await this.db
      .prepare(
        `UPDATE asset SET archived_at=NULL, archived_by_account_id=NULL, updated_at=?, row_version=row_version+1
         WHERE id=? AND row_version=?`,
      )
      .bind(input.now, input.id, input.rowVersion)
      .run();
    const audit = this.audit({
      ...input,
      action: 'asset.restore',
      entityId: input.id,
      reason: input.reason,
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();
    return this.get(input.id, input.now);
  }

  async generateFromContractItem(
    input: ServiceBase & {
      contractItemId: number;
      quantity: number;
      mode: 'per_unit' | 'batch';
      confirmEndUserOrganizationId: number;
    },
  ) {
    if (input.quantity <= 0) {
      throw new AppError('VALIDATION_ERROR', '生成数量必须大于 0');
    }
    const item = await this.db
      .prepare('SELECT * FROM contract_item WHERE id = ?')
      .bind(input.contractItemId)
      .first<ContractItemRow>();
    if (!item) throw new AppError('NOT_FOUND', '合同明细不存在');
    const contract = await this.db
      .prepare('SELECT * FROM contract WHERE id = ?')
      .bind(item.contract_id)
      .first<ContractRow>();
    if (!contract) throw new AppError('NOT_FOUND', '合同不存在');
    if (!['signed', 'performing', 'completed'].includes(contract.status)) {
      throw new AppError('CONTRACT_STATUS_TRANSITION_INVALID', '只有已签署/履约中/已完成的合同可生成设备');
    }
    const endUser = await this.db
      .prepare(
        `SELECT organization_unit_id FROM contract_party WHERE contract_id = ? AND role = 'end_user' LIMIT 1`,
      )
      .bind(contract.id)
      .first<{ organization_unit_id: number }>();
    if (!endUser) {
      throw new AppError('CONTRACT_PARTY_REQUIRED', '合同缺少最终用户，不能生成设备');
    }
    if (endUser.organization_unit_id !== input.confirmEndUserOrganizationId) {
      throw new AppError('VALIDATION_ERROR', '最终用户确认与合同不一致');
    }

    const existing = await this.repo().generatedQuantityForItem(input.contractItemId);
    if (existing + input.quantity > item.quantity) {
      throw new AppError('ASSET_CONTRACT_QUANTITY_EXCEEDED', '生成数量超过合同明细剩余可生成数量');
    }

    const createdIds: number[] = [];
    const inserts = input.mode === 'per_unit' ? input.quantity : 1;
    const eachQty = input.mode === 'per_unit' ? 1 : input.quantity;

    for (let i = 0; i < inserts; i += 1) {
      const insert = await this.db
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
          endUser.organization_unit_id,
          endUser.organization_unit_id,
          eachQty,
          input.now,
          input.now,
        )
        .run();
      const assetId = Number(insert.meta.last_row_id);
      createdIds.push(assetId);
      await this.db
        .prepare(
          `INSERT INTO asset_history (asset_id, event_type, event_date, description, created_by_account_id, created_at)
           VALUES (?, 'created', ?, ?, ?, ?)`,
        )
        .bind(assetId, input.now.slice(0, 10), '由合同明细生成设备占位', input.actor.id, input.now)
        .run();
    }

    const audit = this.audit({
      ...input,
      action: 'asset.generate_from_contract_item',
      entityId: createdIds[0] ?? 0,
      after: { contractItemId: input.contractItemId, createdIds, quantity: input.quantity },
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();

    return {
      createdIds,
      items: await Promise.all(createdIds.map((id) => this.get(id, input.now))),
    };
  }

  async split(
    input: ServiceBase & { id: number; rowVersion: number; quantities: number[]; reason: string },
  ) {
    const current = await this.loadMutable(input.id, input.rowVersion);
    const sum = input.quantities.reduce((a, b) => a + b, 0);
    if (sum !== current.quantity) {
      throw new AppError('ASSET_SPLIT_INVALID', '拆分数量之和必须等于原数量');
    }
    if (current.serial_no_normalized) {
      throw new AppError('ASSET_SPLIT_INVALID', '已有序列号的单台设备不能拆分');
    }
    if (input.quantities.length < 2) {
      throw new AppError('ASSET_SPLIT_INVALID', '至少拆成两条记录');
    }

    const newIds: number[] = [];
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'asset.split',
      entityType: 'asset',
      entityId: input.id,
      after: { quantities: input.quantities },
      reason: input.reason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'asset', id: input.id, expectedRowVersion: input.rowVersion }],
    });
    const statements = [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          `UPDATE asset SET quantity=?, updated_at=?, row_version=row_version+1 WHERE id=? AND row_version=?`,
        )
        .bind(input.quantities[0], input.now, input.id, input.rowVersion),
    ];
    for (let i = 1; i < input.quantities.length; i += 1) {
      statements.push(
        this.db.prepare(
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
        ).bind(input.quantities[i], input.now, input.now, input.id),
      );
    }
    let results: D1Result[];
    try {
      results = await this.db.batch(statements);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('NOT NULL constraint failed')) {
        throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
      }
      throw error;
    }
    newIds.push(input.id);
    for (let i = 2; i < results.length; i += 1) {
      newIds.push(Number(results[i]?.meta.last_row_id ?? 0));
    }

    for (const assetId of newIds) {
      await this.db
        .prepare(
          `INSERT INTO asset_history (asset_id, event_type, event_date, description, created_by_account_id, created_at)
           VALUES (?, 'correction', ?, ?, ?, ?)`,
        )
        .bind(assetId, input.now.slice(0, 10), `拆分：${input.reason}`, input.actor.id, input.now)
        .run();
    }
    return { assetIds: newIds, items: await Promise.all(newIds.map((id) => this.get(id, input.now))) };
  }

  private async lifecycleEvent(
    input: ServiceBase & {
      id: number;
      rowVersion: number;
      eventType: 'delivery' | 'installation' | 'acceptance' | 'transfer' | 'status_change' | 'retirement';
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
      if (!toOrg) throw new AppError('VALIDATION_ERROR', '调拨目标单位必填');
      installedOrg = toOrg;
      custodian = input.custodianContactId ?? custodian;
    }

    let lifecycle = current.lifecycle_status as AssetLifecycleStatus;
    if (input.eventType === 'delivery') lifecycle = 'delivering';
    if (input.eventType === 'installation') lifecycle = 'installing';
    if (input.eventType === 'acceptance') lifecycle = 'active';
    if (input.newLifecycleStatus) lifecycle = input.newLifecycleStatus;
    if (input.eventType === 'retirement') lifecycle = 'retired';

    let warrantyStart = current.warranty_start_date;
    let warrantyUntil = current.warranty_until;
    if (current.contract_item_id && (input.eventType === 'delivery' || input.eventType === 'installation' || input.eventType === 'acceptance')) {
      const item = await this.db
        .prepare('SELECT warranty_months, warranty_start_rule, specified_warranty_start_date FROM contract_item WHERE id=?')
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
    const audit = this.audit({
      ...input,
      action: `asset.${input.eventType}`,
      entityId: input.id,
      reason: input.reason ?? input.note ?? null,
    });
    statements.push(this.db.prepare(audit.sql).bind(...audit.params));
    const results = await this.db.batch(statements);
    if ((results[0]?.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    return this.get(input.id, input.now);
  }

  recordDelivery(input: ServiceBase & { id: number; rowVersion: number; date: string; note?: string }) {
    return this.lifecycleEvent({ ...input, eventType: 'delivery' });
  }

  recordInstallation(input: ServiceBase & { id: number; rowVersion: number; date: string; note?: string }) {
    return this.lifecycleEvent({ ...input, eventType: 'installation' });
  }

  recordAcceptance(input: ServiceBase & { id: number; rowVersion: number; date: string; note?: string }) {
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
        date: input.now.slice(0, 10),
        newLifecycleStatus: 'retired',
        reason: input.reason,
      });
    }
    return this.lifecycleEvent({
      ...input,
      eventType: 'status_change',
      date: input.now.slice(0, 10),
      newLifecycleStatus: input.lifecycleStatus,
      reason: input.reason,
    });
  }

  async history(id: number) {
    const row = await this.repo().findById(id);
    if (!row) throw new AppError('NOT_FOUND', '设备不存在');
    const history = await this.repo().history(id);
    return { items: history.map(toPublicHistory) };
  }
}
