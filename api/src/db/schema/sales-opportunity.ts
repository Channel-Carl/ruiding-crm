import { desc, sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { account } from './account';
import { contact } from './contact';
import { product } from './product';
import { organizationUnit } from './organization';
import { procurementNeed } from './sales-need';

const STAGE_LIST_SQL =
  "'lead','need_confirmed','project_formed','budget_confirmed','solution_proposed','spec_aligned','procurement','commercial'";

export const opportunity = sqliteTable(
  'opportunity',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    previousOpportunityId: integer('previous_opportunity_id').references(
      (): AnySQLiteColumn => opportunity.id,
      { onDelete: 'restrict' },
    ),
    procurementNeedId: integer('procurement_need_id').references(() => procurementNeed.id, {
      onDelete: 'restrict',
    }),
    organizationUnitId: integer('organization_unit_id')
      .notNull()
      .references(() => organizationUnit.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    ownerAccountId: integer('owner_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('open'),
    stage: text('stage').notNull().default('lead'),
    amountCents: integer('amount_cents').notNull().default(0),
    amountOverrideReason: text('amount_override_reason'),
    expectedCloseDate: text('expected_close_date'),
    winProbability: integer('win_probability').notNull(),
    probabilityOverrideReason: text('probability_override_reason'),
    parameterInfluence: text('parameter_influence').notNull().default('none'),
    currentBlocker: text('current_blocker'),
    nextActionSummary: text('next_action_summary'),
    nextActionDueDate: text('next_action_due_date'),
    lastMeaningfulActivityAt: text('last_meaningful_activity_at'),
    wonDate: text('won_date'),
    lostDate: text('lost_date'),
    lostReason: text('lost_reason'),
    holdReason: text('hold_reason'),
    resumeDate: text('resume_date'),
    source: text('source').notNull(),
    remark: text('remark'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at'),
    archivedByAccountId: integer('archived_by_account_id').references(() => account.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    index('idx_opp_pipeline').on(table.status, table.stage, table.expectedCloseDate, table.id),
    index('idx_opp_owner_pipeline').on(
      table.ownerAccountId,
      table.status,
      table.stage,
      table.expectedCloseDate,
    ),
    index('idx_opp_org_active').on(table.organizationUnitId, table.status, table.archivedAt),
    index('idx_opp_need').on(table.procurementNeedId),
    index('idx_opp_stale')
      .on(table.ownerAccountId, table.stage, table.lastMeaningfulActivityAt)
      .where(sql`${table.archivedAt} IS NULL AND ${table.status} = 'open'`),
    index('idx_opp_next_action')
      .on(table.ownerAccountId, table.nextActionDueDate)
      .where(sql`${table.archivedAt} IS NULL AND ${table.status} = 'open'`),
    check(
      'opportunity_status',
      sql`${table.status} IN ('open','on_hold','won','lost')`,
    ),
    check('opportunity_stage', sql`${table.stage} IN (${sql.raw(STAGE_LIST_SQL)})`),
    check(
      'opportunity_amount_non_negative',
      sql`${table.amountCents} >= 0`,
    ),
    check(
      'opportunity_win_probability_range',
      sql`${table.winProbability} BETWEEN 0 AND 100`,
    ),
    check(
      'opportunity_parameter_influence',
      sql`${table.parameterInfluence} IN ('none','discussing','partially_adopted','strongly_aligned','confirmed')`,
    ),
    check(
      'opportunity_lost_reason',
      sql`${table.lostReason} IS NULL OR ${table.lostReason} IN ('no_budget','project_cancelled','competitor','technical_mismatch','price','relationship','timing','other')`,
    ),
    check(
      'opportunity_source',
      sql`${table.source} IN ('exhibition','referral','outbound','existing_customer','website','other')`,
    ),
    check('opportunity_row_version', sql`${table.rowVersion} >= 1`),
    check(
      'opportunity_status_field_combination',
      sql`CASE ${table.status}
        WHEN 'won' THEN
          ${table.wonDate} IS NOT NULL
          AND ${table.lostDate} IS NULL AND ${table.lostReason} IS NULL
          AND ${table.holdReason} IS NULL AND ${table.resumeDate} IS NULL
        WHEN 'lost' THEN
          ${table.lostDate} IS NOT NULL AND ${table.lostReason} IS NOT NULL
          AND ${table.wonDate} IS NULL
          AND ${table.holdReason} IS NULL AND ${table.resumeDate} IS NULL
        WHEN 'on_hold' THEN
          ${table.holdReason} IS NOT NULL
          AND ${table.wonDate} IS NULL AND ${table.lostDate} IS NULL AND ${table.lostReason} IS NULL
        ELSE
          ${table.wonDate} IS NULL AND ${table.lostDate} IS NULL AND ${table.lostReason} IS NULL
          AND ${table.holdReason} IS NULL AND ${table.resumeDate} IS NULL
      END`,
    ),
    check(
      'opportunity_stage_requires_need',
      sql`${table.stage} = 'lead' OR ${table.procurementNeedId} IS NOT NULL`,
    ),
    check(
      'opportunity_previous_not_self',
      sql`${table.previousOpportunityId} IS NULL OR ${table.previousOpportunityId} != ${table.id}`,
    ),
  ],
);

export const opportunityProduct = sqliteTable(
  'opportunity_product',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    opportunityId: integer('opportunity_id')
      .notNull()
      .references(() => opportunity.id, { onDelete: 'cascade' }),
    productId: integer('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'restrict' }),
    quantity: integer('quantity').notNull(),
    estimatedUnitPriceCents: integer('estimated_unit_price_cents').notNull(),
    solutionRole: text('solution_role'),
    remark: text('remark'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_opportunity_product').on(table.opportunityId, table.productId),
    index('idx_opp_product_product').on(table.productId, table.opportunityId),
    check('opportunity_product_quantity_positive', sql`${table.quantity} > 0`),
    check(
      'opportunity_product_unit_price_non_negative',
      sql`${table.estimatedUnitPriceCents} >= 0`,
    ),
  ],
);

export const opportunityStakeholder = sqliteTable(
  'opportunity_stakeholder',
  {
    opportunityId: integer('opportunity_id')
      .notNull()
      .references(() => opportunity.id, { onDelete: 'cascade' }),
    contactId: integer('contact_id')
      .notNull()
      .references(() => contact.id, { onDelete: 'restrict' }),
    role: text('role').notNull(),
    influenceLevel: text('influence_level').notNull().default('unknown'),
    attitude: text('attitude').notNull().default('unknown'),
    remark: text('remark'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.opportunityId, table.contactId, table.role] }),
    index('idx_stakeholder_contact').on(table.contactId, table.opportunityId),
    check(
      'opportunity_stakeholder_role',
      sql`${table.role} IN ('user','technical_selector','project_leader','budget_owner','procurement','decision_maker','tender_agent','other')`,
    ),
    check(
      'opportunity_stakeholder_influence',
      sql`${table.influenceLevel} IN ('low','medium','high','unknown')`,
    ),
    check(
      'opportunity_stakeholder_attitude',
      sql`${table.attitude} IN ('supportive','neutral','opposed','unknown')`,
    ),
  ],
);

export const opportunityCompetitor = sqliteTable(
  'opportunity_competitor',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    opportunityId: integer('opportunity_id')
      .notNull()
      .references(() => opportunity.id, { onDelete: 'cascade' }),
    competitorName: text('competitor_name').notNull(),
    productText: text('product_text'),
    status: text('status').notNull().default('active'),
    strengths: text('strengths'),
    weaknesses: text('weaknesses'),
    remark: text('remark'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_competitor_opportunity').on(table.opportunityId, table.status),
    check(
      'opportunity_competitor_status',
      sql`${table.status} IN ('active','withdrawn','won','lost','unknown')`,
    ),
  ],
);

export const opportunityStageHistory = sqliteTable(
  'opportunity_stage_history',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    opportunityId: integer('opportunity_id')
      .notNull()
      .references(() => opportunity.id, { onDelete: 'restrict' }),
    fromStage: text('from_stage'),
    toStage: text('to_stage').notNull(),
    reason: text('reason'),
    changedByAccountId: integer('changed_by_account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'restrict' }),
    changedAt: text('changed_at').notNull(),
  },
  (table) => [
    index('idx_opp_stage_history').on(table.opportunityId, desc(table.changedAt), desc(table.id)),
    check(
      'opportunity_stage_history_from_stage',
      sql`${table.fromStage} IS NULL OR ${table.fromStage} IN (${sql.raw(STAGE_LIST_SQL)})`,
    ),
    check(
      'opportunity_stage_history_to_stage',
      sql`${table.toStage} IN (${sql.raw(STAGE_LIST_SQL)})`,
    ),
  ],
);
