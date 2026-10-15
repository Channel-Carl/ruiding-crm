import type { RelationEntityType } from '@ruiding/shared';
import { CONTRACT_RECOGNITION_MONTH_SQL } from '../../lib/profit-math';
import { EFFECTIVE_DELIVERY_ORDER_WHERE } from '../../lib/delivery-sql';

interface EntityDefinition {
  sql: string;
  modules: string[];
  href?: string;
  hub?: boolean;
  leaf?: boolean;
  admin?: boolean;
}
// SQL identifiers and projections below are a closed, server-owned allowlist.
function entity(
  table: string,
  label: string,
  modules: string[],
  options: {
    status?: string;
    history?: string;
    href?: string;
    hub?: boolean;
    leaf?: boolean;
    joins?: string;
    admin?: boolean;
    recipient?: string;
  } = {},
): EntityDefinition {
  return {
    ...options,
    modules,
    sql: `SELECT r.id, ${label} AS label, ${options.status ?? "''"} AS status,
      CASE WHEN ${options.history ?? '0'} THEN 1 ELSE 0 END AS history,
      ${options.recipient ?? 'NULL'} AS recipient_id FROM ${table} r ${options.joins ?? ''}`,
  };
}
const archived = 'r.archived_at IS NOT NULL';
const contractHistory = "c.archived_at IS NOT NULL OR c.status = 'cancelled'";
export const ENTITIES: Record<RelationEntityType, EntityDefinition> = {
  organization_unit: entity('organization_unit', 'r.name', ['customer_map'], {
    history: archived,
    hub: true,
    href: '/customer-map?id={id}',
  }),
  contact: entity('contact', 'r.name', ['customer_map'], {
    history: archived,
    hub: true,
    href: '/contacts?contactId={id}',
  }),
  research_topic: entity('research_topic', 'r.name', [], {
    history: 'r.is_active = 0',
    hub: true,
    href: '/system/topics',
  }),
  opportunity: entity('opportunity', 'r.title', ['opportunity', 'research'], {
    status: 'r.status',
    history: archived,
    href: '/opportunities/{id}',
  }),
  contract: entity('contract', "r.contract_no || ' · ' || r.title", ['contract'], {
    status: 'r.status',
    history: `${archived} OR r.status = 'cancelled'`,
    href: '/contracts/{id}',
  }),
  contract_item: entity(
    'contract_item',
    "'明细 ' || r.seq_no || ' · ' || r.brand_snapshot || ' ' || r.model_snapshot || ' · ' || r.description",
    ['contract'],
    { joins: 'JOIN contract c ON c.id = r.contract_id', history: contractHistory },
  ),
  payment_installment: entity('payment_installment', 'r.name', ['payment'], {
    history: 'r.cancelled_at IS NOT NULL',
  }),
  payment_receipt: entity(
    'payment_receipt',
    "r.received_date || ' · 到款 #' || r.id",
    ['payment'],
    { history: 'r.voided_at IS NOT NULL OR r.reversal_of_receipt_id IS NOT NULL' },
  ),
  product: entity(
    'product',
    "r.brand || ' ' || r.model || CASE WHEN r.specification <> '' THEN ' · ' || r.specification ELSE '' END || ' · ' || r.name",
    [],
    { history: 'r.is_active = 0', hub: true, href: '/system/products' },
  ),
  supplier: entity('supplier', 'r.name', ['procurement'], {
    history: `${archived} OR r.is_active = 0`,
    hub: true,
    href: '/suppliers/{id}',
  }),
  purchase_order: entity('purchase_order', 'r.order_no', ['procurement'], {
    history: `${archived} OR r.status = 'cancelled'`,
    status: 'r.status',
    href: '/purchase-orders/{id}',
  }),
  purchase_order_item: entity(
    'purchase_order_item',
    "'采购明细 #' || r.id || ' · ' || p.brand || ' ' || p.model",
    ['procurement'],
    {
      joins:
        'JOIN product p ON p.id = r.product_id JOIN purchase_order po ON po.id = r.purchase_order_id',
      history: "po.archived_at IS NOT NULL OR po.status = 'cancelled'",
    },
  ),
  goods_receipt: entity('goods_receipt', 'r.receipt_no', ['procurement'], {
    status: 'r.status',
    history: "r.status = 'reversed'",
  }),
  inventory_item: entity(
    'inventory_item',
    "r.brand || ' ' || r.model || ' · SN ' || r.serial_no",
    ['inventory'],
    { history: archived, status: 'r.custody_status', href: '/inventory/items/{id}' },
  ),
  inventory_batch: entity('inventory_batch', 'r.batch_no', ['inventory'], {
    status: 'r.custody_status',
  }),
  inventory_movement: entity(
    'inventory_movement',
    "'库存流水 #' || r.id || ' · ' || r.movement_type",
    ['inventory'],
    {
      leaf: true,
      history: `r.movement_type = 'reversal'
      OR (r.reference_type = 'delivery_order' AND EXISTS (SELECT 1 FROM delivery_order do
        WHERE do.id = r.reference_id AND NOT (${EFFECTIVE_DELIVERY_ORDER_WHERE})))
      OR (r.reference_type = 'goods_receipt' AND EXISTS (SELECT 1 FROM goods_receipt gr
        WHERE gr.id = r.reference_id AND gr.status = 'reversed'))`,
    },
  ),
  inventory_adjustment: entity('inventory_adjustment', 'r.adjustment_no', ['inventory']),
  inventory_opening_balance: entity(
    'inventory_opening_balance',
    "'期初登记 #' || r.id",
    ['inventory'],
    { status: 'r.status' },
  ),
  delivery_order: entity('delivery_order', 'r.delivery_no', ['delivery'], {
    status: 'r.status',
    history: `${archived} OR r.status IN ('cancelled','reversed')`,
    href: '/deliveries/{id}',
  }),
  delivery_item: entity('delivery_item', "'交付明细 #' || r.id", ['delivery'], {
    joins: 'JOIN delivery_order d ON d.id = r.delivery_order_id',
    history: "d.archived_at IS NOT NULL OR d.status IN ('cancelled','reversed')",
  }),
  delivery_receipt: entity(
    'delivery_receipt',
    "'签收 #' || r.id || ' · ' || r.receipt_date",
    ['delivery'],
    { leaf: true },
  ),
  asset: entity(
    'asset',
    "r.brand || ' ' || r.model || COALESCE(' · SN ' || r.serial_no,'')",
    ['asset'],
    { history: archived, status: 'r.lifecycle_status', href: '/assets/{id}' },
  ),
  service_case: entity('service_case', "r.case_no || ' · ' || r.subject", ['service'], {
    history: `${archived} OR r.status = 'cancelled'`,
    status: 'r.status',
    href: '/service-cases/{id}',
  }),
  service_action: entity(
    'service_action',
    "'处理记录 #' || r.id || ' · ' || r.action_type",
    ['service'],
    { history: 'r.voided_at IS NOT NULL', leaf: true },
  ),
  service_part: entity('service_part', 'r.part_name', ['service'], { leaf: true }),
  activity: entity('activity', 'r.subject', ['work'], {
    history: archived,
    leaf: true,
    href: '/workbench?tab=activities&activityId={id}',
  }),
  task: entity('task', 'r.title', ['work'], {
    history: `${archived} OR r.status = 'cancelled'`,
    status: 'r.status',
    leaf: true,
    href: '/workbench?tab=tasks&taskId={id}',
  }),
  monthly_profit: {
    modules: ['monthly_profit'],
    hub: true,
    href: '/monthly-profit?month={id}',
    sql: `SELECT month AS id, month || ' 月经营利润' AS label, '' AS status, 0 AS history, NULL AS recipient_id FROM (SELECT expense_month AS month FROM monthly_operating_expense UNION SELECT ${CONTRACT_RECOGNITION_MONTH_SQL} AS month FROM contract c WHERE c.status IN ('signed','performing','completed') AND c.archived_at IS NULL)`,
  },
  notification: entity('notification', 'r.title', [], {
    recipient: 'r.recipient_account_id',
    leaf: true,
    href: '/notifications',
  }),
  audit_log: entity('audit_log', "r.action || ' · #' || r.id", [], {
    admin: true,
    leaf: true,
    href: '/system/audit',
  }),
  asset_history: entity('asset_history', "r.event_date || ' · ' || r.event_type", ['asset'], {
    history: '1',
    leaf: true,
  }),
  opportunity_stage_history: entity(
    'opportunity_stage_history',
    "'商机阶段记录 #' || r.id",
    ['opportunity', 'research'],
    { history: '1', leaf: true },
  ),
  inventory_item_serial_history: entity(
    'inventory_item_serial_history',
    "r.previous_serial_no || ' → ' || r.new_serial_no",
    ['inventory'],
    { history: '1', leaf: true },
  ),
  delivery_reversal: entity('delivery_reversal', "'发货冲销 #' || r.id", ['delivery'], {
    history: '1',
    leaf: true,
  }),
};

