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
  monthly_profit: '月度利润',
  asset: '设备台账',
  service: '售后',
  dashboard: '经营看板',
  system: '系统管理',
  procurement: '采购管理',
  inventory: '库存管理',
  delivery: '发货记录',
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

export const CONTRACT_INVOICE_TYPE_LABELS: Record<string, string> = {
  special: '专票',
  ordinary: '普票',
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
  acquisition_run: '公开信息获客',
  data_export: '数据导出',
  organization_unit: '机构',
  contact: '联系人',
  research_project: '科研项目',
  procurement_need: '采购需求',
  opportunity: '商机',
  contract: '合同',
  contract_item: '合同明细',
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
  delivery_order: '发货单',
  purchase_order: '采购单',
  goods_receipt: '到货单',
  monthly_operating_expense: '月度经营支出',
  inventory_batch: '库存批次',
  inventory_item: '在库实物',
  supply_allocation: '库存占用',
  supplier: '供应商',
  product_supplier: '产品供应商关系',
  session: '登录会话',
  notification: '通知',
  job_run: '任务运行',
  inventory: '库存',
  payment_plan: '回款计划',
  inventory_opening_balance: '期初库存',
  inventory_adjustment: '库存调整',
  inventory_movement: '库存流水',
  organization_alias: '机构别名',
  organization_topic: '机构研究方向关系',
  contact_topic: '联系人研究方向关系',
  contact_affiliation: '任职记录',
  opportunity_product: '商机产品行',
  opportunity_stakeholder: '商机干系人',
  opportunity_competitor: '商机竞品',
  opportunity_stage_history: '商机阶段历史',
  contract_party: '合同方',
  contract_opportunity: '合同商机关联',
  purchase_order_item: '采购明细',
  goods_receipt_item: '收货明细',
  delivery_item: '发货明细',
  delivery_receipt: '签收记录',
  delivery_receipt_item: '签收明细',
  delivery_reversal: '发货冲销记录',
  asset_inventory_item_link: '设备实物绑定',
  asset_history: '设备历史',
  service_action: '售后处理记录',
  service_part: '售后配件',
  service_case_asset: '售后设备关联',
  entity_merge_map: '合并来源映射',
};

const AUDIT_ACTION_VERB_LABELS: Record<string, string> = {
  generate: '生成',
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
  activate: '启用',
  deactivate: '停用',
  remove: '移除',
  revoke: '撤销',
  win: '赢单',
  lose: '丢单',
  hold: '暂停',
  order: '确认下单',
  close: '关闭',
  installation: '登记安装',
  acceptance: '登记验收',
  delivery: '登记交付',
  transfer: '调拨',
  status_change: '变更状态',
  retirement: '报废',
  demote: '取消主任职',
  allocate: '锁定',
  release: '释放',
  correct: '更正',
  resume: '恢复跟进',
  topics: '调整研究方向',
  change_status: '变更状态',
};

