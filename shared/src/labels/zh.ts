/** User-facing Chinese labels. Internal enum keys stay English in APIs and the database. */

export function labelOf(
  map: Record<string, string>,
  key: string | null | undefined,
  fallback = '—',
): string {
  if (key == null || key === '') {
    return fallback;
  }
  return map[key] ?? key;
}

export function parseLabeledValue<T extends string>(
  map: Record<T, string>,
  input: string | null | undefined,
): T | null {
  if (input == null) {
    return null;
  }
  const trimmed = input.trim();
  if ((Object.keys(map) as T[]).includes(trimmed as T)) {
    return trimmed as T;
  }
  const hit = (Object.entries(map) as [T, string][]).find(([, label]) => label === trimmed);
  return hit?.[0] ?? null;
}

export const PERMISSION_MODULE_LABELS: Record<string, string> = {
  customer_map: '客户与机构',
  // slice-06: legacy module kept for compatibility; grants the same sales opportunity access.
  research: '销售机会（兼容）',
  opportunity: '销售机会',
  work: '跟进与待办',
  contract: '合同',
  payment: '回款',
  asset: '设备台账',
  service: '售后',
  dashboard: '经营看板',
  system: '系统管理',
  procurement: '采购管理',
  inventory: '库存管理',
  delivery: '交付发货',
  supply_cost: '采购成本',
};

export const ORGANIZATION_TYPE_LABELS: Record<string, string> = {
  university: '大学',
  research_institute: '研究所',
  academy: '研究院',
  college: '学院',
  department: '系/部门',
  laboratory: '实验室',
  research_group: '课题组',
  station: '台站',
  enterprise: '企业',
  government: '政府机构',
  other: '其他',
};

export const ORGANIZATION_IMPORTANCE_LABELS: Record<string, string> = {
  key: '重点',
  normal: '普通',
  low: '一般',
};

export const OPPORTUNITY_STAGE_LABELS: Record<string, string> = {
  lead: '潜在线索',
  need_confirmed: '需求确认',
  project_formed: '项目形成',
  budget_confirmed: '预算确认',
  solution_proposed: '技术方案',
  spec_aligned: '参数锁定',
  procurement: '采购/招标',
  commercial: '商务确认',
};

export const OPPORTUNITY_STATUS_LABELS: Record<string, string> = {
  open: '进行中',
  on_hold: '已暂停',
  won: '已成交',
  lost: '已失败',
};

export const OPPORTUNITY_LOST_REASON_LABELS: Record<string, string> = {
  no_budget: '没有预算',
  project_cancelled: '项目取消',
  competitor: '被竞品拿走',
  technical_mismatch: '技术不符',
  price: '价格原因',
  relationship: '关系不够',
  timing: '时机不对',
  other: '其他',
};

export const STAKEHOLDER_ROLE_LABELS: Record<string, string> = {
  user: '使用人',
  technical_selector: '技术选型人',
  project_leader: '课题负责人',
  budget_owner: '经费负责人',
  procurement: '采购人员',
  decision_maker: '决策人',
  tender_agent: '招标代理',
  other: '其他',
};

export const INFLUENCE_LEVEL_LABELS: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
  unknown: '未知',
};

export const STAKEHOLDER_ATTITUDE_LABELS: Record<string, string> = {
  supportive: '支持',
  neutral: '中立',
  opposed: '反对',
  unknown: '未知',
};

export const COMPETITOR_STATUS_LABELS: Record<string, string> = {
  active: '跟进中',
  withdrawn: '已退出',
  won: '对方成交',
  lost: '我方领先',
  unknown: '未知',
};

export const ACTIVITY_TYPE_LABELS: Record<string, string> = {
  phone: '电话',
  wechat: '微信',
  email: '邮件',
  visit: '拜访',
  demo: '演示',
  proposal: '方案',
  meeting: '会议',
  tender: '招标',
  contract: '合同',
  delivery: '交付',
  service: '售后',
  note: '备注',
};

export const TASK_PRIORITY_LABELS: Record<string, string> = {
  low: '低',
  normal: '普通',
  high: '高',
  urgent: '紧急',
};

