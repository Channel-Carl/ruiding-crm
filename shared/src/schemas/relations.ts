import { z } from 'zod';

export const RELATION_ENTITY_LABELS = {
  organization_unit: '机构',
  contact: '联系人',
  research_topic: '研究方向',
  opportunity: '商机',
  contract: '合同',
  contract_item: '合同明细',
  payment_installment: '回款期次',
  payment_receipt: '到款记录',
  product: '产品',
  supplier: '供应商',
  purchase_order: '采购单',
  purchase_order_item: '采购明细',
  goods_receipt: '收货单',
  inventory_item: '库存实物',
  inventory_batch: '库存批次',
  inventory_movement: '库存流水',
  inventory_adjustment: '库存调整',
  inventory_opening_balance: '期初库存',
  delivery_order: '发货单',
  delivery_item: '发货明细',
  delivery_receipt: '签收记录',
  asset: '客户设备',
  service_case: '售后工单',
  service_action: '售后处理',
  service_part: '售后配件',
  activity: '跟进记录',
  task: '待办',
  monthly_profit: '月度利润',
  notification: '我的通知',
  audit_log: '操作记录',
  asset_history: '设备历史',
  opportunity_stage_history: '商机阶段历史',
  inventory_item_serial_history: '序列号历史',
  delivery_reversal: '发货冲销记录',
} as const;
export type RelationEntityType = keyof typeof RELATION_ENTITY_LABELS;
export const RELATION_ENTITY_TYPES = Object.keys(RELATION_ENTITY_LABELS) as [
  RelationEntityType,
  ...RelationEntityType[],
];
export const relationQuerySchema = z
  .object({
    type: z.enum(RELATION_ENTITY_TYPES),
    id: z.string().min(1).max(30),
    history: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    scope: z.enum(['chain', 'neighbors']).default('chain'),
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .superRefine((v, ctx) => {
    const valid =
      v.type === 'monthly_profit'
        ? /^\d{4}-(0[1-9]|1[0-2])$/.test(v.id)
        : /^[1-9]\d*$/.test(v.id) && Number.isSafeInteger(Number(v.id));
    if (!valid) ctx.addIssue({ code: 'custom', path: ['id'], message: '业务对象编号无效' });
  });
export type RelationQuery = z.infer<typeof relationQuerySchema>;
export interface RelationNode {
  key: string;
  type: RelationEntityType;
  id: string;
  label: string;
  status: string;
  history: boolean;
  href: string | null;
}
export interface RelationEdge {
  key: string;
  source: string;
  target: string;
  label: string;
  history: boolean;
  evidence: string;
}
export interface RelationGraph {
  root: string;
  nodes: RelationNode[];
  edges: RelationEdge[];
  more: { key: string; page: number }[];
  includeHistory: boolean;
}
