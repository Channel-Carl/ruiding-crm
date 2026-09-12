import { z } from 'zod';
import {
  SUPPLY_ALLOCATION_SOURCE_TYPES,
  SUPPLY_ALLOCATION_STATUSES,
} from '../enums/allocation';

export const verifyFulfillmentBaselineSchema = z.object({
  historicalFulfilledQuantity: z.number().int().min(0, '历史履约数量不能为负数'),
  evidenceNotes: z.string().trim().min(1, '请输入核对证据说明'),
});
export type VerifyFulfillmentBaselineInput = z.infer<typeof verifyFulfillmentBaselineSchema>;

export const createSupplyAllocationSchema = z.object({
  contractItemId: z.number().int().positive(),
  allocationSourceType: z.enum(SUPPLY_ALLOCATION_SOURCE_TYPES),
  inventoryItemId: z.number().int().positive().nullable().optional(),
  inventoryBatchId: z.number().int().positive().nullable().optional(),
  purchaseOrderItemId: z.number().int().positive().nullable().optional(),
  allocatedQuantity: z.number().int().positive('分配数量必须大于0'),
});
export type CreateSupplyAllocationInput = z.infer<typeof createSupplyAllocationSchema>;

export const releaseSupplyAllocationSchema = z.object({
  reason: z.string().trim().min(1, '请输入释放原因'),
});
export type ReleaseSupplyAllocationInput = z.infer<typeof releaseSupplyAllocationSchema>;

export const reassignSupplyAllocationSchema = z.object({
  targetContractItemId: z.number().int().positive(),
  reason: z.string().trim().min(1, '请输入调拔分配原因'),
});
export type ReassignSupplyAllocationInput = z.infer<typeof reassignSupplyAllocationSchema>;

export const supplyAllocationQuerySchema = z.object({
  contractItemId: z.coerce.number().int().positive().optional(),
  contractId: z.coerce.number().int().positive().optional(),
  status: z.enum(SUPPLY_ALLOCATION_STATUSES).optional(),
  allocationSourceType: z.enum(SUPPLY_ALLOCATION_SOURCE_TYPES).optional(),
  inventoryItemId: z.coerce.number().int().positive().optional(),
  purchaseOrderItemId: z.coerce.number().int().positive().optional(),
});
export type SupplyAllocationQuery = z.infer<typeof supplyAllocationQuerySchema>;
