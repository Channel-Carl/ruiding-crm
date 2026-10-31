import type { ServiceCaseStatus, ServiceCaseType } from '@ruiding/shared';

export type ServiceCaseRow = {
  id: number;
  case_no: string;
  legacy_contract_no: string | null;
  asset_id: number;
  related_case_id: number | null;
  reported_by_contact_id: number | null;
  type: string;
  priority: string;
  status: string;
  subject: string;
  problem_description: string;
  owner_account_id: number;
  reported_at: string;
  scheduled_at: string | null;
  province: string | null;
  city: string | null;
  address: string | null;
  is_online: number | null;
  resolved_at: string | null;
  closed_at: string | null;
  charge_type: string;
  estimated_fee_cents: number | null;
  actual_fee_cents: number | null;
  resolution: string | null;
  cancel_reason: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
  asset_brand?: string | null;
  asset_model?: string | null;
  asset_serial_no?: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
};

export type ServiceCaseAssetContextRow = {
  service_case_id: number;
  seq_no: number;
  asset_id: number;
  brand: string;
  model: string;
  serial_no: string | null;
  contract_id: number | null;
  contract_no: string | null;
  customer_organization_unit_id: number;
  customer_name: string;
  buyer_name: string | null;
  end_user_name: string | null;
};

export type ServiceCaseAssetOptionRow = Omit<
  ServiceCaseAssetContextRow,
  'service_case_id' | 'seq_no'
>;

const SORT_COLUMNS: Record<string, string> = {
  reportedAt: `CASE sc.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
    sc.reported_at DESC`,
  priority: `CASE sc.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
    sc.reported_at DESC`,
  status: 'sc.status ASC, sc.reported_at DESC',
  contractRecent: 'COALESCE(sc.scheduled_at, sc.created_at) DESC',
};

export function serviceCaseSortColumn(sortKey: string | undefined): string {
  return SORT_COLUMNS[sortKey ?? ''] ?? 'sc.reported_at';
}

