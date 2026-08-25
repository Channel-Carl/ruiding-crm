import type { DataQualityRuleCode } from '@ruiding/shared';
import type { OpportunityStage } from '@ruiding/shared';
import { DEFAULT_STALE_DAYS_BY_STAGE } from '@ruiding/shared';

export type QualityHitRow = {
  entity_id: number;
  name: string;
  owner_account_id: number | null;
  detected_value: string | null;
  updated_at: string;
};

function staleCaseExpression(config: Record<OpportunityStage, number>): string {
  const parts = Object.entries(config).map(
    ([stage, days]) => `WHEN o.stage = '${stage}' THEN ${Number(days)}`,
  );
  return `CASE ${parts.join(' ')} ELSE ${DEFAULT_STALE_DAYS_BY_STAGE.lead} END`;
}

const EFFECTIVE_RECEIPT_SUM = `(
  SELECT COALESCE(SUM(r.amount_cents), 0)
  FROM payment_receipt r
  WHERE r.payment_installment_id = i.id
    AND r.voided_at IS NULL AND r.reversal_of_receipt_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM payment_receipt rev
      WHERE rev.reversal_of_receipt_id = r.id AND rev.voided_at IS NULL
    )
)`;

export class DataQualityRepository {
  constructor(private readonly db: D1Database) {}

  private async count(sql: string, ...params: unknown[]): Promise<number> {
    const row = await this.db.prepare(sql).bind(...params).first<{ count: number }>();
    return row?.count ?? 0;
  }

  private async list(sql: string, limit: number, ...params: unknown[]): Promise<QualityHitRow[]> {
    const result = await this.db.prepare(`${sql} LIMIT ?`).bind(...params, limit).all<QualityHitRow>();
    return result.results;
  }

  countRule(rule: DataQualityRuleCode, ctx: RuleQueryContext): Promise<number> {
    return this.countRules([rule], ctx).then((map) => map[rule] ?? 0);
  }

  async countRules(
    rules: DataQualityRuleCode[],
    ctx: RuleQueryContext,
  ): Promise<Record<DataQualityRuleCode, number>> {
    const entries = await Promise.all(
      rules.map(async (rule) => [rule, await this.countForRule(rule, ctx)] as const),
    );
    return Object.fromEntries(entries) as Record<DataQualityRuleCode, number>;
  }

  listRule(rule: DataQualityRuleCode, ctx: RuleQueryContext, limit: number): Promise<QualityHitRow[]> {
    return this.listForRule(rule, ctx, limit);
  }