export const TASK_STATUS_LABELS: Record<string, string> = {
  pending: '待办',
  completed: '已完成',
  cancelled: '已取消',
};

export const CONTRACT_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  signed: '已签署',
  performing: '执行中',
  completed: '已完成',
  cancelled: '已作废',
};

export const CONTRACT_PARTY_ROLE_LABELS: Record<string, string> = {
  seller: '销售方',
  buyer: '购买方',
  payer: '付款方',
  invoice_party: '开票方',
  end_user: '实际使用者',
  receiver: '收货方',
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  bank_transfer: '银行转账',
  cash: '现金',
  other: '其他',
};

export const INSTALLMENT_STATUS_LABELS: Record<string, string> = {
  upcoming: '未到期',
  due: '待回款',
  partial: '部分回款',
  paid: '已结清',
  overdue: '已逾期',
};

export const ASSET_LIFECYCLE_LABELS: Record<string, string> = {
  planned: '计划中',
  delivering: '交付中',
  installing: '安装中',
  active: '在用',
  repairing: '维修中',
  idle: '闲置',
  transferred: '已调拨',
  retired: '已退役',
};

export const ASSET_HISTORY_EVENT_LABELS: Record<string, string> = {
  created: '建档',
  delivery: '交付',
  installation: '安装',
  acceptance: '验收',
  transfer: '调拨',
  status_change: '状态变更',
  service_summary: '售后摘要',
  retirement: '退役',
  correction: '更正',
};

export const SERVICE_STATUS_LABELS: Record<string, string> = {
  new: '新建',
  diagnosing: '诊断中',
  waiting_customer: '待客户',
  waiting_part: '待配件',
  scheduled: '已预约',
  in_progress: '处理中',
  resolved: '已解决',
  closed: '已关闭',
  cancelled: '已取消',
};

export const SERVICE_CASE_TYPE_LABELS: Record<string, string> = {
  repair: '维修',
  maintenance: '保养',
  calibration: '校准',
  consumable: '耗材',
  installation: '安装',
  training: '培训',
  inspection: '巡检',
  other: '其他',
};

export function isServiceCaseDone(status: string): boolean {
  return status === 'resolved' || status === 'closed';
}

export function serviceCaseDoneLabel(status: string): string {
  if (status === 'cancelled') return '已取消';
  return isServiceCaseDone(status) ? '已完成' : '未完成';
}

export const CHARGE_TYPE_LABELS: Record<string, string> = {
  warranty: '保修',
  paid: '收费',
  free_service: '免费服务',
  undecided: '未定',
};

export const ENTITY_TYPE_LABELS: Record<string, string> = {
  organization_unit: '机构',
  contact: '联系人',
  research_project: '科研项目',
  procurement_need: '采购需求',
  opportunity: '商机',
  contract: '合同',
  payment_installment: '回款期次',
  payment_receipt: '回款记录',
  asset: '设备',
  service_case: '售后',
  task: '待办',
  activity: '跟进',
  account: '账号',
  product: '产品',
  research_topic: '研究方向',
  system: '系统',
};

const AUDIT_ACTION_VERB_LABELS: Record<string, string> = {
  create: '新建',
  update: '更新',
  patch: '更新',
  archive: '归档',
  restore: '恢复',
  merge: '合并',
  move: '移动',
  sign: '签署',
  start: '开始执行',
  complete: '完成',
  cancel: '取消',
  void: '作废',
  reverse: '冲销更正',
  reopen: '重新打开',
  login: '登录',
  login_failed: '登录失败',
  logout: '退出',
  reset_password: '重置密码',
  change_password: '修改密码',
  permissions: '调整权限',
};

