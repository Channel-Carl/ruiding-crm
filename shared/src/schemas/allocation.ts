import { z } from 'zod';
import { SUPPLY_ALLOCATION_SOURCE_TYPES, SUPPLY_ALLOCATION_STATUSES } from '../enums/allocation';

export const verifyFulfillmentBaselineSchema = z.object({
  historicalFulfilledQuantity: z.number().int().min(0, '历史履约数量不能为负数'),
  evidenceNotes: z.string().trim().min(1, '请输入核对证据说明'),
});
export type VerifyFulfillmentBaselineInput = z.infer<typeof verifyFulfillmentBaselineSchema>;

export const createSupplyAllocationSchema = z
  .object({
    contractItemId: z.number().int().positive(),
    allocationSourceType: z.enum(SUPPLY_ALLOCATION_SOURCE_TYPES),
    inventoryItemId: z.number().int().positive().nullable().optional(),
    inventoryBatchId: z.number().int().positive().nullable().optional(),
    purchaseOrderItemId: z.number().int().positive().nullable().optional(),
    allocatedQuantity: z.number().int().positive('分配数量必须大于0'),
  })
  .superRefine((value, ctx) => {
    const selectedSources = [
      value.inventoryItemId,
      value.inventoryBatchId,
      value.purchaseOrderItemId,
    ].filter((id) => id != null);
    if (selectedSources.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['allocationSourceType'],
        message: '现货实物、现货批次和采购明细必须且只能指定一种来源',
      });
      return;
    }

    const matchesType =
      (value.allocationSourceType === 'on_hand_item' && value.inventoryItemId != null) ||
      (value.allocationSourceType === 'on_hand_batch' && value.inventoryBatchId != null) ||
      (value.allocationSourceType === 'purchase_item' && value.purchaseOrderItemId != null);
    if (!matchesType) {
      ctx.addIssue({
        code: 'custom',
        path: ['allocationSourceType'],
        message: '来源类型与指定的货物身份不一致',
      });
    }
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
