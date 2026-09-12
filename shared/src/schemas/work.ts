import { z } from 'zod';
import { ACTIVITY_TYPES, TASK_PRIORITIES, TASK_STATUSES } from '../enums/sales';
import { rowVersionSchema, utcDateTimeSchema } from './common';

export const activityTypeSchema = z.enum(ACTIVITY_TYPES);
export const taskPrioritySchema = z.enum(TASK_PRIORITIES);
export const taskStatusSchema = z.enum(TASK_STATUSES);

/** Business object links (slice 06: opportunity is the only sales link). */
const businessLinks = {
  organizationUnitId: z.number().int().positive().nullable().optional(),
  contactId: z.number().int().positive().nullable().optional(),
  opportunityId: z.number().int().positive().nullable().optional(),
};

export const activityPublicSchema = z.object({
  id: z.number().int().positive(),
  type: activityTypeSchema,
  occurredAt: utcDateTimeSchema,
  organizationUnitId: z.number().int().positive().nullable(),
  contactId: z.number().int().positive().nullable(),
  opportunityId: z.number().int().positive().nullable(),
  subject: z.string(),
  content: z.string(),
  outcome: z.string().nullable(),
  isMeaningfulProgress: z.boolean(),
  createdByAccountId: z.number().int().positive(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type ActivityPublic = z.infer<typeof activityPublicSchema>;

export const activityListItemSchema = activityPublicSchema.extend({
  organizationName: z.string().nullable(),
  contactName: z.string().nullable(),
  opportunityTitle: z.string().nullable(),
  createdByName: z.string(),
});
export type ActivityListItem = z.infer<typeof activityListItemSchema>;

export const createActivityTaskInputSchema = z.object({
  title: z.string().max(200).optional(),
  description: z.string().max(5000).nullable().optional(),
  assigneeAccountId: z.number().int().positive().optional(),
  dueAt: utcDateTimeSchema.optional(),
  priority: taskPrioritySchema.optional(),
});

export const createActivityRequestSchema = z.object({
  type: activityTypeSchema.optional(),
  occurredAt: utcDateTimeSchema.optional(),
  ...businessLinks,
  subject: z.string().max(200).optional(),
  content: z.string().max(10000).optional(),
  outcome: z.string().max(5000).nullable().optional(),
  isMeaningfulProgress: z.boolean().optional(),
  createTask: createActivityTaskInputSchema.nullable().optional(),
});
export type CreateActivityRequest = z.infer<typeof createActivityRequestSchema>;

const patchFields = {
  type: activityTypeSchema,
  occurredAt: utcDateTimeSchema,
  ...businessLinks,
  subject: z.string().min(1).max(200),
  content: z.string().min(1).max(10000),
  outcome: z.string().max(5000).nullable(),
  isMeaningfulProgress: z.boolean(),
};

export const patchActivityRequestSchema = z
  .object(patchFields)
  .partial()
  .extend({
    rowVersion: rowVersionSchema,
    reason: z.string().min(1, '修正必须填写原因').max(500),
  });
export type PatchActivityRequest = z.infer<typeof patchActivityRequestSchema>;

export const archiveActivityRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const restoreActivityRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const activityListQuerySchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  organizationUnitId: z.coerce.number().int().positive().optional(),
  contactId: z.coerce.number().int().positive().optional(),
  opportunityId: z.coerce.number().int().positive().optional(),
  createdByAccountId: z.coerce.number().int().positive().optional(),
  type: activityTypeSchema.optional(),
  meaningfulOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  occurredFrom: utcDateTimeSchema.optional(),
  occurredTo: utcDateTimeSchema.optional(),
  archived: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type ActivityListQuery = z.infer<typeof activityListQuerySchema>;

export const taskPublicSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  description: z.string().nullable(),
  assigneeAccountId: z.number().int().positive(),
  dueAt: utcDateTimeSchema,
  priority: taskPrioritySchema,
  status: taskStatusSchema,
  completedAt: utcDateTimeSchema.nullable(),
  organizationUnitId: z.number().int().positive().nullable(),
  contactId: z.number().int().positive().nullable(),
  opportunityId: z.number().int().positive().nullable(),
  serviceCaseId: z.number().int().positive().nullable(),
  sourceActivityId: z.number().int().positive().nullable(),
  parentTaskId: z.number().int().positive().nullable(),
  createdByAccountId: z.number().int().positive(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type TaskPublic = z.infer<typeof taskPublicSchema>;

export const taskListItemSchema = taskPublicSchema.extend({
  subtasks: z.array(taskPublicSchema).optional(),
  organizationName: z.string().optional(),
  contactName: z.string().nullable().optional(),
  opportunityTitle: z.string().nullable().optional(),
});
export type TaskListItem = z.infer<typeof taskListItemSchema>;

export const taskStatCardSchema = z.object({
  value: z.number().int().nonnegative(),
  /** Value as of the end of yesterday (Shanghai). */
  previousValue: z.number().int().nonnegative(),
});

export const taskStatsSchema = z.object({
  asOf: z.string(),
  total: taskStatCardSchema,
  todayDue: taskStatCardSchema,
  overdue: taskStatCardSchema,
});

export type TaskStatCard = z.infer<typeof taskStatCardSchema>;
export type TaskStats = z.infer<typeof taskStatsSchema>;

const createTaskBusinessLinks = {
  organizationUnitId: z.number().int().positive().nullable().optional(),
  contactId: z.number().int().positive().nullable().optional(),
  opportunityId: z.number().int().positive().nullable().optional(),
  serviceCaseId: z.number().int().positive().nullable().optional(),
};

export const createTaskRequestSchema = z.object({
  title: z.string().max(200).optional(),
  description: z.string().max(5000).nullable().optional(),
  assigneeAccountId: z.number().int().positive().optional(),
  dueAt: utcDateTimeSchema.optional(),
  priority: taskPrioritySchema.optional(),
  status: taskStatusSchema.optional(),
  parentTaskId: z.number().int().positive().optional(),
  ...createTaskBusinessLinks,
  sourceActivityId: z.number().int().positive().nullable().optional(),
});
export type CreateTaskRequest = z.infer<typeof createTaskRequestSchema>;

const patchTaskFields = {
  title: z.string().min(1).max(200),
  description: z.string().max(5000).nullable(),
  dueAt: utcDateTimeSchema,
  priority: taskPrioritySchema,
  assigneeAccountId: z.number().int().positive(),
};

export const patchTaskRequestSchema = z
  .object(patchTaskFields)
  .partial()
  .extend({ rowVersion: rowVersionSchema });

export const completeTaskRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  outcomeNote: z.string().max(2000).nullable().optional(),
});

export const cancelTaskRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const reopenTaskRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  dueAt: utcDateTimeSchema.optional(),
});

