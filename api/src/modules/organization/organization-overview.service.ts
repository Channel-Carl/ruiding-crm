import type { OrganizationOverview } from '@ruiding/shared';
import type { AccountRow } from '../../db/repositories/account.repository';

const PER_BLOCK_LIMIT = 10;

const EFFECTIVE_RECEIPT_SUM = `(
  SELECT COALESCE(SUM(r.amount_cents), 0)
  FROM payment_receipt r
  JOIN payment_installment i ON i.id = r.payment_installment_id
  WHERE i.contract_id = c.id
    AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM payment_receipt rev
      WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
    )
)`;

/**
 * slice-06 6D: one call returning the five customer-map 360 blocks.
 * Each block is capped and carries a total; blocks without module permission are
 * returned empty with forbidden=true instead of failing the whole request.
 */
export class OrganizationOverviewService {
  constructor(private readonly db: D1Database) {}

  private async canView(actor: AccountRow, moduleName: string): Promise<boolean> {
    if (actor.is_admin === 1) return true;
    const row = await this.db
      .prepare('SELECT can_view FROM account_permission WHERE account_id = ? AND module = ?')
      .bind(actor.id, moduleName)
      .first<{ can_view: number }>();
    return row?.can_view === 1;
  }

  async overview(actor: AccountRow, organizationUnitId: number): Promise<OrganizationOverview> {
    const [contacts, opportunities, contracts, assets, serviceCases] = await Promise.all([
      this.contactsBlock(organizationUnitId),
      this.opportunitiesBlock(actor, organizationUnitId),
      this.contractsBlock(actor, organizationUnitId),
      this.assetsBlock(actor, organizationUnitId),
      this.serviceCasesBlock(actor, organizationUnitId),
    ]);
    return { contacts, opportunities, contracts, assets, serviceCases };
  }

