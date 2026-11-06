import { z } from 'zod';

const quantity = z.number().int().nonnegative();
const money = z.number().int().nonnegative().safe().nullable();

export const inventoryBacklogQuerySchema = z.object({
  salesWindowMonths: z.coerce.number().int().min(1).max(36).default(6),
  overdueAllocationDays: z.coerce.number().int().min(1).max(365).default(60),
});
export type InventoryBacklogQuery = z.infer<typeof inventoryBacklogQuerySchema>;

export const inventoryBacklogAllocationSchema = z.object({
  id: z.number().int().positive(),
  contractItemId: z.number().int().positive(),
  contractId: z.number().int().positive(),
  contractNo: z.string(),
  allocatedQuantity: quantity,
  allocatedAt: z.string(),
  longLocked: z.boolean(),
  validDemand: z.boolean(),
});
export type InventoryBacklogAllocation = z.infer<typeof inventoryBacklogAllocationSchema>;

export const inventoryBacklogDetailSchema = z.object({
  kind: z.enum(['serial', 'batch']),
  id: z.number().int().positive(),
  referenceNo: z.string(),
  inboundDate: z.string(),
  agingDays: quantity.nullable(),
  onHandQuantity: quantity,
  availableQuantity: quantity,
  allocatedQuantity: quantity,
  longLockedQuantity: quantity,
  unitCostCents: money,
  issues: z.array(z.string()),
  allocations: z.array(inventoryBacklogAllocationSchema),
});
export type InventoryBacklogDetail = z.infer<typeof inventoryBacklogDetailSchema>;

export const inventoryBacklogDemandSchema = z.object({
  contractItemId: z.number().int().positive(),
  contractId: z.number().int().positive(),
  contractNo: z.string(),
  pendingQuantity: quantity,
  allocatedQuantity: quantity,
  unallocatedQuantity: quantity.nullable(),
  requiredDeliveryDate: z.string().nullable(),
  overdue: z.boolean().nullable(),
});

export const inventoryBacklogFactItemSchema = z.object({
  productId: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  specification: z.string().nullable(),
  inventoryMode: z.enum(['serial', 'batch']),
  onHandQuantity: quantity,
  availableQuantity: quantity,
  allocatedQuantity: quantity,
  effectiveAllocatedQuantity: quantity.nullable(),
  unallocatedDemandQuantity: quantity.nullable(),
  potentialCoveredQuantity: quantity.nullable(),
  unsupportedAvailableQuantity: quantity.nullable(),
  longLockedQuantity: quantity,
  longLockedContractCount: quantity,
  knownAvailableValueCents: money,
  knownLongLockedValueCents: money,
  unknownLongLockedCostQuantity: quantity,
  longLockedCostComplete: z.boolean(),
  unknownCostQuantity: quantity,
  costComplete: z.boolean(),
  longestAgingDays: quantity,
  earliestInboundDate: z.string().nullable(),
  earliestAllocatedDate: z.string().nullable(),
  recentShippedQuantity: quantity,
  activeContractPendingQuantity: quantity,
  overduePendingQuantity: quantity,
  missingDeliveryDateQuantity: quantity,
  futureDeliveryQuantity: quantity,
  issues: z.array(z.string()),
  demands: z.array(inventoryBacklogDemandSchema),
  details: z.array(inventoryBacklogDetailSchema),
});
export type InventoryBacklogFactItem = z.infer<typeof inventoryBacklogFactItemSchema>;

export const inventoryBacklogSummarySchema = z.object({
  asOfDate: z.string(),
  salesWindowMonths: z.number().int().min(1).max(36),
  overdueAllocationDays: z.number().int().min(1).max(365),
  totalSKUCount: quantity,
  totalKnownAvailableValueCents: money,
  costComplete: z.boolean(),
  longLockedContractCount: quantity,
  overdueContractCount: quantity,
});
export type InventoryBacklogSummary = z.infer<typeof inventoryBacklogSummarySchema>;

export const inventoryBacklogTargetBasisSchema = z.object({
  minAgingDays: quantity,
  requireZeroShipment: z.boolean(),
  requireNoUnallocatedDemand: z.boolean(),
  minKnownValueCents: quantity,
  valueBasis: z.literal('aged_free_stock'),
});

export const inventoryBacklogResponseSchema = z.object({
  summary: inventoryBacklogSummarySchema,
  systemTargets: z
    .object({
      salesWindowMonths: quantity,
      selectionBasis: inventoryBacklogTargetBasisSchema,
      productIds: z.array(z.number().int().positive()),
    })
    .nullable(),
  items: z.array(inventoryBacklogFactItemSchema),
});
export type InventoryBacklogResponse = z.infer<typeof inventoryBacklogResponseSchema>;

export const inventoryBacklogTargetsResponseSchema = z.object({
  asOfDate: z.string(),
  salesWindowMonths: z.number().int().min(1).max(36),
  selectionBasis: inventoryBacklogTargetBasisSchema,
  items: z.array(
    z.object({
      productId: z.number().int().positive(),
      brand: z.string(),
      model: z.string(),
      specification: z.string().nullable(),
      availableQuantity: quantity,
      agedAvailableQuantity: quantity,
      longestAgingDays: quantity,
      knownValueCents: money,
      costComplete: z.boolean(),
      recommendedKeyword: z.string(),
    }),
  ),
});
export type InventoryBacklogTargetsResponse = z.infer<typeof inventoryBacklogTargetsResponseSchema>;
