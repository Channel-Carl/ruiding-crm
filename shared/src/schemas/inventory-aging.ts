import { z } from 'zod';

export const inventoryBacklogQuerySchema = z.object({
  salesWindowMonths: z.coerce.number().int().min(1).max(36).default(6),
  overdueAllocationDays: z.coerce.number().int().min(1).max(365).default(60),
});

export type InventoryBacklogQuery = z.infer<typeof inventoryBacklogQuerySchema>;

export const inventoryBacklogAllocationSchema = z.object({
  contractId: z.number().int().positive(),
  contractNo: z.string(),
  allocatedQuantity: z.number().int().nonnegative(),
  allocatedAt: z.string(),
  overdue: z.boolean(),
});

export type InventoryBacklogAllocation = z.infer<typeof inventoryBacklogAllocationSchema>;

export const inventoryBacklogDetailSchema = z.object({
  kind: z.enum(['serial', 'batch']),
  id: z.number().int().positive(),
  referenceNo: z.string(),
  inboundDate: z.string(),
  agingDays: z.number().int().nonnegative(),
  availableQuantity: z.number().int().nonnegative(),
  allocatedQuantity: z.number().int().nonnegative(),
  overdueAllocatedQuantity: z.number().int().nonnegative(),
  unitCostCents: z.number().int().nonnegative().nullable(),
  allocations: z.array(inventoryBacklogAllocationSchema),
});

export type InventoryBacklogDetail = z.infer<typeof inventoryBacklogDetailSchema>;

export const inventoryBacklogFactItemSchema = z.object({
  productId: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  specification: z.string().nullable(),
  inventoryMode: z.enum(['serial', 'batch']),
  availableQuantity: z.number().int().nonnegative(),
  allocatedQuantity: z.number().int().nonnegative(),
  overdueAllocatedQuantity: z.number().int().nonnegative(),
  overdueAllocatedContractCount: z.number().int().nonnegative(),
  knownAvailableValueCents: z.number().int().nonnegative().nullable(),
  knownOverdueAllocatedValueCents: z.number().int().nonnegative().nullable(),
  unknownCostQuantity: z.number().int().nonnegative(),
  costComplete: z.boolean(),
  longestAgingDays: z.number().int().nonnegative(),
  earliestInboundDate: z.string().nullable(),
  earliestAllocatedDate: z.string().nullable(),
  recentShippedQuantity: z.number().int().nonnegative(),
  activeContractPendingQuantity: z.number().int().nonnegative(),
  details: z.array(inventoryBacklogDetailSchema),
});

export type InventoryBacklogFactItem = z.infer<typeof inventoryBacklogFactItemSchema>;

export const inventoryBacklogSummarySchema = z.object({
  salesWindowMonths: z.number().int().min(1).max(36),
  overdueAllocationDays: z.number().int().min(1).max(365),
  totalSKUCount: z.number().int().nonnegative(),
  totalKnownAvailableValueCents: z.number().int().nonnegative().nullable(),
  costComplete: z.boolean(),
});

export type InventoryBacklogSummary = z.infer<typeof inventoryBacklogSummarySchema>;

export const inventoryBacklogResponseSchema = z.object({
  summary: inventoryBacklogSummarySchema,
  items: z.array(inventoryBacklogFactItemSchema),
});

export type InventoryBacklogResponse = z.infer<typeof inventoryBacklogResponseSchema>;

export const inventoryBacklogTargetsResponseSchema = z.object({
  asOfDate: z.string(),
  salesWindowMonths: z.number().int().min(1).max(36),
  selectionBasis: z.object({
    minAgingDays: z.number().int().nonnegative(),
    requireZeroShipment: z.boolean(),
    requireNoPendingContract: z.boolean(),
    minKnownValueCents: z.number().int().nonnegative(),
  }),
  items: z.array(
    z.object({
      productId: z.number().int().positive(),
      brand: z.string(),
      model: z.string(),
      specification: z.string().nullable(),
      availableQuantity: z.number().int().nonnegative(),
      longestAgingDays: z.number().int().nonnegative(),
      knownValueCents: z.number().int().nonnegative().nullable(),
      recommendedKeyword: z.string(),
    }),
  ),
});

export type InventoryBacklogTargetsResponse = z.infer<typeof inventoryBacklogTargetsResponseSchema>;