export function auditActionLabel(action: string): string {
  const mapped = {
    'organization.merge': '合并机构',
    'organization.archive': '归档机构',
    'organization.restore': '恢复机构',
    'setup.admin': '初始化管理员',
    'auth.login': '登录成功',
    'auth.login_failed': '登录失败',
    'account.permissions': '调整权限',
    'contract.create': '新建合同',
    'contract.update': '更新合同基本信息',
    'contract.opportunities': '更新关联销售机会',
    'contract.parties': '更新合同方信息',
    'contract.items': '更新合同产品明细',
    'contract.warranty.update': '更新质保信息',
    'contract.shipments': '更新发货信息',
    'contract.sign': '合同签署',
    'contract.sign_with_win': '合同签署并赢单',
    'contract.start_performance': '开始执行合同',
    'contract.complete': '完成合同',
    'contract.complete_override': '提前完成合同',
    'contract.cancel': '作废合同',
    'contract.archive': '归档合同',
    'contract.restore': '恢复合同',
  }[action];
  if (mapped) {
    return mapped;
  }
  const parts = action.split('.');
  const entity = parts[0] ?? action;
  const verb = parts[1];
  const rest = parts.slice(2);
  const entityLabel = ENTITY_TYPE_LABELS[entity] ?? entity;
  const verbLabel = verb ? (AUDIT_ACTION_VERB_LABELS[verb] ?? verb) : '';
  if (!verb) {
    return entityLabel;
  }
  const extra = rest.length > 0 ? `（${rest.join(' ')}）` : '';
  return `${verbLabel}${entityLabel}${extra}`;
}

/** Human-readable titles for timeline / recent-activity feeds (audit keys and collector prefixes). */
const TIMELINE_EVENT_TITLE_PREFIX_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['contract.warranty.update', '更新质保信息'],
  ['contract.sign_with_win', '合同签署并赢单'],
  ['contract.start_performance', '开始执行合同'],
  ['contract.complete_override', '提前完成合同'],
  ['contract.opportunities', '更新关联销售机会'],
  ['contract.parties', '更新合同方信息'],
  ['contract.items', '更新合同产品明细'],
  ['contract.shipments', '更新发货信息'],
  ['contract.created', '新建合同'],
  ['contract.create', '新建合同'],
  ['contract.receipt', '登记回款'],
  ['contract.sign', '合同签署'],
  ['contract.signed', '合同签署'],
  ['contract.update', '更新合同基本信息'],
  ['contract.warranty', '更新质保信息'],
  ['contract.complete', '完成合同'],
  ['contract.cancel', '作废合同'],
  ['contract.archive', '归档合同'],
  ['contract.restore', '恢复合同'],
  ['opportunity.created', '新建销售机会'],
  ['opp.created', '新建销售机会'],
  ['asset.delivery', '设备发货'],
  ['asset.installation', '设备安装'],
  ['asset.acceptance', '设备验收'],
  ['asset.accepted', '设备验收'],
  ['asset.created', '新增设备'],
  ['asset.transfer', '设备调拨'],
  ['asset.retirement', '设备退役'],
  ['asset.status_change', '设备状态变更'],
  ['asset.service_summary', '设备售后摘要'],
  ['asset.correction', '设备信息更正'],
  ['service.created', '新建售后工单'],
  ['service.action', '售后处理记录'],
  ['task.created', '新建待办'],
  ['task.completed', '完成待办'],
  ['task.cancelled', '取消待办'],
  ['stage ', '推进销售阶段'],
];

