import { z } from 'zod';
import { createContactRequestSchema } from './contact';
import { createOrganizationRequestSchema } from './organization';
import {
  CHARGE_TYPES,
  SERVICE_ACTION_TYPES,
  SERVICE_CASE_STATUSES,
  SERVICE_CASE_TYPES,
} from '../enums/asset-service';
import { TASK_PRIORITIES } from '../enums/sales';
import { nonNegativeCentsSchema, rowVersionSchema, utcDateTimeSchema } from './common';

export const serviceCaseTypeSchema = z.enum(SERVICE_CASE_TYPES);
export const serviceCaseStatusSchema = z.enum(SERVICE_CASE_STATUSES);
export const chargeTypeSchema = z.enum(CHARGE_TYPES);
export const serviceActionTypeSchema = z.enum(SERVICE_ACTION_TYPES);

export const serviceCaseAssetPublicSchema = z.object({
  assetId: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  serialNo: z.string().nullable(),
  contractId: z.number().int().positive().nullable(),
  contractNo: z.string().nullable(),
  customerOrganizationUnitId: z.number().int().positive(),
  customerName: z.string(),
});
export type ServiceCaseAssetPublic = z.infer<typeof serviceCaseAssetPublicSchema>;

export const serviceCaseContractPublicSchema = z.object({
  contractId: z.number().int().positive(),
  contractNo: z.string(),
  buyerName: z.string().nullable(),
  endUserName: z.string().nullable(),
});
export type ServiceCaseContractPublic = z.infer<typeof serviceCaseContractPublicSchema>;

export const serviceCasePublicSchema = z.object({
  id: z.number().int().positive(),
  caseNo: z.string(),
  legacyContractNo: z.string().nullable(),
  assetId: z.number().int().positive(),
  relatedCaseId: z.number().int().positive().nullable(),
  reportedByContactId: z.number().int().positive().nullable(),
  type: serviceCaseTypeSchema,
  priority: z.enum(TASK_PRIORITIES),
  status: serviceCaseStatusSchema,
  subject: z.string(),
  problemDescription: z.string(),
  ownerAccountId: z.number().int().positive(),
  reportedAt: utcDateTimeSchema,
  scheduledAt: utcDateTimeSchema.nullable(),
  resolvedAt: utcDateTimeSchema.nullable(),
  closedAt: utcDateTimeSchema.nullable(),
  chargeType: chargeTypeSchema,
  estimatedFeeCents: nonNegativeCentsSchema.nullable(),
  actualFeeCents: nonNegativeCentsSchema.nullable(),
  resolution: z.string().nullable(),
  cancelReason: z.string().nullable(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  assetName: z.string().nullable().optional(),
  serialNo: z.string().nullable().optional(),
  province: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  isOnline: z.boolean().nullable().optional(),
  contactName: z.string().nullable().optional(),
  contactPhone: z.string().nullable().optional(),
  contactEmail: z.string().nullable().optional(),
  assets: z.array(serviceCaseAssetPublicSchema),
  contracts: z.array(serviceCaseContractPublicSchema),
});
export type ServiceCasePublic = z.infer<typeof serviceCasePublicSchema>;

export const serviceCaseStatsSchema = z.object({
  all: z.number().int().nonnegative(),
  open: z.number().int().nonnegative(),
  today: z.number().int().nonnegative(),
  week: z.number().int().nonnegative(),
  weekLabel: z.string(),
});
export type ServiceCaseStats = z.infer<typeof serviceCaseStatsSchema>;

const newDeviceFields = {
  productId: z.number().int().positive(),
  serialNo: z.string().max(100).nullable().optional(),
  customerOrganizationUnitId: z.number({ error: '请选择客户' }).int().positive('请选择客户'),
};

export const newServiceDeviceSchema = z.object(newDeviceFields);
export type NewServiceDevice = z.infer<typeof newServiceDeviceSchema>;

const createFields = {
  assetId: z.number().int().positive().optional(),
  assetIds: z.array(z.number().int().positive()).min(1).max(50).optional(),
  newDevice: newServiceDeviceSchema.optional(),
  legacyContractNo: z.string().max(200).nullable().optional(),
  relatedCaseId: z.number().int().positive().nullable().optional(),
  reportedByContactId: z.number({ error: '请选择联系人' }).int().positive('请选择联系人'),
  type: serviceCaseTypeSchema.optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  subject: z.string().max(200).optional(),
  problemDescription: z.string().max(10000).optional(),
  ownerAccountId: z.number().int().positive().optional(),
  scheduledAt: utcDateTimeSchema.nullable().optional(),
  province: z.string().max(100).nullable().optional(),
  city: z.string().max(100).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  isOnline: z.boolean().nullable().optional(),
};

export const createServiceCaseRequestSchema = z
  .object(createFields)
  .superRefine((value, context) => {
    if (!value.assetId && !value.assetIds?.length && !value.newDevice) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: '请至少选择一台服务设备',
        path: ['assetIds'],
      });
    }
    if (value.newDevice && (value.assetId || value.assetIds?.length)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: '新建设备和选择现有设备不能同时提交',
        path: ['newDevice'],
      });
    }
    if (value.assetIds && new Set(value.assetIds).size !== value.assetIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: '关联设备不能重复',
        path: ['assetIds'],
      });
    }
  });
export type CreateServiceCaseRequest = z.infer<typeof createServiceCaseRequestSchema>;

export const putServiceCaseAssetsRequestSchema = z
  .object({
    assetIds: z.array(z.number().int().positive()).min(1).max(50),
    rowVersion: rowVersionSchema,
  })
  .superRefine((value, context) => {
    if (new Set(value.assetIds).size !== value.assetIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: '关联设备不能重复',
        path: ['assetIds'],
      });
    }
  });

export const serviceCaseAssetOptionsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().max(200).optional(),
  contractId: z.coerce.number().int().positive().optional(),
  assetId: z.coerce.number().int().positive().optional(),
});

const patchFields = {
  legacyContractNo: z.string().max(200).nullable(),
  reportedByContactId: z.number().int().positive().nullable(),
  type: serviceCaseTypeSchema,
  priority: z.enum(TASK_PRIORITIES),
  subject: z.string().min(1).max(200),
  problemDescription: z.string().min(1).max(10000),
  ownerAccountId: z.number().int().positive(),
  scheduledAt: utcDateTimeSchema.nullable(),
  province: z.string().max(100).nullable(),
  city: z.string().max(100).nullable(),
  address: z.string().max(500).nullable(),
  isOnline: z.boolean().nullable(),
  chargeType: chargeTypeSchema,
  estimatedFeeCents: nonNegativeCentsSchema.nullable(),
  actualFeeCents: nonNegativeCentsSchema.nullable(),
};

export const patchServiceCaseRequestSchema = z
  .object(patchFields)
  .partial()
  .extend({ rowVersion: rowVersionSchema });

/** status transitions via change-status; resolve/close/cancel have dedicated payloads */
export const changeServiceStatusRequestSchema = z.object({
  toStatus: serviceCaseStatusSchema,
  reason: z.string().max(500).optional(),
  rowVersion: rowVersionSchema,
});

export const resolveServiceCaseRequestSchema = z.object({
  resolution: z.string().min(1, '解决方案必填').max(5000),
  resolvedAt: utcDateTimeSchema.optional(),
  rowVersion: rowVersionSchema,
});

export const closeServiceCaseRequestSchema = z.object({
  confirmedComplete: z.literal(true),
  rowVersion: rowVersionSchema,
});

export const cancelServiceCaseRequestSchema = z.object({
  reason: z.string().min(1).max(500),
  rowVersion: rowVersionSchema,
});

export const followUpServiceCaseRequestSchema = z.object({
  subject: z.string().min(1).max(200),
  problemDescription: z.string().min(1).max(10000),
  reportedByContactId: z.number().int().positive().nullable().optional(),
  scheduledAt: utcDateTimeSchema.nullable().optional(),
  rowVersion: rowVersionSchema,
});

export const serviceActionPublicSchema = z.object({
  id: z.number().int().positive(),
  serviceCaseId: z.number().int().positive(),
  actionAt: utcDateTimeSchema,
  handlerAccountId: z.number().int().positive(),
  actionType: serviceActionTypeSchema,
  description: z.string(),
  result: z.string().nullable(),
  nextAction: z.string().nullable(),
  voidedAt: utcDateTimeSchema.nullable(),
  voidReason: z.string().nullable(),
  createdAt: z.string(),
});
export type ServiceActionPublic = z.infer<typeof serviceActionPublicSchema>;

export const createActionRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  actionAt: utcDateTimeSchema,
  actionType: serviceActionTypeSchema,
  description: z.string().min(1).max(10000),
  result: z.string().max(5000).nullable().optional(),
  nextAction: z.string().max(500).nullable().optional(),
  createTask: z
    .object({
      title: z.string().min(1).max(200),
      dueAt: utcDateTimeSchema,
      assigneeAccountId: z.number().int().positive().optional(),
    })
    .nullable()
    .optional(),
});
export type CreateServiceActionRequest = z.infer<typeof createActionRequestSchema>;

export const voidServiceActionRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const servicePartInputSchema = z.object({
  productId: z.number().int().positive().nullable().optional(),
  partName: z.string().min(1).max(200),
  quantity: z.number().int().positive(),
  unitPriceCents: nonNegativeCentsSchema,
  remark: z.string().max(500).nullable().optional(),
});

export const serviceCaseListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().max(200).optional(),
  status: serviceCaseStatusSchema.optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  ownerAccountId: z.coerce.number().int().positive().optional(),
  assetId: z.coerce.number().int().positive().optional(),
  contractId: z.coerce.number().int().positive().optional(),
  installedOrganizationUnitId: z.coerce.number().int().positive().optional(),
  type: serviceCaseTypeSchema.optional(),
  chargeType: chargeTypeSchema.optional(),
  scheduledFrom: utcDateTimeSchema.optional(),
  scheduledTo: utcDateTimeSchema.optional(),
  reportedFrom: utcDateTimeSchema.optional(),
  reportedTo: utcDateTimeSchema.optional(),
  overdue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  done: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  archived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type ServiceCaseListQuery = z.infer<typeof serviceCaseListQuerySchema>;

export const restoreServiceCaseRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

export const archiveServiceCaseRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});

// 售后录入仅选择/新增基础资料，不授予客户资料管理权限。
export type ServiceContactOption = {
  id: number;
  name: string;
  title: string | null;
  primaryOrganizationPath?: string[];
};
export type ServiceOrganizationOption = { id: number; name: string; path: string[] };

export const serviceContactOptionsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  organizationUnitId: z.coerce.number().int().positive().optional(),
});
export const serviceOrganizationOptionsQuerySchema = serviceContactOptionsQuerySchema.omit({
  organizationUnitId: true,
});
export const createServiceContactRequestSchema = createContactRequestSchema
  .omit({ ownerAccountId: true })
  .strict();
export const createServiceOrganizationRequestSchema = createOrganizationRequestSchema
  .omit({ ownerAccountId: true, isInternal: true })
  .strict();
