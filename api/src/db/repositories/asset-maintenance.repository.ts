import type { MaintenanceFields } from '@ruiding/shared';

export interface MaintenancePlanRow {
  id: number;
  source_product_id: number | null;
  source_config_version: number | null;
  asset_id: number;
  title: string;
  kind: MaintenanceFields['kind'];
  interval_months: number | null;
  enabled: number;
  completed_cycles: number;
  last_completed_date: string | null;
  followup_status: MaintenanceFields['followupStatus'];
  followup_note: string | null;
  deferred_until: string | null;
  opportunity_id: number | null;
  service_case_id: number | null;
  row_version: number;
  archived_at: string | null;
  warranty_start_date: string | null;
  asset_row_version: number;
  asset_archived_at: string | null;
  lifecycle_status: string;
  brand: string;
  model: string;
  serial_no: string | null;
  organization_id: number;
  organization_name: string;
  contact_id: number | null;
  contact_name: string | null;
  owner_account_id: number | null;
  owner_name: string | null;
  opportunity_title: string | null;
  service_case_no: string | null;
}

const SELECT = `SELECT p.id, p.source_product_id, p.source_config_version, p.asset_id, p.title, p.kind, p.interval_months, p.enabled,
  p.completed_cycles, p.last_completed_date, p.followup_status, p.followup_note,
  p.deferred_until, p.opportunity_id, p.service_case_id, p.row_version, p.archived_at,
  a.warranty_start_date, a.row_version AS asset_row_version, a.archived_at AS asset_archived_at,
  a.lifecycle_status, a.brand, a.model, a.serial_no,
  a.installed_organization_unit_id AS organization_id, ou.name AS organization_name,
  a.custodian_contact_id AS contact_id, contact.name AS contact_name,
  c.owner_account_id, owner.display_name AS owner_name,
  o.title AS opportunity_title, sc.case_no AS service_case_no
  FROM asset_maintenance_plan p JOIN asset a ON a.id = p.asset_id
  JOIN organization_unit ou ON ou.id = a.installed_organization_unit_id
  LEFT JOIN contact ON contact.id = a.custodian_contact_id
  LEFT JOIN contract_item ci ON ci.id = a.contract_item_id
  LEFT JOIN contract c ON c.id = ci.contract_id AND c.archived_at IS NULL
  LEFT JOIN account owner ON owner.id = c.owner_account_id
  LEFT JOIN opportunity o ON o.id = p.opportunity_id
  LEFT JOIN service_case sc ON sc.id = p.service_case_id`;

export class AssetMaintenanceRepository {
  constructor(private readonly db: D1Database) {}

  find(id: number) {
    return this.db.prepare(`${SELECT} WHERE p.id = ?`).bind(id).first<MaintenancePlanRow>();
  }

  async findMany(ids: number[]) {
    if (!ids.length) return new Map<number, MaintenancePlanRow>();
    const rows = await this.db
      .prepare(`${SELECT} WHERE p.id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify([...new Set(ids)]))
      .all<MaintenancePlanRow>();
    return new Map(rows.results.map((row) => [row.id, row]));
  }

  async scan(afterId: number, limit: number, assetId?: number) {
    const rows = await this.db
      .prepare(
        `${SELECT}
      WHERE p.archived_at IS NULL AND a.archived_at IS NULL AND p.id > ?
      ${assetId ? 'AND p.asset_id = ?' : ''} ORDER BY p.id LIMIT ?`,
      )
      .bind(afterId, ...(assetId ? [assetId] : []), limit)
      .all<MaintenancePlanRow>();
    return rows.results;
  }

  insert(assetId: number, fields: MaintenanceFields, now: string) {
    return this.db
      .prepare(
        `INSERT INTO asset_maintenance_plan
      (asset_id, title, kind, interval_months, enabled, followup_status, followup_note,
       deferred_until, opportunity_id, service_case_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        assetId,
        fields.title,
        fields.kind,
        fields.intervalMonths,
        Number(fields.enabled),
        fields.followupStatus,
        fields.followupNote,
        fields.deferredUntil,
        fields.opportunityId,
        fields.serviceCaseId,
        now,
        now,
      );
  }

  update(id: number, version: number, fields: MaintenanceFields, now: string) {
    return this.db
      .prepare(
        `UPDATE asset_maintenance_plan SET title=?, kind=?, interval_months=?,
      enabled=?, followup_status=?, followup_note=?, deferred_until=?, opportunity_id=?, service_case_id=?,
      row_version=row_version+1, updated_at=? WHERE id=? AND row_version=? AND archived_at IS NULL`,
      )
      .bind(
        fields.title,
        fields.kind,
        fields.intervalMonths,
        Number(fields.enabled),
        fields.followupStatus,
        fields.followupNote,
        fields.deferredUntil,
        fields.opportunityId,
        fields.serviceCaseId,
        now,
        id,
        version,
      );
  }

  complete(id: number, version: number, date: string, note: string | null, now: string) {
    return this.db
      .prepare(
        `UPDATE asset_maintenance_plan SET completed_cycles=completed_cycles+1,
      last_completed_date=?, followup_status='pending', followup_note=?, deferred_until=NULL,
      opportunity_id=NULL, service_case_id=NULL,
      row_version=row_version+1, updated_at=? WHERE id=? AND row_version=? AND archived_at IS NULL`,
      )
      .bind(date, note, now, id, version);
  }

  archive(id: number, version: number, now: string) {
    return this.db
      .prepare(
        `UPDATE asset_maintenance_plan SET archived_at=?, updated_at=?,
      row_version=row_version+1 WHERE id=? AND row_version=? AND archived_at IS NULL`,
      )
      .bind(now, now, id, version);
  }
}