export function timelineEventTitleLabel(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  const normalized = trimmed.toLowerCase();
  const matched = TIMELINE_EVENT_TITLE_PREFIX_LABELS.find(([prefix]) => normalized.startsWith(prefix));
  const firstToken = trimmed.split(/\s+/)[0] ?? '';
  const baseLabel = matched
    ? matched[1]
    : /^[a-z_]+(?:\.[a-z_]+)+$/i.test(firstToken)
      ? auditActionLabel(firstToken)
      : trimmed;
  const identifier = trimmed.match(/(?:#\d+|RD\d+[A-Z0-9]*|SV\d+)/i)?.[0];
  return identifier ? `${baseLabel} · ${identifier}` : baseLabel;
}

export function formatDisplayValue(value: unknown): string {
  if (value == null) {
    return '空';
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => formatDisplayValue(item)).join('、');
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export const INVENTORY_OWNERSHIP_LABELS: Record<string, string> = {
  company: '公司所有',
  customer: '客户所有',
  supplier: '供应商所有',
};

export const INVENTORY_CUSTODY_STATUS_LABELS: Record<string, string> = {
  company: '公司在库',
  supplier: '供应商处',
  in_transit: '运输在途',
  customer: '客户现场',
  repair_facility: '维修点',
  unknown: '未知',
};

export const INVENTORY_INTENDED_USE_LABELS: Record<string, string> = {
  sale: '待售商品',
  demo: '展示样机',
  internal: '内部自用',
};

export const INVENTORY_QUALITY_STATUS_LABELS: Record<string, string> = {
  pending_inspection: '待检',
  qualified: '合格',
  repair: '待修/维修中',
  unqualified: '不合格',
  scrapped: '报废',
};

export const INVENTORY_MOVEMENT_TYPE_LABELS: Record<string, string> = {
  receipt: '入库',
  issue: '出库交付',
  sales_return: '销售退回',
  purchase_return: '采购退货',
  adjustment: '库存调整',
  reversal: '冲销更正',
};

export const INVENTORY_REFERENCE_TYPE_LABELS: Record<string, string> = {
  goods_receipt: '采购收货',
  delivery_order: '交付发货',
  sales_return: '销售退回',
  purchase_return: '采购退货',
  inventory_adjustment: '库存调整',
  initial_import: '期初入库',
};

export const PURCHASE_ORDER_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  ordered: '已下单',
  closed: '已关闭',
  cancelled: '已取消',
};

export const PURCHASE_LOGISTICS_BATCH_STATUS_LABELS: Record<string, string> = {
  pending: '待发运',
  in_transit: '运输中',
  customs: '清关中',
  arrived: '已送达',
  cancelled: '已取消',
};

export const GOODS_RECEIPT_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  confirmed: '已确认收货',
  reversed: '已冲销',
};

export const GOODS_RECEIPT_QUALITY_STATUS_LABELS: Record<string, string> = {
  pending_inspection: '待检',
  qualified: '合格',
  unqualified: '不合格',
};

export const SUPPLY_ALLOCATION_SOURCE_TYPE_LABELS: Record<string, string> = {
  on_hand_item: '现货设备(实物)',
  on_hand_batch: '现货批次(库存)',
  purchase_item: '采购在途(已订未到)',
};

export const SUPPLY_ALLOCATION_STATUS_LABELS: Record<string, string> = {
  active: '有效锁定',
  released: '已释放',
  consumed: '已出库消耗',
};

export const SUPPLY_ALLOCATION_EVENT_TYPE_LABELS: Record<string, string> = {
  locked: '锁定占用',
  released: '释放占用',
  converted_to_on_hand: '在途转现货',
  reassigned: '重新调拨',
  consumed: '出库核销',
};

export const DELIVERY_ORDER_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  ready: '待发货',
  shipped: '已发货',
  delivered: '已签收',
  cancelled: '已取消',
  reversed: '已冲销',
};

export const SALES_RETURN_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  received: '已退回',
  inspected: '已质检',
  completed: '已完成',
  cancelled: '已取消',
};

export const SALES_RETURN_ACTION_LABELS: Record<string, string> = {
  refulfill: '重新履约',
  cancel_order: '取消订单',
  unsettled: '待定',
};

export const PURCHASE_RETURN_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  shipped: '已发出退货',
  completed: '已完成',
  cancelled: '已取消',
};

export const INVENTORY_ADJUSTMENT_TYPE_LABELS: Record<string, string> = {
  stock_in_opening: '期初入库',
  stock_in_found: '盘盈入库',
  stock_out_loss: '盘亏出库',
  stock_out_scrap: '报废出库',
  quantity_correction: '数量纠偏',
};

export const COST_COMPONENT_TYPE_LABELS: Record<string, string> = {
  purchase_price: '采购采购价',
  freight_insurance: '国际运保费',
  customs_duty: '关税税费',
  customs_clearance: '报关代理费',
  domestic_logistics: '国内物流运费',
  other_direct: '其他直接费用',
};

export const COST_ALLOCATION_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  confirmed: '已生效',
  superseded: '已作废',
};

export const COST_CONFIRMATION_STATUS_LABELS: Record<string, string> = {
  pending: '待补费用',
  estimated: '暂估成本',
  confirmed: '最终确认',
};