export class ServiceCaseRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<ServiceCaseRow | null> {
    return this.db
      .prepare(
        `SELECT sc.*, a.brand AS asset_brand, a.model AS asset_model, a.serial_no AS asset_serial_no,
           ct.name AS contact_name, ct.phone AS contact_phone, ct.email AS contact_email
         FROM service_case sc
         LEFT JOIN asset a ON a.id = sc.asset_id
         LEFT JOIN contact ct ON ct.id = sc.reported_by_contact_id
         WHERE sc.id = ?`,
      )
      .bind(id)
      .first<ServiceCaseRow>();
  }

  async stats(input: {
    todayStart: string;
    todayEnd: string;
    weekStart: string;
    weekEnd: string;
  }): Promise<{ all: number; open: number; today: number; week: number }> {
    const row = await this.db
      .prepare(
        `SELECT
           COUNT(*) AS all_count,
           IFNULL(SUM(CASE WHEN status NOT IN ('resolved','closed','cancelled') THEN 1 ELSE 0 END), 0) AS open_count,
           IFNULL(SUM(CASE WHEN status NOT IN ('resolved','closed','cancelled')
             AND scheduled_at >= ? AND scheduled_at <= ? THEN 1 ELSE 0 END), 0) AS today_count,
           IFNULL(SUM(CASE WHEN scheduled_at >= ? AND scheduled_at <= ? THEN 1 ELSE 0 END), 0) AS week_count
         FROM service_case
         WHERE archived_at IS NULL`,
      )
      .bind(input.todayStart, input.todayEnd, input.weekStart, input.weekEnd)
      .first<{
        all_count: number;
        open_count: number;
        today_count: number;
        week_count: number;
      }>();
    return {
      all: row?.all_count ?? 0,
      open: row?.open_count ?? 0,
      today: row?.today_count ?? 0,
      week: row?.week_count ?? 0,
    };
  }

  async list(input: {
    q?: string;
    status?: ServiceCaseStatus;
    priority?: string;
    ownerAccountId?: number;
    assetId?: number;
    contractId?: number;
    installedOrganizationUnitId?: number;
    type?: ServiceCaseType;
    chargeType?: string;
    scheduledFrom?: string;
    scheduledTo?: string;
    reportedFrom?: string;
    reportedTo?: string;
    overdue?: boolean;
    archived?: boolean;
    done?: boolean;
    sortColumn: string;
    page: number;
    pageSize: number;
    nowIso: string;
  }): Promise<{ rows: ServiceCaseRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.archived) where.push('sc.archived_at IS NULL');
    if (input.q) {
      where.push(
        `(sc.case_no LIKE ? ESCAPE '\\' OR sc.subject LIKE ? ESCAPE '\\'
          OR IFNULL(sc.legacy_contract_no,'') LIKE ? ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM service_case_asset sca
            JOIN asset a ON a.id = sca.asset_id
            LEFT JOIN contract_item ci ON ci.id = a.contract_item_id
            LEFT JOIN contract c ON c.id = ci.contract_id
            WHERE sca.service_case_id = sc.id AND (
              IFNULL(a.serial_no,'') LIKE ? ESCAPE '\\'
              OR a.brand LIKE ? ESCAPE '\\' OR a.model LIKE ? ESCAPE '\\'
              OR IFNULL(c.contract_no,'') LIKE ? ESCAPE '\\'
              OR (c.id IS NULL AND EXISTS (
                SELECT 1 FROM organization_unit customer
                WHERE customer.id = a.installed_organization_unit_id AND customer.name LIKE ? ESCAPE '\\'
              ))
              OR EXISTS (
                SELECT 1 FROM contract_party cp
                WHERE cp.contract_id = c.id AND cp.role IN ('buyer','end_user')
                  AND cp.name_snapshot LIKE ? ESCAPE '\\'
              )
            )
          ))`,
      );
      const like = `%${input.q}%`;
      params.push(like, like, like, like, like, like, like, like, like);
    }
    if (input.status) {
      where.push('sc.status = ?');
      params.push(input.status);
    }
    if (input.priority) {
      where.push('sc.priority = ?');
      params.push(input.priority);
    }
    if (input.ownerAccountId) {
      where.push('sc.owner_account_id = ?');
      params.push(input.ownerAccountId);
    }
    if (input.assetId) {
      where.push(
        'EXISTS (SELECT 1 FROM service_case_asset sca WHERE sca.service_case_id = sc.id AND sca.asset_id = ?)',
      );
      params.push(input.assetId);
    }
    if (input.contractId) {
      where.push(
        `EXISTS (
          SELECT 1 FROM service_case_asset sca
          JOIN asset a ON a.id = sca.asset_id
          JOIN contract_item ci ON ci.id = a.contract_item_id
          WHERE sca.service_case_id = sc.id AND ci.contract_id = ?
        )`,
      );
      params.push(input.contractId);
    }
    if (input.installedOrganizationUnitId) {
      where.push(
        `EXISTS (
          SELECT 1 FROM service_case_asset sca JOIN asset a ON a.id = sca.asset_id
          WHERE sca.service_case_id = sc.id AND a.installed_organization_unit_id = ?
        )`,
      );
      params.push(input.installedOrganizationUnitId);
    }
    if (input.type) {
      where.push('sc.type = ?');
      params.push(input.type);
    }
    if (input.chargeType) {
      where.push('sc.charge_type = ?');
      params.push(input.chargeType);
    }
    if (input.scheduledFrom) {
      where.push('sc.scheduled_at >= ?');
      params.push(input.scheduledFrom);
    }
    if (input.scheduledTo) {
      where.push('sc.scheduled_at < ?');
      params.push(input.scheduledTo);
    }
    if (input.reportedFrom) {
      where.push('sc.reported_at >= ?');
      params.push(input.reportedFrom);
    }
    if (input.reportedTo) {
      where.push('sc.reported_at <= ?');
      params.push(input.reportedTo);
    }
    if (input.overdue) {
      where.push(
        `sc.status NOT IN ('closed','cancelled','resolved') AND sc.scheduled_at IS NOT NULL AND sc.scheduled_at < ?`,
      );
      params.push(input.nowIso);
    }
    if (input.done === true) {
      where.push(`sc.status IN ('resolved','closed')`);
    } else if (input.done === false) {
      where.push(`sc.status NOT IN ('resolved','closed','cancelled')`);
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM service_case sc ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT sc.*, a.brand AS asset_brand, a.model AS asset_model, a.serial_no AS asset_serial_no
         FROM service_case sc
         LEFT JOIN asset a ON a.id = sc.asset_id
         ${whereClause}
         ORDER BY CASE WHEN sc.status IN ('resolved','closed','cancelled') THEN 1 ELSE 0 END,
           ${input.sortColumn}, sc.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ServiceCaseRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }

  async assetContexts(caseIds: number[]): Promise<ServiceCaseAssetContextRow[]> {
    if (caseIds.length === 0) return [];
    const placeholders = caseIds.map(() => '?').join(',');
    const result = await this.db
      .prepare(
        `SELECT sca.service_case_id, sca.seq_no, a.id AS asset_id, a.brand, a.model,
           a.serial_no, a.installed_organization_unit_id AS customer_organization_unit_id,
           customer.name AS customer_name, c.id AS contract_id, c.contract_no,
           (SELECT cp.name_snapshot FROM contract_party cp
             WHERE cp.contract_id = c.id AND cp.role = 'buyer' ORDER BY cp.id LIMIT 1) AS buyer_name,
           (SELECT cp.name_snapshot FROM contract_party cp
             WHERE cp.contract_id = c.id AND cp.role = 'end_user' ORDER BY cp.id LIMIT 1) AS end_user_name
         FROM service_case_asset sca
         JOIN asset a ON a.id = sca.asset_id
         JOIN organization_unit customer ON customer.id = a.installed_organization_unit_id
         LEFT JOIN contract_item ci ON ci.id = a.contract_item_id
         LEFT JOIN contract c ON c.id = ci.contract_id
         WHERE sca.service_case_id IN (${placeholders})
         ORDER BY sca.service_case_id, sca.seq_no`,
      )
      .bind(...caseIds)
      .all<ServiceCaseAssetContextRow>();
    return result.results;
  }

  async assetOptions(input: {
    q?: string;
    contractId?: number;
    assetId?: number;
    page: number;
    pageSize: number;
  }): Promise<{ rows: ServiceCaseAssetOptionRow[]; total: number }> {
    const where = ['a.archived_at IS NULL'];
    const params: unknown[] = [];
    if (input.contractId) {
      where.push('c.id = ?');
      params.push(input.contractId);
    }
    if (input.assetId) {
      where.push('a.id = ?');
      params.push(input.assetId);
    }
    if (input.q) {
      where.push(
        `(a.brand LIKE ? ESCAPE '\\' OR a.model LIKE ? ESCAPE '\\'
          OR IFNULL(a.serial_no,'') LIKE ? ESCAPE '\\' OR IFNULL(c.contract_no,'') LIKE ? ESCAPE '\\'
          OR (c.id IS NULL AND customer.name LIKE ? ESCAPE '\\')
          OR EXISTS (
            SELECT 1 FROM contract_party cp
            WHERE cp.contract_id = c.id AND cp.role IN ('buyer','end_user')
              AND cp.name_snapshot LIKE ? ESCAPE '\\'
          ))`,
      );
      const like = `%${input.q}%`;
      params.push(like, like, like, like, like, like);
    }
    const from = `FROM asset a
      JOIN organization_unit customer ON customer.id = a.installed_organization_unit_id
      LEFT JOIN contract_item ci ON ci.id = a.contract_item_id
      LEFT JOIN contract c ON c.id = ci.contract_id`;
    const whereClause = `WHERE ${where.join(' AND ')}`;
    const count = await this.db
      .prepare(`SELECT COUNT(*) AS count ${from} ${whereClause}`)
      .bind(...params)
      .first<{ count: number }>();
    const result = await this.db
      .prepare(
        `SELECT a.id AS asset_id, a.brand, a.model, a.serial_no,
           a.installed_organization_unit_id AS customer_organization_unit_id, customer.name AS customer_name,
           c.id AS contract_id, c.contract_no,
           (SELECT cp.name_snapshot FROM contract_party cp
             WHERE cp.contract_id = c.id AND cp.role = 'buyer' ORDER BY cp.id LIMIT 1) AS buyer_name,
           (SELECT cp.name_snapshot FROM contract_party cp
             WHERE cp.contract_id = c.id AND cp.role = 'end_user' ORDER BY cp.id LIMIT 1) AS end_user_name
         ${from} ${whereClause}
         ORDER BY (c.id IS NULL), c.sign_date DESC, c.id DESC, a.brand, a.model, a.id
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ServiceCaseAssetOptionRow>();
    return { rows: result.results, total: count?.count ?? 0 };
  }
}
