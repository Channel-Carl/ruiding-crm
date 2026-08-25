import { z } from 'zod';
import {
  ASSET_LIFECYCLE_STATUSES,
  ASSET_SOURCE_TYPES,
} from '../enums/asset-service';
import { businessDateSchema, rowVersionSchema } from './common';

export const assetSourceTypeSchema = z.enum(ASSET_SOURCE_TYPES);
export const assetLifecycleStatusSchema = z.enum(ASSET_LIFECYCLE_STATUSES);

export const assetPublicSchema = z.object({
  id: z.number().int().positive(),
  sourceType: assetSourceTypeSchema,
  contractItemId: z.number().int().positive().nullable(),
  productId: z.number().int().positive().nullable(),
  brand: z.string(),
  model: z.string(),
  serialNo: z.string().nullable(),
  ownerOrganizationUnitId: z.number().int().positive(),
  installedOrganizationUnitId: z.number().int().positive(),
  custodianContactId: z.number().int().positive().nullable(),
  quantity: z.number().int().positive(),
  purchaseDate: businessDateSchema.nullable(),
  deliveryDate: businessDateSchema.nullable(),
  installDate: businessDateSchema.nullable(),
  acceptanceDate: businessDateSchema.nullable(),
  warrantyStartDate: businessDateSchema.nullable(),
  warrantyUntil: businessDateSchema.nullable(),
  lifecycleStatus: assetLifecycleStatusSchema,
  serviceOwnerAccountId: z.number().int().positive().nullable(),
  lastServiceDate: businessDateSchema.nullable(),
  nextServiceDueDate: businessDateSchema.nullable(),
  conditionNote: z.string().nullable(),
  remark: z.string().nullable(),
  rowVersion: rowVersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type AssetPublic = z.infer<typeof assetPublicSchema>;

const createFields = {
  sourceType: assetSourceTypeSchema,
  contractItemId: z.number().int().positive().nullable().optional(),
  productId: z.number().int().positive().nullable().optional(),
  brand: z.string().min(1).max(100),
  model: z.string().min(1).max(100),
  serialNo: z.string().max(100).nullable().optional(),
  ownerOrganizationUnitId: z.number().int().positive(),
  installedOrganizationUnitId: z.number().int().positive(),
  custodianContactId: z.number().int().positive().nullable().optional(),
  quantity: z.number().int().positive().optional(),
  purchaseDate: businessDateSchema.nullable().optional(),
  deliveryDate: businessDateSchema.nullable().optional(),
  installDate: businessDateSchema.nullable().optional(),
  acceptanceDate: businessDateSchema.nullable().optional(),
  warrantyStartDate: businessDateSchema.nullable().optional(),
  warrantyUntil: businessDateSchema.nullable().optional(),
  lifecycleStatus: assetLifecycleStatusSchema.optional(),
  conditionNote: z.string().max(2000).nullable().optional(),
  remark: z.string().max(2000).nullable().optional(),
};

export const createAssetRequestSchema = z.object(createFields);

const patchFields = {
  brand: z.string().min(1).max(100),
  model: z.string().min(1).max(100),
  serialNo: z.string().max(100).nullable(),
  installedOrganizationUnitId: z.number().int().positive(),
  custodianContactId: z.number().int().positive().nullable(),
  quantity: z.number().int().positive(),
  purchaseDate: businessDateSchema.nullable(),
  deliveryDate: businessDateSchema.nullable(),
  installDate: businessDateSchema.nullable(),
  acceptanceDate: businessDateSchema.nullable(),
  warrantyStartDate: businessDateSchema.nullable(),
  warrantyUntil: businessDateSchema.nullable(),
  lifecycleStatus: assetLifecycleStatusSchema,
  serviceOwnerAccountId: z.number().int().positive().nullable(),
  conditionNote: z.string().max(2000).nullable(),
  remark: z.string().max(2000).nullable(),
};

export const patchAssetRequestSchema = z
  .object(patchFields)
  .partial()
  .extend({ rowVersion: rowVersionSchema });

export const splitAssetRequestSchema = z.object({
  quantities: z.array(z.number().int().positive()).min(2).max(20),
  reason: z.string().min(1).max(500),
});

export const recordEventRequestSchema = z.object({
  date: businessDateSchema,
  note: z.string().max(2000).optional(),
  toOrganizationUnitId: z.number().int().positive().nullable().optional(),
  newLifecycleStatus: assetLifecycleStatusSchema.optional(),
  rowVersion: rowVersionSchema,
});

export const transferAssetRequestSchema = z.object({
  toOrganizationUnitId: z.number().int().positive(),
  custodianContactId: z.number().int().positive().nullable().optional(),
  date: businessDateSchema,
  note: z.string().max(500).optional(),
  rowVersion: rowVersionSchema,
});

export const changeAssetStatusRequestSchema = z.object({
  lifecycleStatus: assetLifecycleStatusSchema,
  reason: z.string().min(1).max(500),
  rowVersion: rowVersionSchema,
});

export const archiveAssetRequestSchema = z.object({
  rowVersion: rowVersionSchema,
  reason: z.string().min(1).max(500),
});