export interface LinkDefinition {
  source: RelationEntityType;
  target: RelationEntityType;
  sql: string;
  buyer?: boolean;
}
export const LINKS: LinkDefinition[] = [];
function link(
  source: RelationEntityType,
  target: RelationEntityType,
  table: string,
  from: string,
  to: string,
  label: string,
  options: {
    history?: string;
    where?: string;
    joins?: string;
    buyer?: boolean;
    identity?: string;
    evidence?: string;
  } = {},
) {
  LINKS.push({
    source,
    target,
    buyer: options.buyer,
    sql: `SELECT ${from} AS source_id, ${to} AS target_id,
    CAST(${options.identity ?? 'r.id'} AS TEXT) AS relation_id, ${label} AS label,
    CASE WHEN ${options.history ?? '0'} THEN 1 ELSE 0 END AS history,
    '${options.evidence ?? table}' AS evidence FROM ${table} r ${options.joins ?? ''}
    WHERE ${from} IS NOT NULL AND ${to} IS NOT NULL ${options.where ? `AND (${options.where})` : ''}`,
  });
}
function ref(
  source: RelationEntityType,
  column: string,
  target: RelationEntityType,
  label: string,
  history?: string,
) {
  link(source, target, source, 'r.id', `r.${column}`, `'${label}'`, {
    history,
    evidence: `${source}.${column}`,
  });
}
ref('organization_unit', 'parent_id', 'organization_unit', '直属上级');
link(
  'contact',
  'organization_unit',
  'contact_affiliation',
  'r.contact_id',
  'r.organization_unit_id',
  "CASE WHEN r.is_primary = 1 THEN '主要任职' ELSE '任职' END",
  { history: 'r.end_date IS NOT NULL' },
);
ref('research_topic', 'parent_id', 'research_topic', '上级方向');
for (const [type, table, column] of [
  ['organization_unit', 'organization_topic', 'organization_unit_id'],
  ['contact', 'contact_topic', 'contact_id'],
] as const) {
  link(type, 'research_topic', table, `r.${column}`, 'r.research_topic_id', "'研究方向'", {
    identity: `r.${column} || ':' || r.research_topic_id`,
  });
}
ref('opportunity', 'organization_unit_id', 'organization_unit', '所属机构');
ref('opportunity', 'primary_contact_id', 'contact', '主联系人');
ref('opportunity', 'previous_opportunity_id', 'opportunity', '前序商机');
link(
  'opportunity',
  'contact',
  'opportunity_stakeholder',
  'r.opportunity_id',
  'r.contact_id',
  "CASE r.role WHEN 'user' THEN '使用人' WHEN 'technical_selector' THEN '技术选型' WHEN 'project_leader' THEN '项目负责人' WHEN 'budget_owner' THEN '经费负责人' WHEN 'procurement' THEN '采购人' WHEN 'decision_maker' THEN '决策人' WHEN 'tender_agent' THEN '招标代理' ELSE '参与人' END",
  { identity: "r.opportunity_id || ':' || r.contact_id || ':' || r.role" },
);
link(
  'opportunity',
  'product',
  'opportunity_product',
  'r.opportunity_id',
  'r.product_id',
  "'意向产品'",
);
link(
  'contract',
  'opportunity',
  'contract_opportunity',
  'r.contract_id',
  'r.opportunity_id',
  "'关联合同商机'",
  { identity: "r.contract_id || ':' || r.opportunity_id" },
);
const roles =
  "CASE r.role WHEN 'seller' THEN '卖方' WHEN 'buyer' THEN '买方' WHEN 'payer' THEN '付款方' WHEN 'invoice_party' THEN '开票方' WHEN 'end_user' THEN '实际使用方' WHEN 'receiver' THEN '收货方' END";
