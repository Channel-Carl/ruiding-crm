import type { BusinessDate, UtcDateTime } from './primitives';

export const RESEARCH_PROJECT_TYPES = [
  'fund',
  'key_laboratory',
  'platform',
  'research',
  'other',
] as const;
export type ResearchProjectType = (typeof RESEARCH_PROJECT_TYPES)[number];

export const RESEARCH_PROJECT_STATUSES = [
  'planning',
  'applying',
  'approved',
  'active',
  'completed',
  'cancelled',
] as const;
export type ResearchProjectStatus = (typeof RESEARCH_PROJECT_STATUSES)[number];

export const NEED_BUDGET_STATUSES = [
  'unknown',
  'applying',
  'pending',
  'approved',
  'available',
  'insufficient',
  'cancelled',
] as const;
export type NeedBudgetStatus = (typeof NEED_BUDGET_STATUSES)[number];

export const NEED_PROCUREMENT_METHODS = [
  'undecided',
  'direct',
  'inquiry',
  'competitive',
  'tender',
  'other',
] as const;
export type NeedProcurementMethod = (typeof NEED_PROCUREMENT_METHODS)[number];

export const NEED_STATUSES = ['identified', 'validating', 'active', 'fulfilled', 'cancelled'] as const;
export type NeedStatus = (typeof NEED_STATUSES)[number];

export const NEED_FULFILLMENT_RESULTS = ['our_win', 'competitor_win', 'no_purchase', 'other'] as const;
export type NeedFulfillmentResult = (typeof NEED_FULFILLMENT_RESULTS)[number];

export const OPPORTUNITY_STAGES = [
  'lead',
  'need_confirmed',
  'project_formed',
  'budget_confirmed',
  'solution_proposed',
  'spec_aligned',
  'procurement',
  'commercial',
] as const;
export type OpportunityStage = (typeof OPPORTUNITY_STAGES)[number];

export const OPPORTUNITY_OUTCOMES = ['open', 'on_hold', 'won', 'lost'] as const;
export type OpportunityOutcome = (typeof OPPORTUNITY_OUTCOMES)[number];

export const OPPORTUNITY_PARAMETER_INFLUENCE = [
  'none',
  'discussing',
  'partially_adopted',
  'strongly_aligned',
  'confirmed',
] as const;
export type OpportunityParameterInfluence = (typeof OPPORTUNITY_PARAMETER_INFLUENCE)[number];

export const OPPORTUNITY_SOURCES = [
  'exhibition',
  'referral',
  'outbound',
  'existing_customer',
  'website',
  'other',
] as const;
export type OpportunitySource = (typeof OPPORTUNITY_SOURCES)[number];

export const OPPORTUNITY_LOST_REASONS = [
  'no_budget',
  'project_cancelled',
  'competitor',
  'technical_mismatch',
  'price',
  'relationship',
  'timing',
  'other',
] as const;
export type OpportunityLostReason = (typeof OPPORTUNITY_LOST_REASONS)[number];

export const STAKEHOLDER_ROLES = [
  'user',
  'technical_selector',
  'project_leader',
  'budget_owner',
  'procurement',
  'decision_maker',
  'tender_agent',
  'other',
] as const;
export type StakeholderRole = (typeof STAKEHOLDER_ROLES)[number];

export const INFLUENCE_LEVELS = ['low', 'medium', 'high', 'unknown'] as const;
export type InfluenceLevel = (typeof INFLUENCE_LEVELS)[number];

export const STAKEHOLDER_ATTITUDES = ['supportive', 'neutral', 'opposed', 'unknown'] as const;
export type StakeholderAttitude = (typeof STAKEHOLDER_ATTITUDES)[number];

export const COMPETITOR_STATUSES = ['active', 'withdrawn', 'won', 'lost', 'unknown'] as const;
export type CompetitorStatus = (typeof COMPETITOR_STATUSES)[number];

export const ACTIVITY_TYPES = [
  'phone',
  'wechat',
  'email',
  'visit',
  'demo',
  'proposal',
  'meeting',
  'tender',
  'contract',
  'delivery',
  'service',
  'note',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_STATUSES = ['pending', 'completed', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Daily tracking status presets stored in opportunity.current_blocker (slice 06). */
export const TRACKING_STATUS_PRESETS = ['跟进中', '已报价', '等结果', '已成交', '丢单'] as const;
export type TrackingStatusPreset = (typeof TRACKING_STATUS_PRESETS)[number];

/** Frozen default win probability per pipeline stage (slice-2 task pack §3.1). */
export const STAGE_DEFAULT_PROBABILITY: Record<OpportunityStage, number> = {
  lead: 5,
  need_confirmed: 15,
  project_formed: 25,
  budget_confirmed: 45,
  solution_proposed: 60,
  spec_aligned: 75,
  procurement: 85,
  commercial: 95,
};

export const OPPORTUNITY_HEALTH_VALUES = ['healthy', 'attention', 'stale', 'blocked'] as const;
export type OpportunityHealth = (typeof OPPORTUNITY_HEALTH_VALUES)[number];

/**
 * Default stale thresholds in calendar days by stage. Administrators may override
 * via system_setting `opportunity.stale_days_by_stage`; these are frozen fallbacks.
 */
export const DEFAULT_STALE_DAYS_BY_STAGE: Record<OpportunityStage, number> = {
  lead: 30,
  need_confirmed: 30,
  project_formed: 45,
  budget_confirmed: 45,
  solution_proposed: 21,
  spec_aligned: 21,
  procurement: 21,
  commercial: 21,
};

export function stageIndex(stage: OpportunityStage): number {
  return OPPORTUNITY_STAGES.indexOf(stage);
}

/** True when the move skips two or more stages forward/backward and requires a reason. */
export function isLargeStageJump(from: OpportunityStage, to: OpportunityStage): boolean {
  return Math.abs(stageIndex(to) - stageIndex(from)) >= 2;
}

export function isBackwardStageMove(from: OpportunityStage, to: OpportunityStage): boolean {
  return stageIndex(to) < stageIndex(from);
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isBusinessDate(value: string): value is BusinessDate {
  if (!DATE_PATTERN.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isUtcDateTime(value: string): value is UtcDateTime {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)) {
    return false;
  }
  return !Number.isNaN(new Date(value).getTime());
}
