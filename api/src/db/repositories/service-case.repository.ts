import type { ServiceCaseStatus, ServiceCaseType } from '@ruiding/shared';

export type ServiceCaseRow = {
  id: number;
  case_no: string;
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
};

const SORT_COLUMNS: Record<string, string> = {
  reportedAt: 'sc.reported_at',
  priority: 'sc.priority',
  status: 'sc.status',
};

export function serviceCaseSortColumn(sortKey: string | undefined): string {
  return SORT_COLUMNS[sortKey ?? ''] ?? 'sc.reported_at';
}

export class ServiceCaseRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<ServiceCaseRow | null> {
    return this.db
      .prepare(
        `SELECT sc.*, a.brand AS asset_brand, a.model AS asset_model, a.serial_no AS asset_serial_no
         FROM service_case sc LEFT JOIN asset a ON a.id = sc.asset_id WHERE sc.id = ?`,
      )
      .bind(id)
      .first<ServiceCaseRow>();
  }

  async list(input: {
    q?: string;
    status?: ServiceCaseStatus;
    priority?: string;
    ownerAccountId?: number;
    assetId?: number;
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
          OR EXISTS (SELECT 1 FROM asset a WHERE a.id = sc.asset_id AND IFNULL(a.serial_no,'') LIKE ? ESCAPE '\\'))`,
      );
      const like = `%${input.q}%`;
      params.push(like, like, like);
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
      where.push('sc.asset_id = ?');
      params.push(input.assetId);
    }
    if (input.installedOrganizationUnitId) {
      where.push(
        'EXISTS (SELECT 1 FROM asset a WHERE a.id = sc.asset_id AND a.installed_organization_unit_id = ?)',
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
      where.push('sc.scheduled_at <= ?');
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
         ORDER BY CASE WHEN sc.status IN ('closed','cancelled') THEN 1 ELSE 0 END,
           CASE sc.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
           ${input.sortColumn} DESC, sc.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
      .all<ServiceCaseRow>();
    return { rows: rows.results, total: countRow?.count ?? 0 };
  }
}