link(
  'contract',
  'organization_unit',
  'contract_party',
  'r.contract_id',
  'r.organization_unit_id',
  roles,
  { where: "r.role <> 'buyer'" },
);
link(
  'contract',
  'organization_unit',
  'contract_party',
  'r.contract_id',
  'r.organization_unit_id',
  roles,
  { where: "r.role = 'buyer'", buyer: true },
);
ref('contract_item', 'contract_id', 'contract', '所属合同');
ref('contract_item', 'product_id', 'product', '产品主档');
ref('payment_installment', 'contract_id', 'contract', '所属合同');
ref('payment_receipt', 'payment_installment_id', 'payment_installment', '所属回款期次');
ref('payment_receipt', 'reversal_of_receipt_id', 'payment_receipt', '原到款记录', '1');
ref('supplier', 'organization_unit_id', 'organization_unit', '对应机构');
link('supplier', 'product', 'product_supplier', 'r.supplier_id', 'r.product_id', "'供货关系'");
ref('purchase_order', 'supplier_id', 'supplier', '采购供应商');
ref('purchase_order', 'direct_contract_id', 'contract', '直发合同');
ref('purchase_order_item', 'purchase_order_id', 'purchase_order', '所属采购单');
ref('purchase_order_item', 'product_id', 'product', '采购产品');
ref('goods_receipt', 'purchase_order_id', 'purchase_order', '采购收货');
link(
  'goods_receipt',
  'purchase_order_item',
  'goods_receipt_item',
  'r.goods_receipt_id',
  'r.purchase_order_item_id',
  "'收货对应明细'",
);
for (const type of ['inventory_item', 'inventory_batch'] as const) {
  ref(type, 'product_id', 'product', '库存产品');
  ref(type, 'supplier_id', 'supplier', '库存供应商');
  link(type, 'goods_receipt', type, 'r.id', 'gri.goods_receipt_id', "'首次收货来源'", {
    joins: 'JOIN goods_receipt_item gri ON gri.id = r.receipt_item_id',
  });
  const column = `${type}_id`;
  link(type, 'goods_receipt', 'inventory_movement', `r.${column}`, 'r.reference_id', "'收货入库'", {
    where: "r.reference_type = 'goods_receipt' AND r.movement_type = 'receipt'",
  });
  link(
    type,
    'delivery_order',
    'inventory_movement',
    `r.${column}`,
    'r.reference_id',
    "CASE WHEN r.movement_type = 'issue' THEN '实际出库' ELSE '出库冲销历史' END",
    {
      where:
        "r.reference_type = 'delivery_order' AND r.movement_type IN ('issue','reversal','adjustment')",
      history: "r.movement_type <> 'issue'",
    },
  );
  link(
    type,
    'contract_item',
    'supply_allocation',
    `r.${column}`,
    'r.contract_item_id',
    "CASE r.status WHEN 'active' THEN '当前占用' WHEN 'consumed' THEN '已消耗占用' ELSE '已释放占用' END",
    { history: "r.status <> 'active'" },
  );
  link(
    type,
    'inventory_opening_balance',
    'inventory_movement',
    `r.${column}`,
    'r.reference_id',
    "'期初入库'",
    { where: "r.reference_type = 'initial_import'" },
  );
  ref('inventory_movement', column, type, '变动库存');
  ref('inventory_adjustment', column, type, '调整库存');
}
ref('inventory_opening_balance', 'product_id', 'product', '期初产品');
ref('delivery_order', 'contract_id', 'contract', '履约合同');
ref('delivery_order', 'direct_purchase_order_id', 'purchase_order', '厂家直发采购');
ref('delivery_item', 'delivery_order_id', 'delivery_order', '所属发货单');
ref('delivery_item', 'contract_item_id', 'contract_item', '合同交付明细');
ref('delivery_item', 'inventory_item_id', 'inventory_item', '交付实物');
ref('delivery_item', 'target_asset_id', 'asset', '交付设备');
ref('delivery_receipt', 'delivery_order_id', 'delivery_order', '签收发货单');
link(
  'delivery_receipt',
  'delivery_item',
  'delivery_receipt_item',
  'r.delivery_receipt_id',
  'r.delivery_item_id',
  "'签收明细'",
);
link(
  'asset',
  'inventory_item',
  'asset_inventory_item_link',
  'r.asset_id',
  'r.inventory_item_id',
  "CASE WHEN r.is_active = 1 THEN '实物绑定' ELSE '历史绑定' END",
  { history: 'r.is_active = 0' },
);
ref('asset', 'contract_item_id', 'contract_item', '来源合同明细');
ref('asset', 'product_id', 'product', '设备产品');
ref('asset', 'owner_organization_unit_id', 'organization_unit', '所有者');
ref('asset', 'installed_organization_unit_id', 'organization_unit', '安装使用机构');
ref('asset', 'custodian_contact_id', 'contact', '保管人');
link(
  'service_case',
  'asset',
  'service_case_asset',
  'r.service_case_id',
  'r.asset_id',
  "'服务设备'",
  { identity: "r.service_case_id || ':' || r.asset_id" },
);
ref('service_case', 'reported_by_contact_id', 'contact', '报修人');
ref('service_case', 'related_case_id', 'service_case', '相关工单');
ref('service_action', 'service_case_id', 'service_case', '所属售后');
ref('service_part', 'service_case_id', 'service_case', '售后配件');
ref('service_part', 'product_id', 'product', '配件产品');
for (const type of ['activity', 'task'] as const) {
  ref(type, 'organization_unit_id', 'organization_unit', '关联机构');
  ref(type, 'contact_id', 'contact', '关联联系人');
  ref(type, 'opportunity_id', 'opportunity', '关联商机');
}
ref('task', 'service_case_id', 'service_case', '售后待办');
ref('task', 'source_activity_id', 'activity', '来源跟进');
ref('task', 'parent_task_id', 'task', '父任务');
ref('asset_history', 'asset_id', 'asset', '设备历史');
ref('asset_history', 'from_organization_unit_id', 'organization_unit', '原机构');
ref('asset_history', 'to_organization_unit_id', 'organization_unit', '转入机构');
ref('opportunity_stage_history', 'opportunity_id', 'opportunity', '商机阶段历史');
ref('inventory_item_serial_history', 'inventory_item_id', 'inventory_item', '序列号更正历史');
ref('delivery_reversal', 'delivery_order_id', 'delivery_order', '发货冲销记录');
link(
  'contract',
  'monthly_profit',
  'contract',
  'r.id',
  CONTRACT_RECOGNITION_MONTH_SQL.replaceAll('c.', 'r.'),
  "'合同号归属月份'",
  { where: "r.status IN ('signed','performing','completed') AND r.archived_at IS NULL" },
);
for (const type of [
  'asset',
  'payment_installment',
  'task',
  'opportunity',
  'service_case',
] as const) {
  link('notification', type, 'notification', 'r.id', 'r.entity_id', "'提醒对象'", {
    where: `r.entity_type = '${type}'`,
  });
}
for (const [type, reference] of [
  ['goods_receipt', 'goods_receipt'],
  ['delivery_order', 'delivery_order'],
  ['inventory_adjustment', 'inventory_adjustment'],
  ['inventory_opening_balance', 'initial_import'],
] as const) {
  link(
    'inventory_movement',
    type,
    'inventory_movement',
    'r.id',
    'r.reference_id',
    "'流水来源单据'",
    { where: `r.reference_type = '${reference}'` },
  );
}
for (const type of Object.keys(ENTITIES) as RelationEntityType[]) {
  if (['audit_log', 'monthly_profit', 'notification'].includes(type)) continue;
  link('audit_log', type, 'audit_log', 'r.id', 'r.entity_id', "'对象操作记录'", {
    where: `r.entity_type = '${type}'`,
  });
}