export function auditActionLabel(action: string): string {
  const mapped = {
    'acquisition.start': '启动公开信息搜索',
    'acquisition.finish': '记录获客研究结果',
    'acquisition.observe': '保存候选与变化',
    'acquisition.upload': '上传本机获客研究结果',
    'acquisition.schedule': '调整每日获客运行',
    'organization.alias_add': '添加机构别名',
    'organization.alias_remove': '移除机构别名',
    'contact.affiliation_add': '添加任职',
    'contact.affiliation_update': '更新任职',
    'contact.activity_summary': '更新联系人跟进摘要',
    'opportunity.activity_summary': '更新商机跟进摘要',
    'opportunity.products': '更新商机产品方案',
    'opportunity.stakeholders': '更新商机干系人',
    'asset.service_summary': '更新设备售后摘要',
    'asset.warranty.update': '更新设备质保',
    'service_case.assets.update': '调整售后关联设备',
    'service_case.action': '新增售后处理',
    'service_case.action_void': '作废售后处理',
    'inventory.adjusted': '调整库存',
    'inventory.opening_balance_created': '建立期初库存草稿',
    'inventory.opening_balance_confirmed': '确认期初入库',
    'inventory.batch_auto_lock': '按先进先出锁定批次',
    'inventory.batch_auto_allocated': '补充合同批次占用',
    'payment_plan.ensure_default': '生成默认回款计划',
    'payment_plan.replace': '替换回款计划',
    'payment_plan.adjust_due': '调整回款到期日',
    'payment_plan.cancel_installment': '取消回款期次',
    'payment_plan.restore_installment': '恢复回款期次',
    'delivery_order.reversed': '冲销发货记录',
    'delivery_order.cancelled': '取消发货记录',
    'organization.merge': '合并机构',
    'organization.archive': '归档机构',
    'organization.restore': '恢复机构',
    'setup.admin': '初始化管理员',
    'auth.login': '登录成功',
    'auth.login_failed': '登录失败',
    'account.permissions': '调整权限',
    win: '商机赢单',
    lose: '商机丢单',
    hold: '暂停商机',
    'product_supplier.set': '设置产品供应商',
    'notification.create': '生成通知',
    'notification.read': '标记通知已读',
    'notification.unread': '标记通知未读',
    'notification.resolve': '解除通知',
    'cron.trigger': '人工触发定时任务',
    'job_run.start': '开始运行任务',
    'job_run.finish': '结束运行任务',
    'maintenance.cleanup': '清理过期运行数据',
    'session.create': '建立登录会话',
    'session.revoke': '撤销登录会话',
    'contract.create': '新建合同',
    'contract.update': '更新合同基本信息',
    'contract.opportunities': '更新关联销售机会',
    'contract.parties': '更新合同方信息',
    'contract.items': '更新合同产品明细',
    'contract.warranty.update': '更新质保信息',
    'contract.delivery_date.update': '调整约定交货日期',
    'contract.shipments': '更新发货信息',
    'contract.sign': '合同签署',
    'contract.sign_with_win': '合同签署并赢单',
    'contract.start_performance': '开始执行合同',
    'contract.complete': '完成合同',
    'contract.complete_override': '提前完成合同',
    'contract.undo_complete': '撤销合同完成',
    'contract.undo_boundary.initialize': '启用合同撤销完成',
    'contract.cancel': '作废合同',
    'contract.archive': '归档合同',
    'contract.restore': '恢复合同',
    'contract.undo_start_performance': '撤销合同开始执行',
    'contract.undo_cancel': '撤销合同作废',
    'contract.undo_sign': '撤销合同签署',
    'asset.undo_contract_sign': '撤销签署生成设备',
    'payment_installment.undo_contract_sign': '撤销签署生成回款计划',
    'opportunity.undo_contract_sign': '撤销签署推进商机',
    'supply_allocation.restore': '恢复库存占用',
    'monthly_expense.save': '保存月度经营支出',
    'goods_receipt.confirm': '确认到货入库',
    'goods_receipt.create': '新建到货单',
    'goods_receipt.reverse': '撤回收货入库',
    'inventory_batch.quantity_corrected': '更正批次库存数量',
    'delivery_order.created': '新建发货单',
    'delivery_order.received': '确认收货签收',
    'delivery_order.reverse': '冲销发货单',
    'delivery_order.issue_backfilled': '补齐发货出库',
    'asset.generate_from_contract_item': '由合同明细生成设备',
    'asset.patch': '更新设备台账',
    'supply_allocation.released': '释放库存占用',
    'contract.item.product_corrected': '更正合同产品绑定',
    'contract.item.link_product': '关联合同产品',
    'product.created': '新建产品',
    'product.create': '新建产品',
    'contact.create': '新建联系人',
    'contact.update': '更新联系人',
    'inventory_item.correct_serial': '更正设备出厂序列号',
    'payment_receipt.create': '登记回款',
    'payment_receipt.void': '撤回误录到款',
    'payment_receipt.reverse': '冲销回款',
    'opportunity.create': '新建商机',
    'opportunity.update': '更新商机',
    'opportunity.change_stage': '推进销售阶段',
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
  ['contract.delivery_date.update', '调整约定交货日期'],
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
  ['asset.maintenance_create', '添加设备维护计划'],
  ['product.maintenance_config', '配置型号维护标准'],
  ['asset.maintenance_import', '带入型号维护配置'],
  ['asset.maintenance_update', '更新设备维护计划及跟进'],
  ['asset.maintenance_complete', '完成本轮设备维护'],
  ['asset.maintenance_archive', '归档设备维护计划'],
  ['notification.reopen', '恢复维护提醒'],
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
  const matched = TIMELINE_EVENT_TITLE_PREFIX_LABELS.find(([prefix]) =>
    normalized.startsWith(prefix),
  );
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
  sale: '销售商品',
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
  delivery_order: '发货记录',
  sales_return: '销售退回',
  purchase_return: '采购退货',
  inventory_adjustment: '库存调整',
  initial_import: '期初入库',
};

export const INVENTORY_MODE_LABELS: Record<string, string> = {
  serial: '序列号实物',
  batch: '数量批次',
  none: '非库存品',
};

export const OPENING_BALANCE_STATUS_LABELS: Record<string, string> = {
  draft: '待确认',
  confirmed: '已确认',
};

export const PURCHASE_ORDER_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  ordered: '已下单',
  closed: '已关闭',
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

export const DELIVERY_ORDER_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  ready: '待发货',
  shipped: '已发货',
  delivered: '已签收',
  cancelled: '已取消',
  reversed: '已冲销',
};

export const INVENTORY_ADJUSTMENT_TYPE_LABELS: Record<string, string> = {
  stock_in_opening: '期初入库',
  stock_in_found: '盘盈入库',
  stock_out_loss: '盘亏出库',
  stock_out_scrap: '报废出库',
  quantity_correction: '数量纠偏',
};