  private async countForRule(rule: DataQualityRuleCode, ctx: RuleQueryContext): Promise<number> {
    switch (rule) {
      case 'duplicate_organization':
        return this.count(
          `SELECT COUNT(*) AS count FROM organization_unit u
           JOIN (
             SELECT parent_id, normalized_name FROM organization_unit
             WHERE archived_at IS NULL GROUP BY parent_id, normalized_name HAVING COUNT(*) > 1
           ) d ON u.normalized_name = d.normalized_name
             AND (u.parent_id = d.parent_id OR (u.parent_id IS NULL AND d.parent_id IS NULL))
           WHERE u.archived_at IS NULL`,
        );
      case 'org_missing_region':
        return this.count(
          `SELECT COUNT(*) AS count FROM organization_unit
           WHERE archived_at IS NULL AND is_internal = 0
             AND (IFNULL(province, '') = '' OR IFNULL(city, '') = '')`,
        );
      case 'key_org_without_owner':
        return this.count(
          `SELECT COUNT(*) AS count FROM organization_unit
           WHERE archived_at IS NULL AND is_internal = 0 AND importance = 'key' AND owner_account_id IS NULL`,
        );
      case 'key_org_without_contact':
        return this.count(
          `SELECT COUNT(*) AS count FROM organization_unit u
           WHERE u.archived_at IS NULL AND u.is_internal = 0 AND u.importance = 'key'
             AND NOT EXISTS (
               SELECT 1 FROM contact_affiliation a
               JOIN contact c ON c.id = a.contact_id
               WHERE a.organization_unit_id = u.id AND c.archived_at IS NULL AND a.end_date IS NULL
             )`,
        );
      case 'org_archived_parent':
        return this.count(
          `SELECT COUNT(*) AS count FROM organization_unit c
           JOIN organization_unit p ON c.parent_id = p.id
           WHERE c.archived_at IS NULL AND p.archived_at IS NOT NULL`,
        );
      case 'duplicate_contact_channel':
        return this.count(
          `SELECT COUNT(*) AS count FROM contact c WHERE c.archived_at IS NULL AND (
             (c.phone_normalized IS NOT NULL AND c.phone_normalized IN (
               SELECT phone_normalized FROM contact WHERE archived_at IS NULL AND phone_normalized IS NOT NULL
               GROUP BY phone_normalized HAVING COUNT(*) > 1))
             OR (c.email_normalized IS NOT NULL AND c.email_normalized IN (
               SELECT email_normalized FROM contact WHERE archived_at IS NULL AND email_normalized IS NOT NULL
               GROUP BY email_normalized HAVING COUNT(*) > 1))
             OR (c.wechat IS NOT NULL AND c.wechat IN (
               SELECT wechat FROM contact WHERE archived_at IS NULL AND wechat IS NOT NULL
               GROUP BY wechat HAVING COUNT(*) > 1))
           )`,
        );
      case 'contact_without_primary':
        return this.count(
          `SELECT COUNT(*) AS count FROM contact c
           WHERE c.archived_at IS NULL AND NOT EXISTS (
             SELECT 1 FROM contact_affiliation a
             WHERE a.contact_id = c.id AND a.is_primary = 1 AND a.end_date IS NULL
           )`,
        );
      case 'contact_without_channel':
        return this.count(
          `SELECT COUNT(*) AS count FROM contact
           WHERE archived_at IS NULL
             AND IFNULL(phone, '') = '' AND IFNULL(email, '') = '' AND IFNULL(wechat, '') = ''`,
        );
      case 'contact_stale':
        return this.count(
          `SELECT COUNT(*) AS count FROM contact
           WHERE archived_at IS NULL
             AND (last_contact_at IS NULL OR last_contact_at < datetime(?, '-180 days'))
             AND created_at < datetime(?, '-90 days')`,
          ctx.nowIso,
          ctx.nowIso,
        );
      case 'project_active_no_leader':
        return this.count(
          `SELECT COUNT(*) AS count FROM research_project
           WHERE archived_at IS NULL AND status IN ('planning','applying','approved','active')
             AND leader_contact_id IS NULL`,
        );
      case 'project_active_no_topic':
        return this.count(
          `SELECT COUNT(*) AS count FROM research_project p
           WHERE p.archived_at IS NULL AND p.status IN ('planning','applying','approved','active')
             AND NOT EXISTS (SELECT 1 FROM research_project_topic t WHERE t.research_project_id = p.id)`,
        );
      case 'need_no_contact':
        return this.count(
          `SELECT COUNT(*) AS count FROM procurement_need
           WHERE archived_at IS NULL AND status IN ('identified','validating','active')
             AND primary_contact_id IS NULL`,
        );
      case 'need_budget_unknown_stale':
        return this.count(
          `SELECT COUNT(*) AS count FROM procurement_need
           WHERE archived_at IS NULL AND status IN ('identified','validating','active')
             AND budget_status = 'unknown' AND created_at < datetime(?, '-90 days')`,
          ctx.nowIso,
        );
      case 'need_expected_purchase_past':
        return this.count(
          `SELECT COUNT(*) AS count FROM procurement_need
           WHERE archived_at IS NULL AND status IN ('identified','validating','active')
             AND expected_purchase_date IS NOT NULL AND expected_purchase_date < ?`,
          ctx.today,
        );
      case 'need_fulfilled_incomplete':
        return this.count(
          `SELECT COUNT(*) AS count FROM procurement_need
           WHERE archived_at IS NULL AND status = 'fulfilled'
             AND (fulfillment_result IS NULL OR fulfilled_date IS NULL)`,
        );
      case 'opp_without_need':
        return this.count(
          `SELECT COUNT(*) AS count FROM opportunity
           WHERE archived_at IS NULL AND status = 'open' AND stage != 'lead' AND procurement_need_id IS NULL`,
        );
      case 'opp_no_product':
        return this.count(
          `SELECT COUNT(*) AS count FROM opportunity o
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND NOT EXISTS (SELECT 1 FROM opportunity_product p WHERE p.opportunity_id = o.id)`,
        );
      case 'opp_no_stakeholder':
        return this.count(
          `SELECT COUNT(*) AS count FROM opportunity o
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND NOT EXISTS (SELECT 1 FROM opportunity_stakeholder s WHERE s.opportunity_id = o.id)`,
        );
      case 'opp_no_decision_maker':
        return this.count(
          `SELECT COUNT(*) AS count FROM opportunity o
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND NOT EXISTS (
               SELECT 1 FROM opportunity_stakeholder s
               WHERE s.opportunity_id = o.id AND s.role = 'decision_maker'
             )`,
        );
      case 'opp_no_next_action':
        return this.count(
          `SELECT COUNT(*) AS count FROM opportunity
           WHERE archived_at IS NULL AND status = 'open'
             AND (next_action_summary IS NULL OR TRIM(next_action_summary) = '')`,
        );
      case 'opp_stale': {
        const anchor = 'IFNULL(o.last_meaningful_activity_at, o.created_at)';
        const days = `(CAST((julianday(?) - julianday(${anchor})) AS INTEGER))`;
        return this.count(
          `SELECT COUNT(*) AS count FROM opportunity o
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND (o.current_blocker IS NULL OR o.current_blocker = '')
             AND ${days} > ${staleCaseExpression(ctx.staleDaysByStage)}`,
          ctx.nowIso,
        );
      }
      case 'opp_expected_close_past':
        return this.count(
          `SELECT COUNT(*) AS count FROM opportunity
           WHERE archived_at IS NULL AND status = 'open'
             AND expected_close_date IS NOT NULL AND expected_close_date < ?`,
          ctx.today,
        );
      case 'opp_amount_without_override':
        return this.count(
          `SELECT COUNT(*) AS count FROM opportunity o
           LEFT JOIN (
             SELECT opportunity_id, SUM(quantity * estimated_unit_price_cents) AS sum_cents
             FROM opportunity_product GROUP BY opportunity_id
           ) ps ON ps.opportunity_id = o.id
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND COALESCE(ps.sum_cents, 0) != o.amount_cents
             AND o.amount_override_reason IS NULL`,
        );
      case 'contract_amount_mismatch':
        return this.count(
          `SELECT COUNT(*) AS count FROM contract c
           JOIN (SELECT contract_id, SUM(amount_cents) AS items_sum FROM contract_item GROUP BY contract_id) i
             ON i.contract_id = c.id
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND c.amount_cents != i.items_sum`,
        );
      case 'contract_missing_required_party':
        return this.count(
          `SELECT COUNT(*) AS count FROM contract c
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND (
               NOT EXISTS (SELECT 1 FROM contract_party p WHERE p.contract_id = c.id AND p.role = 'seller')
               OR NOT EXISTS (SELECT 1 FROM contract_party p WHERE p.contract_id = c.id AND p.role = 'buyer')
               OR NOT EXISTS (SELECT 1 FROM contract_party p WHERE p.contract_id = c.id AND p.role = 'end_user')
             )`,
        );
      case 'contract_item_amount_mismatch':
        return this.count(
          `SELECT COUNT(*) AS count FROM contract_item ci
           JOIN contract c ON c.id = ci.contract_id
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND ci.amount_cents != ci.quantity * ci.unit_price_cents`,
        );
      case 'payment_plan_mismatch':
        return this.count(
          `SELECT COUNT(*) AS count FROM contract c
           LEFT JOIN (
             SELECT contract_id, SUM(amount_cents) AS plan_sum FROM payment_installment
             WHERE cancelled_at IS NULL GROUP BY contract_id
           ) p ON p.contract_id = c.id
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND COALESCE(p.plan_sum, 0) != c.amount_cents`,
        );
      case 'payment_over_collection':
        return this.count(
          `SELECT COUNT(*) AS count FROM payment_installment i
           JOIN contract c ON c.id = i.contract_id
           WHERE i.cancelled_at IS NULL AND c.archived_at IS NULL
             AND ${EFFECTIVE_RECEIPT_SUM} > i.amount_cents`,
        );
      case 'payment_overdue':
        return this.count(
          `SELECT COUNT(*) AS count FROM payment_installment i
           WHERE i.cancelled_at IS NULL AND i.due_date < ?
             AND ${EFFECTIVE_RECEIPT_SUM} < i.amount_cents`,
          ctx.today,
        );
      case 'asset_duplicate_serial':
        return this.count(
          `SELECT COUNT(*) AS count FROM asset a
           WHERE a.archived_at IS NULL AND a.serial_no_normalized IS NOT NULL
             AND a.serial_no_normalized IN (
               SELECT serial_no_normalized FROM asset
               WHERE archived_at IS NULL AND serial_no_normalized IS NOT NULL
               GROUP BY serial_no_normalized HAVING COUNT(*) > 1
             )`,
        );
      case 'asset_contract_qty_incomplete':
        return this.count(
          `SELECT COUNT(*) AS count FROM contract c
           JOIN contract_item ci ON ci.contract_id = c.id
           LEFT JOIN (
             SELECT contract_item_id, COALESCE(SUM(quantity), 0) AS generated
             FROM asset WHERE archived_at IS NULL AND contract_item_id IS NOT NULL
             GROUP BY contract_item_id
           ) g ON g.contract_item_id = ci.id
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND COALESCE(g.generated, 0) < ci.quantity`,
        );
      case 'asset_missing_serial':
        return this.count(
          `SELECT COUNT(*) AS count FROM asset
           WHERE archived_at IS NULL AND source_type = 'our_contract'
             AND (serial_no IS NULL OR TRIM(serial_no) = '')`,
        );
      case 'asset_date_sequence_invalid':
        return this.count(
          `SELECT COUNT(*) AS count FROM asset
           WHERE archived_at IS NULL AND (
             (purchase_date IS NOT NULL AND delivery_date IS NOT NULL AND purchase_date > delivery_date)
             OR (delivery_date IS NOT NULL AND install_date IS NOT NULL AND delivery_date > install_date)
             OR (install_date IS NOT NULL AND acceptance_date IS NOT NULL AND install_date > acceptance_date)
           )`,
        );
      case 'asset_age_over_5y':
        return this.count(
          `SELECT COUNT(*) AS count FROM asset
           WHERE archived_at IS NULL AND lifecycle_status != 'retired'
             AND COALESCE(purchase_date, delivery_date) IS NOT NULL
             AND COALESCE(purchase_date, delivery_date) <= date(?, '-5 years')`,
          ctx.today,
        );
      case 'asset_maintenance_overdue':
        return this.count(
          `SELECT COUNT(*) AS count FROM asset
           WHERE archived_at IS NULL AND lifecycle_status != 'retired'
             AND next_service_due_date IS NOT NULL AND next_service_due_date < ?`,
          ctx.today,
        );
      case 'asset_warranty_expiring':
        return this.count(
          `SELECT COUNT(*) AS count FROM asset
           WHERE archived_at IS NULL AND lifecycle_status != 'retired'
             AND warranty_until IS NOT NULL
             AND warranty_until >= ? AND warranty_until <= date(?, '+30 days')`,
          ctx.today,
          ctx.today,
        );
      case 'service_high_priority_stale':
        return this.count(
          `SELECT COUNT(*) AS count FROM service_case
           WHERE archived_at IS NULL AND status NOT IN ('closed','cancelled')
             AND priority IN ('high','urgent')
             AND reported_at < datetime(?, '-7 days')`,
          ctx.nowIso,
        );
      case 'service_scheduled_past':
        return this.count(
          `SELECT COUNT(*) AS count FROM service_case
           WHERE archived_at IS NULL AND status = 'scheduled'
             AND scheduled_at IS NOT NULL AND scheduled_at < ?`,
          ctx.nowIso,
        );
      case 'service_resolved_not_closed':
        return this.count(
          `SELECT COUNT(*) AS count FROM service_case
           WHERE archived_at IS NULL AND status = 'resolved'
             AND resolved_at IS NOT NULL AND resolved_at < datetime(?, '-14 days')`,
          ctx.nowIso,
        );
      case 'service_fee_incomplete':
        return this.count(
          `SELECT COUNT(*) AS count FROM service_case
           WHERE archived_at IS NULL AND status NOT IN ('cancelled')
             AND charge_type IN ('paid','undecided')
             AND (estimated_fee_cents IS NULL AND actual_fee_cents IS NULL)`,
        );
      case 'service_closed_pending_task':
        return this.count(
          `SELECT COUNT(*) AS count FROM service_case sc
           WHERE sc.archived_at IS NULL AND sc.status = 'closed'
             AND EXISTS (
               SELECT 1 FROM task t
               WHERE t.service_case_id = sc.id AND t.archived_at IS NULL
                 AND t.status NOT IN ('done','cancelled')
             )`,
        );
      default:
        return 0;
    }
  }