export const archiveTaskRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const restoreTaskRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const taskListQuerySchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().max(100).optional(),
  assigneeAccountId: z.coerce.number().int().positive().optional(),
  mine: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  dueFrom: utcDateTimeSchema.optional(),
  dueTo: utcDateTimeSchema.optional(),
  overdue: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  today: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  organizationUnitId: z.coerce.number().int().positive().optional(),
  contactId: z.coerce.number().int().positive().optional(),
  opportunityId: z.coerce.number().int().positive().optional(),
  serviceCaseId: z.coerce.number().int().positive().optional(),
  parentTaskId: z.coerce.number().int().positive().optional(),
  rootsOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  archived: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

// ---------------------------------------------------------------------------
// Unified sales timeline (slice 2D scope)
// ---------------------------------------------------------------------------

export const TIMELINE_EVENT_TYPES = [
  'activity',
  'task_created',
  'task_completed',
  'task_cancelled',
  'opportunity_created',
  'opportunity_stage',
  'opportunity_won',
  'opportunity_lost',
  'opportunity_hold',
  'opportunity_resume',
  'asset_created',
  'asset_delivery',
  'asset_installation',
  'asset_acceptance',
  'asset_transfer',
  'asset_status',
  'asset_service',
  'asset_retirement',
  'asset_correction',
  'service_case_created',
  'service_case_status',
  'service_case_resolved',
  'service_case_closed',
  'service_case_cancelled',
  'service_action',
  'contract_created',
  'contract_signed',
  'contract_status',
  'contract_receipt',
] as const;
export type TimelineEventType = (typeof TIMELINE_EVENT_TYPES)[number];

export const TIMELINE_ROOT_TYPES = [
  'organization_unit',
  'contact',
  'opportunity',
  'contract',
  'asset',
  'service_case',
] as const;
export type TimelineRootType = (typeof TIMELINE_ROOT_TYPES)[number];

export const timelineEventSchema = z.object({
  eventId: z.string(),
  occurredAt: utcDateTimeSchema,
  eventType: z.enum(TIMELINE_EVENT_TYPES),
  category: z.enum(['work', 'opportunity', 'contract', 'asset', 'service']),
  title: z.string(),
  summary: z.string().nullable(),
  actorAccountId: z.number().int().positive().nullable(),
  rootEntity: z.object({ type: z.enum(TIMELINE_ROOT_TYPES), id: z.number().int().positive() }),
  sourceEntity: z.object({ type: z.string(), id: z.number().int().positive() }),
  sourceId: z.number().int().positive(),
  link: z.string(),
  isVoided: z.boolean().optional(),
});
export type TimelineEvent = z.infer<typeof timelineEventSchema>;

export const timelineQuerySchema = z.object({
  entityType: z.enum(TIMELINE_ROOT_TYPES),
  entityId: z.coerce.number().int().positive(),
  cursor: z.string().max(300).optional(),
  eventType: z.enum(TIMELINE_EVENT_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  includeSubtree: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
