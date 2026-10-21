import { z } from 'zod';
import { businessDateSchema, rowVersionSchema } from './common';

export const MAINTENANCE_KINDS = ['consumable', 'calibration'] as const;
export const MAINTENANCE_FOLLOWUP_STATUSES = [
  'pending',
  'contacted',
  'deferred',
  'not_needed',
] as const;
export const MAINTENANCE_KIND_LABELS = { consumable: '耗材更换', calibration: '定期校准' } as const;
export const MAINTENANCE_FOLLOWUP_LABELS = {
  pending: '未跟进',
  contacted: '已联系',
  deferred: '暂缓',
  not_needed: '无需服务',
} as const;

export const maintenanceFieldsSchema = z
  .object({
    title: z.string().trim().min(1).max(100),
    kind: z.enum(MAINTENANCE_KINDS),
    intervalMonths: z.number().int().min(1).max(240).nullable().default(null),
    enabled: z.boolean().default(true),
    followupStatus: z.enum(MAINTENANCE_FOLLOWUP_STATUSES).default('pending'),
    followupNote: z.string().trim().max(1000).nullable().default(null),
    deferredUntil: businessDateSchema.nullable().default(null),
    opportunityId: z.number().int().positive().nullable().default(null),
    serviceCaseId: z.number().int().positive().nullable().default(null),
  })
  .strict();
export const createMaintenancePlanSchema = maintenanceFieldsSchema;
export const updateMaintenancePlanSchema = maintenanceFieldsSchema.extend({
  rowVersion: rowVersionSchema,
});
export const completeMaintenancePlanSchema = z
  .object({
    rowVersion: rowVersionSchema,
    completedDate: businessDateSchema,
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export const archiveMaintenancePlanSchema = z.object({ rowVersion: rowVersionSchema }).strict();
export const productMaintenanceItemSchema = maintenanceFieldsSchema.pick({
  title: true,
  kind: true,
  intervalMonths: true,
  enabled: true,
});
export const productMaintenanceConfigSchema = z
  .object({
    rowVersion: z.number().int().min(0),
    items: z
      .array(productMaintenanceItemSchema)
      .max(20)
      .superRefine((items, ctx) => {
        const keys = items.map((item) => `${item.kind}:${item.title.toLocaleLowerCase()}`);
        if (new Set(keys).size !== keys.length)
          ctx.addIssue({ code: 'custom', message: '同一类型的维护项目名称不能重复' });
      }),
  })
  .strict();
export const applyProductMaintenanceSchema = z
  .object({
    afterAssetId: z.number().int().nonnegative().default(0),
  })
  .strict();
export type ProductMaintenanceItem = z.infer<typeof productMaintenanceItemSchema>;
export interface ProductMaintenanceConfigPublic {
  productId: number;
  rowVersion: number;
  items: ProductMaintenanceItem[];
}
export const maintenanceListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  assetId: z.coerce.number().int().positive().optional(),
  dueOnly: z.enum(['true', 'false']).optional(),
});
export type MaintenanceFields = Omit<z.infer<typeof maintenanceFieldsSchema>, 'deferredUntil'> & {
  deferredUntil: string | null;
};
export interface MaintenancePlanPublic extends MaintenanceFields {
  id: number;
  sourceProductId: number | null;
  sourceConfigVersion: number | null;
  assetId: number;
  completedCycles: number;
  lastCompletedDate: string | null;
  rowVersion: number;
  warrantyStartDate: string | null;
  nextDueDate: string | null;
  scheduleStatus: 'unconfigured' | 'paused' | 'upcoming' | 'due' | 'overdue';
  brand: string;
  model: string;
  serialNo: string | null;
  organizationId: number;
  organizationName: string;
  contactId: number | null;
  contactName: string | null;
  ownerAccountId: number | null;
  ownerName: string | null;
  opportunityTitle: string | null;
  serviceCaseNo: string | null;
}
