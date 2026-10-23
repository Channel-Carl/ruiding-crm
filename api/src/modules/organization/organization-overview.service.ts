import {
  beijingToday,
  DEFAULT_RFM_THRESHOLDS,
  type OrganizationOverview,
  type OrganizationOverviewRfm,
} from '@ruiding/shared';
import type { AccountRow } from '../../db/repositories/account.repository';
import { loadContractFieldAccess } from '../../middleware/session';
import { CONTRACT_RECEIVABLE_TARGET_SQL, EFFECTIVE_RECEIPT_SUM } from '../../lib/payment-sql';

const PER_BLOCK_LIMIT = 10;

/**
 * slice-06 6D: one call returning the five customer-map 360 blocks + RFM value analytics.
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
    const ids = await this.orgScopeIds(organizationUnitId);
    const [contacts, opportunities, contracts, assets, serviceCases, rfm] = await Promise.all([
      this.contactsBlock(ids),
      this.opportunitiesBlock(actor, ids),
      this.contractsBlock(actor, ids),
      this.assetsBlock(actor, ids),
      this.serviceCasesBlock(actor, ids),
      this.rfmBlock(actor, ids),
    ]);
    return { contacts, opportunities, contracts, assets, serviceCases, rfm };
  }

  private async contactsBlock(ids: number[]) {
    if (ids.length === 0) {
      return { items: [] as Array<{ id: number; name: string; title: string | null }>, total: 0 };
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
        `SELECT DISTINCT c.id, c.name, c.title FROM contact c
         JOIN contact_affiliation a ON a.contact_id = c.id
         WHERE c.archived_at IS NULL AND a.end_date IS NULL AND a.organization_unit_id IN (${placeholders})
         ORDER BY c.name LIMIT ?`,
      )
      .bind(...ids, PER_BLOCK_LIMIT)
      .all<{ id: number; name: string; title: string | null }>();
    return {
      items: rows.results.map((row) => ({ id: row.id, name: row.name, title: row.title })),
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

  private async opportunitiesBlock(actor: AccountRow, ids: number[]) {
    // 2026-08-26 安全审计 M-1：商机区块与其他区块一致按模块权限过滤。
    if (!(await this.canView(actor, 'opportunity')) && !(await this.canView(actor, 'research'))) {
      return { items: [], total: 0, forbidden: true as const };
    }
    if (ids.length === 0) {
      return {
        items: [] as Array<{
          id: number;
          title: string;
          trackingStatus: string | null;
          amountCents: number;
        }>,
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

  private async contractsBlock(actor: AccountRow, ids: number[]) {
    if (!(await this.canView(actor, 'contract'))) {
      return { items: [], total: 0, forbidden: true as const };
    }
    const access = await loadContractFieldAccess(this.db, {
      id: actor.id,
      isAdmin: actor.is_admin,
    });
    // 未收 = 合同金额 − 有效到款：需要合同金额权限与回款权限同时具备。
    const paymentStatusVisible = access.amount && access.paymentStatus;
    if (ids.length === 0) {
      return { items: [], total: 0 };
    }
    const placeholders = ids.map(() => '?').join(',');
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(DISTINCT c.id) AS total FROM contract c
         JOIN contract_party p ON p.contract_id = c.id
         WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
           AND p.organization_unit_id IN (${placeholders})
           AND (? = 1 OR p.role <> 'buyer')`,
      )
      .bind(...ids, access.buyer ? 1 : 0)
      .first<{ total: number }>();
    const rows = await this.db
      .prepare(
        `SELECT c.id, c.contract_no, c.title,
                MAX(${CONTRACT_RECEIVABLE_TARGET_SQL} - ${EFFECTIVE_RECEIPT_SUM}) AS outstanding_cents
         FROM contract c
         JOIN contract_party p ON p.contract_id = c.id
         WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
           AND p.organization_unit_id IN (${placeholders})
           AND (? = 1 OR p.role <> 'buyer')
         GROUP BY c.id, c.contract_no, c.title
         ORDER BY outstanding_cents DESC, c.id DESC LIMIT ?`,
      )
      .bind(...ids, access.buyer ? 1 : 0, PER_BLOCK_LIMIT)
      .all<{ id: number; contract_no: string; title: string | null; outstanding_cents: number }>();
    return {
      items: rows.results.map((row) => ({
        id: row.id,
        contractNo: row.contract_no,
        title: row.title,
        outstandingCents: paymentStatusVisible ? Math.max(0, row.outstanding_cents ?? 0) : 0,
      })),
      total: countRow?.total ?? 0,
      paymentStatusVisible,
    };
  }

  private async assetsBlock(actor: AccountRow, ids: number[]) {
    // 2026-08-26 安全审计 M-1：设备序列号/保修属资产模块数据，需 asset 权限。
    if (!(await this.canView(actor, 'asset'))) {
      return { items: [], total: 0, forbidden: true as const };
    }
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
      .all<{
        id: number;
        brand: string;
        model: string;
        serial_no: string | null;
        warranty_until: string | null;
      }>();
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

  private async serviceCasesBlock(actor: AccountRow, ids: number[]) {
    // Service block follows service visibility; asset permission is not required to list cases.
    if (!(await this.canView(actor, 'service'))) {
      return { items: [], total: 0, forbidden: true as const };
    }
    if (ids.length === 0) {
      return {
        items: [] as Array<{
          id: number;
          caseNo: string;
          subject: string;
          scheduledAt: string | null;
        }>,
        total: 0,
      };
    }
    const placeholders = ids.map(() => '?').join(',');
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(DISTINCT sc.id) AS total FROM service_case sc
         JOIN service_case_asset sca ON sca.service_case_id = sc.id
         JOIN asset a ON a.id = sca.asset_id
         WHERE sc.archived_at IS NULL AND a.archived_at IS NULL
           AND sc.status NOT IN ('closed', 'cancelled')
           AND (a.owner_organization_unit_id IN (${placeholders})
                OR a.installed_organization_unit_id IN (${placeholders}))`,
      )
      .bind(...ids, ...ids)
      .first<{ total: number }>();
    const rows = await this.db
      .prepare(
        `SELECT DISTINCT sc.id, sc.case_no, sc.subject, sc.scheduled_at FROM service_case sc
         JOIN service_case_asset sca ON sca.service_case_id = sc.id
         JOIN asset a ON a.id = sca.asset_id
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

  private async rfmBlock(actor: AccountRow, ids: number[]): Promise<OrganizationOverviewRfm> {
    if (!(await this.canView(actor, 'contract'))) {
      return {
        forbidden: true,
        hasContract: false,
        lastSignDate: null,
        recencyDays: null,
        recent1YearCount: 0,
        recent1YearAmountCents: null,
        totalCount: 0,
        totalAmountCents: null,
        segment: null,
        segmentLabel: null,
        strategyAdvice: null,
        expiringAssetsCount: 0,
        outstandingCents: null,
      };
    }
    const access = await loadContractFieldAccess(this.db, {
      id: actor.id,
      isAdmin: actor.is_admin,
    });
    if (ids.length === 0) {
      return {
        hasContract: false,
        lastSignDate: null,
        recencyDays: null,
        recent1YearCount: 0,
        recent1YearAmountCents: access.amount ? 0 : null,
        totalCount: 0,
        totalAmountCents: access.amount ? 0 : null,
        segment: null,
        segmentLabel: null,
        strategyAdvice: '潜在合作客户：尚无历史签约，建议了解科研方向并跟进商机。',
        expiringAssetsCount: 0,
        outstandingCents: access.amount && access.paymentStatus ? 0 : null,
      };
    }

    const placeholders = ids.map(() => '?').join(',');
    const today = beijingToday();

    const contractRows = await this.db
      .prepare(
        `SELECT DISTINCT c.id, c.sign_date, c.amount_cents
         FROM contract c
         JOIN contract_party p ON p.contract_id = c.id
         WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
           AND p.organization_unit_id IN (${placeholders})
           AND (? = 1 OR p.role <> 'buyer')
         ORDER BY c.sign_date DESC`,
      )
      .bind(...ids, access.buyer ? 1 : 0)
      .all<{ id: number; sign_date: string; amount_cents: number }>();

    let outstandingCents: number | null = null;
    if (access.amount && access.paymentStatus) {
      const outstandingRow = await this.db
        .prepare(
          `SELECT COALESCE(SUM(outstanding), 0) AS total_outstanding FROM (
             SELECT MAX(${CONTRACT_RECEIVABLE_TARGET_SQL} - ${EFFECTIVE_RECEIPT_SUM}) AS outstanding
             FROM contract c
             JOIN contract_party p ON p.contract_id = c.id
             WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
               AND p.organization_unit_id IN (${placeholders})
               AND (? = 1 OR p.role <> 'buyer')
             GROUP BY c.id
           ) WHERE outstanding > 0`,
        )
        .bind(...ids, access.buyer ? 1 : 0)
        .first<{ total_outstanding: number }>();
      outstandingCents = outstandingRow?.total_outstanding ?? 0;
    }

    let expiringAssetsCount = 0;
    if (await this.canView(actor, 'asset')) {
      const expiringRow = await this.db
        .prepare(
          `SELECT COUNT(*) AS total FROM asset a
           WHERE a.archived_at IS NULL AND a.lifecycle_status != 'retired'
             AND (a.owner_organization_unit_id IN (${placeholders})
                  OR a.installed_organization_unit_id IN (${placeholders}))
             AND a.warranty_until IS NOT NULL
             AND a.warranty_until >= ?
             AND a.warranty_until <= date(?, '+60 days')`,
        )
        .bind(...ids, ...ids, today, today)
        .first<{ total: number }>();
      expiringAssetsCount = expiringRow?.total ?? 0;
    }

    const contracts = contractRows.results;
    if (contracts.length === 0) {
      return {
        hasContract: false,
        lastSignDate: null,
        recencyDays: null,
        recent1YearCount: 0,
        recent1YearAmountCents: access.amount ? 0 : null,
        totalCount: 0,
        totalAmountCents: access.amount ? 0 : null,
        segment: null,
        segmentLabel: null,
        strategyAdvice: '潜在合作客户：尚无历史签约，建议了解科研方向并跟进商机。',
        expiringAssetsCount,
        outstandingCents,
      };
    }

    const lastContract = contracts[0];
    if (!lastContract) {
      return {
        hasContract: false,
        lastSignDate: null,
        recencyDays: null,
        recent1YearCount: 0,
        recent1YearAmountCents: access.amount ? 0 : null,
        totalCount: 0,
        totalAmountCents: access.amount ? 0 : null,
        segment: null,
        segmentLabel: null,
        strategyAdvice: '潜在合作客户：尚无历史签约，建议了解科研方向并跟进商机。',
        expiringAssetsCount,
        outstandingCents,
      };
    }
    const lastSignDate = lastContract.sign_date;
    const diffDays = (d1: string, d2: string) => {
      const t1 = new Date(`${d1}T00:00:00Z`).getTime();
      const t2 = new Date(`${d2}T00:00:00Z`).getTime();
      return Math.max(0, Math.round((t2 - t1) / 86400000));
    };
    const recencyDays = diffDays(lastSignDate, today);

    let recent1YearCount = 0;
    let recent1YearAmountCents = 0;
    let totalAmountCents = 0;

    for (const c of contracts) {
      totalAmountCents += c.amount_cents;
      if (diffDays(c.sign_date, today) <= 365) {
        recent1YearCount++;
        recent1YearAmountCents += c.amount_cents;
      }
    }

    let segment: string | null = null;
    let segmentLabel: string | null = null;
    let strategyAdvice: string | null = null;

    if (recent1YearCount === 0) {
      segment = 'no_period_orders';
      segmentLabel = '观察期无成交';
      strategyAdvice = '历史老客（近1年未成交）：建议结合存量设备免费巡检或维保到期进行温情回访。';
    } else {
      const rScore = recencyDays <= DEFAULT_RFM_THRESHOLDS.recentDays ? '1' : '0';
      const mScore = recent1YearAmountCents >= DEFAULT_RFM_THRESHOLDS.highAmountCents ? '1' : '0';
      const fScore = recent1YearCount >= DEFAULT_RFM_THRESHOLDS.frequentCount ? '1' : '0';
      segment = `${rScore}${mScore}${fScore}`;

      const RFM_META: Record<string, { label: string; advice: string }> = {
        '111': {
          label: '近期 · 高额 · 高频',
          advice: '核心标杆客户：高频高额且近期活跃，建议定期高层互访，优先配置研发与售后资源。',
        },
        '101': {
          label: '近期 · 高额 · 低频',
          advice: '高价值重点突破客：近期单笔金额大，建议主动挖掘配件、耗材升级及跨实验室推荐。',
        },
        '110': {
          label: '近期 · 低额 · 高频',
          advice: '高频高粘性客户：采购频次高但单笔偏小，建议推荐高阶机型组合或打包采购方案。',
        },
        '100': {
          label: '近期 · 低额 · 低频',
          advice: '近期新成/低频小客：新近建立合作，建议做好首次使用回访，培养使用习惯促成复购。',
        },
        '011': {
          label: '长期 · 高额 · 高频',
          advice: '重点唤醒客户：历史高频高额但较长时间未签约，建议结合设备巡检与新品推介主动上门。',
        },
        '001': {
          label: '长期 · 高额 · 低频',
          advice: '沉睡大客户：历史单笔金额高但近期无采购，建议了解课题周期并跟进新一期科研预算。',
        },
        '010': {
          label: '长期 · 低额 · 高频',
          advice: '长线补充客户：虽单笔偏低但有稳定复购习惯，可推送年度耗材保养包保持粘性。',
        },
        '000': {
          label: '长期 · 低额 · 低频',
          advice: '长期间隔低频客：距离上次小额签约已久，可作为普惠型技术交流会/活动覆盖对象。',
        },
      };

      const meta = RFM_META[segment] ?? {
        label: '标准活跃客户',
        advice: '保持日常跟进与联系人关系维护。',
      };
      segmentLabel = meta.label;
      strategyAdvice = meta.advice;
    }

    return {
      hasContract: true,
      lastSignDate,
      recencyDays,
      recent1YearCount,
      recent1YearAmountCents: access.amount ? recent1YearAmountCents : null,
      totalCount: contracts.length,
      totalAmountCents: access.amount ? totalAmountCents : null,
      segment,
      segmentLabel,
      strategyAdvice,
      expiringAssetsCount,
      outstandingCents,
    };
  }
}
