import type { AssetLifecycleStatus, AssetSourceType } from '@ruiding/shared';
import { shanghaiToday } from '../../lib/payment-status';

export type AssetRow = {
  id: number;
  source_type: string;
  contract_item_id: number | null;
  product_id: number | null;
  brand: string;
  brand_normalized: string;
  model: string;
  model_normalized: string;
  serial_no: string | null;
  serial_no_normalized: string | null;
  owner_organization_unit_id: number;
  installed_organization_unit_id: number;
  custodian_contact_id: number | null;
  quantity: number;
  purchase_date: string | null;
  delivery_date: string | null;
  install_date: string | null;
  acceptance_date: string | null;
  warranty_start_date: string | null;
  warranty_until: string | null;
  lifecycle_status: string;
  service_owner_account_id: number | null;
  last_service_date: string | null;
  next_service_due_date: string | null;
  condition_note: string | null;
  remark: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
  contract_no?: string | null;
  source_contract_id?: number | null;
};

export type AssetHistoryRow = {
  id: number;
  asset_id: number;
  event_type: string;
  event_date: string;
  from_organization_unit_id: number | null;
  to_organization_unit_id: number | null;
  from_status: string | null;
  to_status: string | null;
  description: string;
  created_by_account_id: number;
  created_at: string;
};

const SORT_COLUMNS: Record<string, string> = {
  updatedAt: 'a.updated_at',
  createdAt: 'a.created_at',
  brand: 'a.brand',
  warrantyUntil: 'a.warranty_until',
};

export function assetSortColumn(sortKey: string | undefined): string {
  return SORT_COLUMNS[sortKey ?? ''] ?? 'a.updated_at';
}

export class AssetRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<AssetRow | null> {
    return this.db
      .prepare(
        `SELECT a.*, c.id AS source_contract_id, c.contract_no AS contract_no
         FROM asset a
         LEFT JOIN contract_item ci ON ci.id = a.contract_item_id
         LEFT JOIN contract c ON c.id = ci.contract_id
         WHERE a.id = ?`,
      )
      .bind(id)
      .first<AssetRow>();
  }

  async generatedQuantityForItem(contractItemId: number): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COALESCE(SUM(quantity), 0) AS total FROM asset
         WHERE contract_item_id = ? AND archived_at IS NULL`,
      )
      .bind(contractItemId)
      .first<{ total: number }>();
    return row?.total ?? 0;
  }

  async hasActiveServiceCases(assetId: number): Promise<boolean> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM service_case
         WHERE asset_id = ? AND archived_at IS NULL
           AND status NOT IN ('closed', 'cancelled')`,
      )
      .bind(assetId)
      .first<{ count: number }>();
    return (row?.count ?? 0) > 0;
  }

  history(assetId: number): Promise<AssetHistoryRow[]> {
    return this.db
      .prepare(
        `SELECT * FROM asset_history WHERE asset_id = ?
         ORDER BY event_date DESC, id DESC`,
      )
      .bind(assetId)
      .all<AssetHistoryRow>()
      .then((result) => result.results);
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
    sortColumn: string;
    page: number;
    pageSize: number;
    nowIso: string;
  }): Promise<{ rows: AssetRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    const today = shanghaiToday(input.nowIso);

    if (!input.archived) where.push('a.archived_at IS NULL');
    if (input.q) {
      where.push(
        `(a.brand LIKE ? ESCAPE '\\' OR a.model LIKE ? ESCAPE '\\' OR a.serial_no LIKE ? ESCAPE '\\')`,
      );
      const like = `%${input.q}%`;
      params.push(like, like, like);
    }
    if (input.brand) {
      where.push('a.brand_normalized = ?');
      params.push(input.brand);
    }
    if (input.model) {
      where.push('a.model_normalized = ?');
      params.push(input.model);
    }
    if (input.productId) {
      where.push('a.product_id = ?');
      params.push(input.productId);
    }
    if (input.ownerOrganizationUnitId) {
      where.push('a.owner_organization_unit_id = ?');
      params.push(input.ownerOrganizationUnitId);
    }
    if (input.installedOrganizationUnitId) {
      where.push('a.installed_organization_unit_id = ?');
      params.push(input.installedOrganizationUnitId);
    }
    if (input.custodianContactId) {
      where.push('a.custodian_contact_id = ?');
      params.push(input.custodianContactId);
    }
    if (input.sourceType) {
      where.push('a.source_type = ?');
      params.push(input.sourceType);
    }
    if (input.lifecycleStatus) {
      where.push('a.lifecycle_status = ?');
      params.push(input.lifecycleStatus);
    }
    if (input.serviceOwnerAccountId) {
      where.push('a.service_owner_account_id = ?');
      params.push(input.serviceOwnerAccountId);
    }
    if (input.purchaseDateFrom) {
      where.push('a.purchase_date >= ?');
      params.push(input.purchaseDateFrom);
    }
    if (input.purchaseDateTo) {
      where.push('a.purchase_date <= ?');
      params.push(input.purchaseDateTo);
    }
    if (input.installDateFrom) {
      where.push('a.install_date >= ?');
      params.push(input.installDateFrom);
    }
    if (input.installDateTo) {
      where.push('a.install_date <= ?');
      params.push(input.installDateTo);
    }
    if (input.olderThanFiveYears) {
      where.push(`a.purchase_date IS NOT NULL AND a.purchase_date <= date(?, '-5 years')`);
      params.push(today);
    }
    if (input.warrantyExpiring) {
      where.push(
        `a.archived_at IS NULL AND a.lifecycle_status != 'retired'
         AND a.warranty_until IS NOT NULL AND a.warranty_until >= ? AND a.warranty_until <= date(?, '+30 days')`,
      );
      params.push(today, today);
    }
    if (input.maintenanceOverdue) {
      where.push(
        `a.archived_at IS NULL AND a.next_service_due_date IS NOT NULL AND a.next_service_due_date < ?`,
      );
      params.push(today);
    }
    if (input.competitor) {
      where.push("a.source_type = 'competitor'");
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM asset a ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const sortDir = input.sortColumn === 'a.warranty_until' ? 'ASC' : 'DESC';
    const nullsLast =
      input.sortColumn === 'a.warranty_until' ? 'a.warranty_until IS NULL, ' : '';
    const rows = await this.db
      .prepare(
        `SELECT a.*, c.contract_no, c.id AS source_contract_id
         FROM asset a
         LEFT JOIN contract_item ci ON ci.id = a.contract_item_id
         LEFT JOIN contract c ON c.id = ci.contract_id
         ${whereClause}
         ORDER BY ${nullsLast}${input.sortColumn} ${sortDir}, a.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<AssetRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }
}
