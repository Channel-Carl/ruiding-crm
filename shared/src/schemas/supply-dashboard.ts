import { z } from 'zod';

export const supplyChainDashboardSummarySchema = z.object({
  demandSummary: z.object({
    totalContractDemand: z.number(),
    totalGapQuantity: z.number(),
    contractsWithGap: z.number(),
  }),
  procurementSummary: z.object({
    activePoCount: z.number(),
    inTransitBatchCount: z.number(),
    deliveryRiskCount: z.number(),
  }),
  inventorySummary: z.object({
    totalSerialItems: z.number(),
    qualifiedItems: z.number(),
    pendingInspectionItems: z.number(),
    scrapItems: z.number(),
    totalBatches: z.number(),
  }),
  deliverySummary: z.object({
    pendingDispatchCount: z.number(),
    inTransitDeliveryCount: z.number(),
    deliveredCount: z.number(),
  }),
  costSummary: z.object({
    unconfirmedItemCount: z.number(),
    confirmedItemCount: z.number(),
    unallocatedComponentCount: z.number(),
  }),
  riskItems: z.array(
    z.object({
      id: z.string(),
      type: z.enum(['gap', 'logistics_delay', 'inspection_pending', 'unconfirmed_cost']),
      title: z.string(),
      count: z.number(),
      severity: z.enum(['high', 'medium', 'low']),
      linkUrl: z.string(),
      description: z.string(),
    }),
  ),
});

export type SupplyChainDashboardSummary = z.infer<typeof supplyChainDashboardSummarySchema>;