  private async contactsBlock(orgId: number) {
    const ids = await this.orgScopeIds(orgId);
    if (ids.length === 0) {
      return { items: [] as Array<{ id: number; name: string }>, total: 0 };
    }
    const placeholders = ids.map(() => '?').join(',');
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(DISTINCT c.id) AS total FROM contact c
         JOIN contact_affiliation a ON a.contact_id = c.id
         WHERE c.archived_at IS NULL AND a.end_date IS NULL AND a.organization_unit_id IN (${placeholders})`,
      )
      .bind(...ids)
      .first<{ total: number }>();
    const rows = await this.db
      .prepare(
        `SELECT DISTINCT c.id, c.name FROM contact c
         JOIN contact_affiliation a ON a.contact_id = c.id
         WHERE c.archived_at IS NULL AND a.end_date IS NULL AND a.organization_unit_id IN (${placeholders})
         ORDER BY c.name LIMIT ?`,
      )
      .bind(...ids, PER_BLOCK_LIMIT)
      .all<{ id: number; name: string }>();
    return {
      items: rows.results.map((row) => ({ id: row.id, name: row.name })),
      total: countRow?.total ?? 0,
    };
  }

  /** Opportunities for the node including its subtree (matches the daily map view). */
  private async orgScopeIds(orgId: number): Promise<number[]> {
    const rows = await this.db
      .prepare(
        `WITH RECURSIVE subtree(id) AS (
           SELECT id FROM organization_unit WHERE id = ?
           UNION ALL
           SELECT u.id FROM organization_unit u JOIN subtree s ON u.parent_id = s.id
         )
         SELECT id FROM subtree`,
      )
      .bind(orgId)
      .all<{ id: number }>();
    return rows.results.map((row) => row.id);
  }

  private async opportunitiesBlock(actor: AccountRow, orgId: number) {
    // 2026-08-26 安全审计 M-1：商机区块与其他区块一致按模块权限过滤。
    if (!(await this.canView(actor, 'opportunity')) && !(await this.canView(actor, 'research'))) {
      return { items: [], total: 0, forbidden: true as const };
    }
    const ids = await this.orgScopeIds(orgId);
    if (ids.length === 0) {
      return {
        items: [] as Array<{ id: number; title: string; trackingStatus: string | null; amountCents: number }>,
        total: 0,
      };
    }
    const placeholders = ids.map(() => '?').join(',');
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS total FROM opportunity o
         WHERE o.archived_at IS NULL AND o.status = 'open' AND o.organization_unit_id IN (${placeholders})`,
      )
      .bind(...ids)
      .first<{ total: number }>();
    const rows = await this.db
      .prepare(
        `SELECT o.id, o.title, o.current_blocker, o.amount_cents FROM opportunity o
         WHERE o.archived_at IS NULL AND o.status = 'open' AND o.organization_unit_id IN (${placeholders})
         ORDER BY o.updated_at DESC LIMIT ?`,
      )
      .bind(...ids, PER_BLOCK_LIMIT)
      .all<{ id: number; title: string; current_blocker: string | null; amount_cents: number }>();
    return {
      items: rows.results.map((row) => ({
        id: row.id,
        title: row.title,
        trackingStatus: row.current_blocker,
        amountCents: row.amount_cents ?? 0,
      })),
      total: countRow?.total ?? 0,
    };
  }

  private async contractsBlock(actor: AccountRow, orgId: number) {
    if (!(await this.canView(actor, 'contract'))) {
      return { items: [], total: 0, forbidden: true as const };
    }
    const ids = await this.orgScopeIds(orgId);
    if (ids.length === 0) {
      return { items: [], total: 0 };
    }
    const placeholders = ids.map(() => '?').join(',');
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(DISTINCT c.id) AS total FROM contract c
         JOIN contract_party p ON p.contract_id = c.id
         WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
           AND p.organization_unit_id IN (${placeholders})`,
      )
      .bind(...ids)
      .first<{ total: number }>();
    const rows = await this.db
      .prepare(
        `SELECT c.id, c.contract_no, c.title,
                MAX(c.amount_cents - ${EFFECTIVE_RECEIPT_SUM}) AS outstanding_cents
         FROM contract c
         JOIN contract_party p ON p.contract_id = c.id
         WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
           AND p.organization_unit_id IN (${placeholders})
         GROUP BY c.id, c.contract_no, c.title
         ORDER BY outstanding_cents DESC, c.id DESC LIMIT ?`,
      )
      .bind(...ids, PER_BLOCK_LIMIT)
      .all<{ id: number; contract_no: string; title: string | null; outstanding_cents: number }>();
    return {
      items: rows.results.map((row) => ({
        id: row.id,
        contractNo: row.contract_no,
        title: row.title,
        outstandingCents: Math.max(0, row.outstanding_cents ?? 0),
      })),
      total: countRow?.total ?? 0,
    };
  }

  private async assetsBlock(actor: AccountRow, orgId: number) {
    // 2026-08-26 安全审计 M-1：设备序列号/保修属资产模块数据，需 asset 权限。
    if (!(await this.canView(actor, 'asset'))) {
      return { items: [], total: 0, forbidden: true as const };
    }
    const ids = await this.orgScopeIds(orgId);
    if (ids.length === 0) {
      return {
        items: [] as Array<{
          id: number;
          brand: string;
          model: string;
          serialNo: string | null;
          warrantyUntil: string | null;
        }>,
        total: 0,
      };
    }
    const placeholders = ids.map(() => '?').join(',');
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS total FROM asset a
         WHERE a.archived_at IS NULL AND a.lifecycle_status != 'retired'
           AND (a.owner_organization_unit_id IN (${placeholders})
                OR a.installed_organization_unit_id IN (${placeholders}))`,
      )
      .bind(...ids, ...ids)
      .first<{ total: number }>();
    const rows = await this.db
      .prepare(
        `SELECT a.id, a.brand, a.model, a.serial_no, a.warranty_until FROM asset a
         WHERE a.archived_at IS NULL AND a.lifecycle_status != 'retired'
           AND (a.owner_organization_unit_id IN (${placeholders})
                OR a.installed_organization_unit_id IN (${placeholders}))
         ORDER BY a.warranty_until ASC, a.id DESC LIMIT ?`,
      )
      .bind(...ids, ...ids, PER_BLOCK_LIMIT)
      .all<{ id: number; brand: string; model: string; serial_no: string | null; warranty_until: string | null }>();
    return {
      items: rows.results.map((row) => ({
        id: row.id,
        brand: row.brand,
        model: row.model,
        serialNo: row.serial_no,
        warrantyUntil: row.warranty_until,
      })),
      total: countRow?.total ?? 0,
    };
  }

  private async serviceCasesBlock(actor: AccountRow, orgId: number) {
    // Service block follows asset visibility: no asset permission -> empty block.
    if (!(await this.canView(actor, 'asset'))) {
      return { items: [], total: 0, forbidden: true as const };
    }
    const ids = await this.orgScopeIds(orgId);
    if (ids.length === 0) {
      return { items: [] as Array<{ id: number; caseNo: string; subject: string; scheduledAt: string | null }>, total: 0 };
    }
    const placeholders = ids.map(() => '?').join(',');
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS total FROM service_case sc
         JOIN asset a ON a.id = sc.asset_id
         WHERE sc.archived_at IS NULL AND a.archived_at IS NULL
           AND sc.status NOT IN ('closed', 'cancelled')
           AND (a.owner_organization_unit_id IN (${placeholders})
                OR a.installed_organization_unit_id IN (${placeholders}))`,
      )
      .bind(...ids, ...ids)
      .first<{ total: number }>();
    const rows = await this.db
      .prepare(
        `SELECT sc.id, sc.case_no, sc.subject, sc.scheduled_at FROM service_case sc
         JOIN asset a ON a.id = sc.asset_id
         WHERE sc.archived_at IS NULL AND a.archived_at IS NULL
           AND sc.status NOT IN ('closed', 'cancelled')
           AND (a.owner_organization_unit_id IN (${placeholders})
                OR a.installed_organization_unit_id IN (${placeholders}))
         ORDER BY sc.scheduled_at DESC, sc.id DESC LIMIT ?`,
      )
      .bind(...ids, ...ids, PER_BLOCK_LIMIT)
      .all<{ id: number; case_no: string; subject: string; scheduled_at: string | null }>();
    return {
      items: rows.results.map((row) => ({
        id: row.id,
        caseNo: row.case_no,
        subject: row.subject,
        scheduledAt: row.scheduled_at,
      })),
      total: countRow?.total ?? 0,
    };
  }
}