  private listForRule(rule: DataQualityRuleCode, ctx: RuleQueryContext, limit: number): Promise<QualityHitRow[]> {
    switch (rule) {
      case 'duplicate_organization':
        return this.list(
          `SELECT u.id AS entity_id, u.name, u.owner_account_id, u.normalized_name AS detected_value, u.updated_at
           FROM organization_unit u
           JOIN (
             SELECT parent_id, normalized_name FROM organization_unit
             WHERE archived_at IS NULL GROUP BY parent_id, normalized_name HAVING COUNT(*) > 1
           ) d ON u.normalized_name = d.normalized_name
             AND (u.parent_id = d.parent_id OR (u.parent_id IS NULL AND d.parent_id IS NULL))
           WHERE u.archived_at IS NULL
           ORDER BY u.normalized_name, u.id`,
          limit,
        );
      case 'org_missing_region':
        return this.list(
          `SELECT id AS entity_id, name, owner_account_id,
                  TRIM(COALESCE(province,'') || ' ' || COALESCE(city,'')) AS detected_value, updated_at
           FROM organization_unit
           WHERE archived_at IS NULL AND is_internal = 0
             AND (IFNULL(province, '') = '' OR IFNULL(city, '') = '')
           ORDER BY id`,
          limit,
        );
      case 'key_org_without_owner':
        return this.list(
          `SELECT id AS entity_id, name, owner_account_id, NULL AS detected_value, updated_at
           FROM organization_unit
           WHERE archived_at IS NULL AND is_internal = 0 AND importance = 'key' AND owner_account_id IS NULL
           ORDER BY id`,
          limit,
        );
      case 'key_org_without_contact':
        return this.list(
          `SELECT u.id AS entity_id, u.name, u.owner_account_id, NULL AS detected_value, u.updated_at
           FROM organization_unit u
           WHERE u.archived_at IS NULL AND u.is_internal = 0 AND u.importance = 'key'
             AND NOT EXISTS (
               SELECT 1 FROM contact_affiliation a
               JOIN contact c ON c.id = a.contact_id
               WHERE a.organization_unit_id = u.id AND c.archived_at IS NULL AND a.end_date IS NULL
             )
           ORDER BY u.id`,
          limit,
        );
      case 'org_archived_parent':
        return this.list(
          `SELECT c.id AS entity_id, c.name, c.owner_account_id, p.name AS detected_value, c.updated_at
           FROM organization_unit c
           JOIN organization_unit p ON c.parent_id = p.id
           WHERE c.archived_at IS NULL AND p.archived_at IS NOT NULL
           ORDER BY c.id`,
          limit,
        );
      case 'duplicate_contact_channel':
        return this.list(
          `SELECT c.id AS entity_id, c.name, c.owner_account_id,
                  COALESCE(c.phone_normalized, c.email_normalized, c.wechat) AS detected_value, c.updated_at
           FROM contact c WHERE c.archived_at IS NULL AND (
             (c.phone_normalized IS NOT NULL AND c.phone_normalized IN (
               SELECT phone_normalized FROM contact WHERE archived_at IS NULL AND phone_normalized IS NOT NULL
               GROUP BY phone_normalized HAVING COUNT(*) > 1))
             OR (c.email_normalized IS NOT NULL AND c.email_normalized IN (
               SELECT email_normalized FROM contact WHERE archived_at IS NULL AND email_normalized IS NOT NULL
               GROUP BY email_normalized HAVING COUNT(*) > 1))
             OR (c.wechat IS NOT NULL AND c.wechat IN (
               SELECT wechat FROM contact WHERE archived_at IS NULL AND wechat IS NOT NULL
               GROUP BY wechat HAVING COUNT(*) > 1))
           )
           ORDER BY c.id`,
          limit,
        );
      case 'contact_without_primary':
        return this.list(
          `SELECT c.id AS entity_id, c.name, c.owner_account_id, NULL AS detected_value, c.updated_at
           FROM contact c
           WHERE c.archived_at IS NULL AND NOT EXISTS (
             SELECT 1 FROM contact_affiliation a
             WHERE a.contact_id = c.id AND a.is_primary = 1 AND a.end_date IS NULL
           )
           ORDER BY c.id`,
          limit,
        );
      case 'contact_without_channel':
        return this.list(
          `SELECT id AS entity_id, name, owner_account_id, NULL AS detected_value, updated_at
           FROM contact
           WHERE archived_at IS NULL
             AND IFNULL(phone, '') = '' AND IFNULL(email, '') = '' AND IFNULL(wechat, '') = ''
           ORDER BY id`,
          limit,
        );
      case 'contact_stale':
        return this.list(
          `SELECT id AS entity_id, name, owner_account_id, last_contact_at AS detected_value, updated_at
           FROM contact
           WHERE archived_at IS NULL
             AND (last_contact_at IS NULL OR last_contact_at < datetime(?, '-180 days'))
             AND created_at < datetime(?, '-90 days')
           ORDER BY last_contact_at, id`,
          limit,
          ctx.nowIso,
          ctx.nowIso,
        );
      case 'project_active_no_leader':
        return this.list(
          `SELECT id AS entity_id, name, owner_account_id, status AS detected_value, updated_at
           FROM research_project
           WHERE archived_at IS NULL AND status IN ('planning','applying','approved','active')
             AND leader_contact_id IS NULL
           ORDER BY id`,
          limit,
        );
      case 'project_active_no_topic':
        return this.list(
          `SELECT p.id AS entity_id, p.name, p.owner_account_id, p.status AS detected_value, p.updated_at
           FROM research_project p
           WHERE p.archived_at IS NULL AND p.status IN ('planning','applying','approved','active')
             AND NOT EXISTS (SELECT 1 FROM research_project_topic t WHERE t.research_project_id = p.id)
           ORDER BY p.id`,
          limit,
        );
      case 'need_no_contact':
        return this.list(
          `SELECT id AS entity_id, title AS name, owner_account_id, status AS detected_value, updated_at
           FROM procurement_need
           WHERE archived_at IS NULL AND status IN ('identified','validating','active')
             AND primary_contact_id IS NULL
           ORDER BY id`,
          limit,
        );
      case 'need_budget_unknown_stale':
        return this.list(
          `SELECT id AS entity_id, title AS name, owner_account_id, budget_status AS detected_value, updated_at
           FROM procurement_need
           WHERE archived_at IS NULL AND status IN ('identified','validating','active')
             AND budget_status = 'unknown' AND created_at < datetime(?, '-90 days')
           ORDER BY id`,
          limit,
          ctx.nowIso,
        );
      case 'need_expected_purchase_past':
        return this.list(
          `SELECT id AS entity_id, title AS name, owner_account_id, expected_purchase_date AS detected_value, updated_at
           FROM procurement_need
           WHERE archived_at IS NULL AND status IN ('identified','validating','active')
             AND expected_purchase_date IS NOT NULL AND expected_purchase_date < ?
           ORDER BY expected_purchase_date, id`,
          limit,
          ctx.today,
        );
      case 'need_fulfilled_incomplete':
        return this.list(
          `SELECT id AS entity_id, title AS name, owner_account_id,
                  COALESCE(fulfillment_result, '') || ' ' || COALESCE(fulfilled_date, '') AS detected_value,
                  updated_at
           FROM procurement_need
           WHERE archived_at IS NULL AND status = 'fulfilled'
             AND (fulfillment_result IS NULL OR fulfilled_date IS NULL)
           ORDER BY id`,
          limit,
        );
      case 'opp_without_need':
        return this.list(
          `SELECT id AS entity_id, title AS name, owner_account_id, stage AS detected_value, updated_at
           FROM opportunity
           WHERE archived_at IS NULL AND status = 'open' AND stage != 'lead' AND procurement_need_id IS NULL
           ORDER BY id`,
          limit,
        );
      case 'opp_no_product':
        return this.list(
          `SELECT o.id AS entity_id, o.title AS name, o.owner_account_id, o.stage AS detected_value, o.updated_at
           FROM opportunity o
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND NOT EXISTS (SELECT 1 FROM opportunity_product p WHERE p.opportunity_id = o.id)
           ORDER BY o.id`,
          limit,
        );
      case 'opp_no_stakeholder':
        return this.list(
          `SELECT o.id AS entity_id, o.title AS name, o.owner_account_id, o.stage AS detected_value, o.updated_at
           FROM opportunity o
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND NOT EXISTS (SELECT 1 FROM opportunity_stakeholder s WHERE s.opportunity_id = o.id)
           ORDER BY o.id`,
          limit,
        );
      case 'opp_no_decision_maker':
        return this.list(
          `SELECT o.id AS entity_id, o.title AS name, o.owner_account_id, o.stage AS detected_value, o.updated_at
           FROM opportunity o
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND NOT EXISTS (
               SELECT 1 FROM opportunity_stakeholder s
               WHERE s.opportunity_id = o.id AND s.role = 'decision_maker'
             )
           ORDER BY o.id`,
          limit,
        );
      case 'opp_no_next_action':
        return this.list(
          `SELECT id AS entity_id, title AS name, owner_account_id, stage AS detected_value, updated_at
           FROM opportunity
           WHERE archived_at IS NULL AND status = 'open'
             AND (next_action_summary IS NULL OR TRIM(next_action_summary) = '')
           ORDER BY id`,
          limit,
        );
      case 'opp_stale': {
        const anchor = 'IFNULL(o.last_meaningful_activity_at, o.created_at)';
        const days = `(CAST((julianday(?) - julianday(${anchor})) AS INTEGER))`;
        return this.list(
          `SELECT o.id AS entity_id, o.title AS name, o.owner_account_id, o.stage AS detected_value, o.updated_at
           FROM opportunity o
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND (o.current_blocker IS NULL OR o.current_blocker = '')
             AND ${days} > ${staleCaseExpression(ctx.staleDaysByStage)}
           ORDER BY o.id`,
          limit,
          ctx.nowIso,
        );
      }
      case 'opp_expected_close_past':
        return this.list(
          `SELECT id AS entity_id, title AS name, owner_account_id, expected_close_date AS detected_value, updated_at
           FROM opportunity
           WHERE archived_at IS NULL AND status = 'open'
             AND expected_close_date IS NOT NULL AND expected_close_date < ?
           ORDER BY expected_close_date, id`,
          limit,
          ctx.today,
        );
      case 'opp_amount_without_override':
        return this.list(
          `SELECT o.id AS entity_id, o.title AS name, o.owner_account_id,
                  CAST(o.amount_cents AS TEXT) || ' vs ' || CAST(COALESCE(ps.sum_cents, 0) AS TEXT) AS detected_value,
                  o.updated_at
           FROM opportunity o
           LEFT JOIN (
             SELECT opportunity_id, SUM(quantity * estimated_unit_price_cents) AS sum_cents
             FROM opportunity_product GROUP BY opportunity_id
           ) ps ON ps.opportunity_id = o.id
           WHERE o.archived_at IS NULL AND o.status = 'open'
             AND COALESCE(ps.sum_cents, 0) != o.amount_cents
             AND o.amount_override_reason IS NULL
           ORDER BY o.id`,
          limit,
        );
      case 'contract_amount_mismatch':
        return this.list(
          `SELECT c.id AS entity_id, c.title AS name, c.owner_account_id,
                  CAST(c.amount_cents AS TEXT) || ' vs ' || CAST(i.items_sum AS TEXT) AS detected_value,
                  c.updated_at
           FROM contract c
           JOIN (SELECT contract_id, SUM(amount_cents) AS items_sum FROM contract_item GROUP BY contract_id) i
             ON i.contract_id = c.id
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND c.amount_cents != i.items_sum
           ORDER BY c.id`,
          limit,
        );
      case 'contract_missing_required_party':
        return this.list(
          `SELECT c.id AS entity_id, c.title AS name, c.owner_account_id, c.status AS detected_value, c.updated_at
           FROM contract c
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND (
               NOT EXISTS (SELECT 1 FROM contract_party p WHERE p.contract_id = c.id AND p.role = 'seller')
               OR NOT EXISTS (SELECT 1 FROM contract_party p WHERE p.contract_id = c.id AND p.role = 'buyer')
               OR NOT EXISTS (SELECT 1 FROM contract_party p WHERE p.contract_id = c.id AND p.role = 'end_user')
             )
           ORDER BY c.id`,
          limit,
        );
      case 'contract_item_amount_mismatch':
        return this.list(
          `SELECT c.id AS entity_id, c.title AS name, c.owner_account_id,
                  'item ' || ci.seq_no AS detected_value, c.updated_at
           FROM contract_item ci
           JOIN contract c ON c.id = ci.contract_id
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND ci.amount_cents != ci.quantity * ci.unit_price_cents
           ORDER BY c.id, ci.seq_no`,
          limit,
        );
      case 'payment_plan_mismatch':
        return this.list(
          `SELECT c.id AS entity_id, c.title AS name, c.owner_account_id,
                  CAST(c.amount_cents AS TEXT) || ' vs ' || CAST(COALESCE(p.plan_sum, 0) AS TEXT) AS detected_value,
                  c.updated_at
           FROM contract c
           LEFT JOIN (
             SELECT contract_id, SUM(amount_cents) AS plan_sum FROM payment_installment
             WHERE cancelled_at IS NULL GROUP BY contract_id
           ) p ON p.contract_id = c.id
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND COALESCE(p.plan_sum, 0) != c.amount_cents
           ORDER BY c.id`,
          limit,
        );
      case 'payment_over_collection':
        return this.list(
          `SELECT i.id AS entity_id, c.title || ' 第' || i.seq_no || '期' AS name, c.owner_account_id,
                  CAST(${EFFECTIVE_RECEIPT_SUM} AS TEXT) || ' / ' || CAST(i.amount_cents AS TEXT) AS detected_value,
                  i.updated_at
           FROM payment_installment i
           JOIN contract c ON c.id = i.contract_id
           WHERE i.cancelled_at IS NULL AND c.archived_at IS NULL
             AND ${EFFECTIVE_RECEIPT_SUM} > i.amount_cents
           ORDER BY i.id`,
          limit,
        );
      case 'payment_overdue':
        return this.list(
          `SELECT i.id AS entity_id, c.title || ' 第' || i.seq_no || '期' AS name, c.owner_account_id,
                  i.due_date AS detected_value, i.updated_at
           FROM payment_installment i
           JOIN contract c ON c.id = i.contract_id
           WHERE i.cancelled_at IS NULL AND i.due_date < ?
             AND ${EFFECTIVE_RECEIPT_SUM} < i.amount_cents
           ORDER BY i.due_date, i.id`,
          limit,
          ctx.today,
        );
      case 'asset_duplicate_serial':
        return this.list(
          `SELECT a.id AS entity_id, a.brand || ' ' || a.model AS name, a.service_owner_account_id AS owner_account_id,
                  a.serial_no AS detected_value, a.updated_at
           FROM asset a
           WHERE a.archived_at IS NULL AND a.serial_no_normalized IS NOT NULL
             AND a.serial_no_normalized IN (
               SELECT serial_no_normalized FROM asset
               WHERE archived_at IS NULL AND serial_no_normalized IS NOT NULL
               GROUP BY serial_no_normalized HAVING COUNT(*) > 1
             )
           ORDER BY a.serial_no_normalized, a.id`,
          limit,
        );
      case 'asset_contract_qty_incomplete':
        return this.list(
          `SELECT c.id AS entity_id, c.title AS name, c.owner_account_id,
                  '行' || ci.seq_no || ': ' || CAST(COALESCE(g.generated, 0) AS TEXT) || '/' || CAST(ci.quantity AS TEXT) AS detected_value,
                  c.updated_at
           FROM contract c
           JOIN contract_item ci ON ci.contract_id = c.id
           LEFT JOIN (
             SELECT contract_item_id, COALESCE(SUM(quantity), 0) AS generated
             FROM asset WHERE archived_at IS NULL AND contract_item_id IS NOT NULL
             GROUP BY contract_item_id
           ) g ON g.contract_item_id = ci.id
           WHERE c.archived_at IS NULL AND c.status IN ('signed','performing','completed')
             AND COALESCE(g.generated, 0) < ci.quantity
           ORDER BY c.id, ci.seq_no`,
          limit,
        );
      case 'asset_missing_serial':
        return this.list(
          `SELECT id AS entity_id, brand || ' ' || model AS name, service_owner_account_id AS owner_account_id,
                  source_type AS detected_value, updated_at
           FROM asset
           WHERE archived_at IS NULL AND source_type = 'our_contract'
             AND (serial_no IS NULL OR TRIM(serial_no) = '')
           ORDER BY id`,
          limit,
        );
      case 'asset_date_sequence_invalid':
        return this.list(
          `SELECT id AS entity_id, brand || ' ' || model AS name, service_owner_account_id AS owner_account_id,
                  COALESCE(purchase_date,'') || '>' || COALESCE(delivery_date,'') AS detected_value, updated_at
           FROM asset
           WHERE archived_at IS NULL AND (
             (purchase_date IS NOT NULL AND delivery_date IS NOT NULL AND purchase_date > delivery_date)
             OR (delivery_date IS NOT NULL AND install_date IS NOT NULL AND delivery_date > install_date)
             OR (install_date IS NOT NULL AND acceptance_date IS NOT NULL AND install_date > acceptance_date)
           )
           ORDER BY id`,
          limit,
        );
      case 'asset_age_over_5y':
        return this.list(
          `SELECT id AS entity_id, brand || ' ' || model AS name, service_owner_account_id AS owner_account_id,
                  COALESCE(purchase_date, delivery_date) AS detected_value, updated_at
           FROM asset
           WHERE archived_at IS NULL AND lifecycle_status != 'retired'
             AND COALESCE(purchase_date, delivery_date) IS NOT NULL
             AND COALESCE(purchase_date, delivery_date) <= date(?, '-5 years')
           ORDER BY id`,
          limit,
          ctx.today,
        );
      case 'asset_maintenance_overdue':
        return this.list(
          `SELECT id AS entity_id, brand || ' ' || model AS name, service_owner_account_id AS owner_account_id,
                  next_service_due_date AS detected_value, updated_at
           FROM asset
           WHERE archived_at IS NULL AND lifecycle_status != 'retired'
             AND next_service_due_date IS NOT NULL AND next_service_due_date < ?
           ORDER BY next_service_due_date, id`,
          limit,
          ctx.today,
        );
      case 'asset_warranty_expiring':
        return this.list(
          `SELECT id AS entity_id, brand || ' ' || model AS name, service_owner_account_id AS owner_account_id,
                  warranty_until AS detected_value, updated_at
           FROM asset
           WHERE archived_at IS NULL AND lifecycle_status != 'retired'
             AND warranty_until IS NOT NULL
             AND warranty_until >= ? AND warranty_until <= date(?, '+30 days')
           ORDER BY warranty_until, id`,
          limit,
          ctx.today,
          ctx.today,
        );
      case 'service_high_priority_stale':
        return this.list(
          `SELECT id AS entity_id, subject AS name, owner_account_id, priority AS detected_value, updated_at
           FROM service_case
           WHERE archived_at IS NULL AND status NOT IN ('closed','cancelled')
             AND priority IN ('high','urgent')
             AND reported_at < datetime(?, '-7 days')
           ORDER BY reported_at, id`,
          limit,
          ctx.nowIso,
        );
      case 'service_scheduled_past':
        return this.list(
          `SELECT id AS entity_id, subject AS name, owner_account_id, scheduled_at AS detected_value, updated_at
           FROM service_case
           WHERE archived_at IS NULL AND status = 'scheduled'
             AND scheduled_at IS NOT NULL AND scheduled_at < ?
           ORDER BY scheduled_at, id`,
          limit,
          ctx.nowIso,
        );
      case 'service_resolved_not_closed':
        return this.list(
          `SELECT id AS entity_id, subject AS name, owner_account_id, resolved_at AS detected_value, updated_at
           FROM service_case
           WHERE archived_at IS NULL AND status = 'resolved'
             AND resolved_at IS NOT NULL AND resolved_at < datetime(?, '-14 days')
           ORDER BY resolved_at, id`,
          limit,
          ctx.nowIso,
        );
      case 'service_fee_incomplete':
        return this.list(
          `SELECT id AS entity_id, subject AS name, owner_account_id, charge_type AS detected_value, updated_at
           FROM service_case
           WHERE archived_at IS NULL AND status NOT IN ('cancelled')
             AND charge_type IN ('paid','undecided')
             AND (estimated_fee_cents IS NULL AND actual_fee_cents IS NULL)
           ORDER BY id`,
          limit,
        );
      case 'service_closed_pending_task':
        return this.list(
          `SELECT sc.id AS entity_id, sc.subject AS name, sc.owner_account_id, sc.status AS detected_value, sc.updated_at
           FROM service_case sc
           WHERE sc.archived_at IS NULL AND sc.status = 'closed'
             AND EXISTS (
               SELECT 1 FROM task t
               WHERE t.service_case_id = sc.id AND t.archived_at IS NULL
                 AND t.status NOT IN ('done','cancelled')
             )
           ORDER BY sc.id`,
          limit,
        );
      default:
        return Promise.resolve([]);
    }
  }
}

export type RuleQueryContext = {
  nowIso: string;
  today: string;
  staleDaysByStage: Record<OpportunityStage, number>;
};
