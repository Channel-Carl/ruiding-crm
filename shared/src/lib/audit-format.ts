import {
  labelOf,
  auditActionLabel,
  ENTITY_TYPE_LABELS,
  OPPORTUNITY_STAGE_LABELS,
  OPPORTUNITY_STATUS_LABELS,
  CONTRACT_STATUS_LABELS,
  SERVICE_STATUS_LABELS,
  INSTALLMENT_STATUS_LABELS,
  formatDisplayValue,
} from '../labels/zh';

export const NOISE_AUDIT_FIELDS = new Set([
  'updated_at',
  'updatedAt',
  'created_at',
  'createdAt',
  'row_version',
  'rowVersion',
  'password_hash',
  'passwordHash',
  'password_salt',
  'passwordSalt',
  'password_iterations',
  'passwordIterations',
  'password_algorithm',
  'passwordAlgorithm',
  'id',
  'signature',
  'inputFingerprint',
  'input_fingerprint',
  'idempotencyKey',
  'idempotency_key',
  'derived',
]);

export const AUDIT_FIELD_LABELS: Record<string, string> = {
  // 通用
  name: '名称',
  title: '标题',
  code: '编号',
  status: '状态',
  stage: '销售阶段',
  description: '描述',
  remark: '备注',
  notes: '备注说明',
  reason: '原因说明',
  phone: '联系电话',
  email: '电子邮箱',
  address: '地址',
  is_active: '启用状态',
  isActive: '启用状态',
  is_admin: '管理员权限',
  isAdmin: '管理员权限',
  type: '类型',
  category: '分类',
  role: '角色',
  count: '数量',
  quantity: '数量',
  mode: '生成模式',
  source_type: '来源类型',
  sourceType: '来源类型',

  // 合同
  contract_code: '合同编号',
  contractCode: '合同编号',
  contract_no: '合同编号',
  contractNo: '合同编号',
  party_a_name: '甲方名称',
  partyAName: '甲方名称',
  party_b_name: '乙方名称',
  partyBName: '乙方名称',
  total_amount_cents: '合同总金额',
  totalAmountCents: '合同总金额',
  amount_cents: '合同金额',
  amountCents: '合同金额',
  actual_amount_cents: '实际结算金额',
  actualAmountCents: '实际结算金额',
  item_total_cents: '明细总金额',
  itemTotalCents: '明细总金额',
  paid_amount_cents: '已回款金额',
  paidAmountCents: '已回款金额',
  sign_date: '签署日期',
  signDate: '签署日期',
  signed_at: '签署时间',
  signedAt: '签署时间',
  effective_date: '生效日期',
  effectiveDate: '生效日期',
  expiry_date: '到期日期',
  expiryDate: '到期日期',
  warranty_months: '质保期限（月）',
  warrantyMonths: '质保期限（月）',
  warranty_start_date: '质保起始日',
  warrantyStartDate: '质保起始日',
  warranty_end_date: '质保结束日',
  warrantyEndDate: '质保结束日',
  warranty_until: '质保截止日',
  warrantyUntil: '质保截止日',
  sales_lead_account_id: '销售负责人',
  salesLeadAccountId: '销售负责人',
  opportunity_ids: '关联商机',
  opportunityIds: '关联商机',
  won_opportunities: '同步赢单商机',
  wonOpportunities: '同步赢单商机',
  contract_item_id: '关联合同项',
  contractItemId: '关联合同项',
  contract_id: '关联合同',
  contractId: '关联合同',

  // 机构 / 客户
  organization_type: '机构类型',
  organizationType: '机构类型',
  organization_unit_id: '所属机构',
  organizationUnitId: '所属机构',
  owner_organization_unit_id: '归属客户机构',
  ownerOrganizationUnitId: '归属客户机构',
  installed_organization_unit_id: '实际安装机构',
  installedOrganizationUnitId: '实际安装机构',
  department: '所属部门',
  website: '网站地址',
  importance: '客户重要性',

  // 商机
  estimated_amount_cents: '预估金额',
  estimatedAmountCents: '预估金额',
  expected_close_date: '预计结单日',
  expectedCloseDate: '预计结单日',
  win_probability: '赢单率',
  winProbability: '赢单率',
  lost_reason: '输单原因',
  lostReason: '输单原因',

  // 资产 / 设备
  serial_no: '序列号',
  serialNo: '序列号',
  model: '型号规格',
  brand: '品牌',
  custody_status: '保管状态',
  custodyStatus: '保管状态',
  lifecycle_status: '设备状态',
  lifecycleStatus: '设备状态',
  location: '所在位置',
  installed_at: '安装时间',
  installedAt: '安装时间',
  install_date: '安装日期',
  installDate: '安装日期',
  delivery_date: '交付日期',
  deliveryDate: '交付日期',
  purchase_date: '采购到货日期',
  purchaseDate: '采购到货日期',
  accepted_at: '验收时间',
  acceptedAt: '验收时间',
  acceptance_date: '验收日期',
  acceptanceDate: '验收日期',
  condition_note: '设备状况说明',
  conditionNote: '设备状况说明',
  custodian_contact_id: '保管责任人',
  custodianContactId: '保管责任人',
  service_owner_account_id: '售后责任人',
  serviceOwnerAccountId: '售后责任人',
  target_asset_id: '目标设备台账',
  targetAssetId: '目标设备台账',
  inventory_item_id: '在库实物设备',
  inventoryItemId: '在库实物设备',
  inventory_batch_id: '对应库存批次',
  inventoryBatchId: '对应库存批次',
  inventory_mode: '库存管理模式',
  inventoryMode: '库存管理模式',
  end_user_name: '实际使用人',
  endUserName: '实际使用人',
  end_user_organization_label: '使用人单位',
  endUserOrganizationLabel: '使用人单位',

  // 发货 / 交付
  delivery_no: '发货单号',
  deliveryNo: '发货单号',
  order_no: '单据编号',
  orderNo: '单据编号',
  tracking_no: '物流单号',
  trackingNo: '物流单号',
  carrier_name: '承运快递',
  carrierName: '承运快递',
  carrier: '承运快递',
  shipping_address: '收货地址',
  shippingAddress: '收货地址',
  recipient_name: '收货人姓名',
  recipientName: '收货人姓名',
  recipient_phone: '收货人电话',
  recipientPhone: '收货人电话',
  is_direct_ship: '厂家直发',
  isDirectShip: '厂家直发',
  shipped_date: '发货日期',
  shippedDate: '发货日期',
  shipped_at: '发货时间',
  shippedAt: '发货时间',
  received_at: '签收时间',
  receivedAt: '签收时间',
  issued_quantity: '已出库数量',
  issuedQuantity: '已出库数量',

  // 售后
  case_no: '工单编号',
  caseNo: '工单编号',
  priority: '优先级',
  severity: '严重程度',
  charge_type: '收费类型',
  chargeType: '收费类型',
  resolution: '处理方案',
  resolved_at: '解决时间',
  resolvedAt: '解决时间',
  closed_at: '关闭时间',
  closedAt: '关闭时间',
  action_type: '处理动作',
  actionType: '处理动作',

  // 采购与到货
  purchase_order_id: '采购订单',
  purchaseOrderId: '采购订单',
  purchase_order_item_id: '采购明细项',
  purchaseOrderItemId: '采购明细项',
  goods_receipt_item_id: '到货明细项',
  goodsReceiptItemId: '到货明细项',
  supplier_id: '供应商',
  supplierId: '供应商',
  purchase_cost_cents: '采购金额',
  purchaseCostCents: '采购金额',
  unit_price_cents: '单价',
  unitPriceCents: '单价',
  receipt_date: '到货日期',
  receiptDate: '到货日期',
  result_no: '生成单号',
  resultNo: '生成单号',
  batch_no: '批次号',
  batchNo: '批次号',
  quality_status: '质检状态',
  qualityStatus: '质检状态',
  on_hand_quantity: '在库数量',
  onHandQuantity: '在库数量',

  // 回款
  due_date: '应收日期',
  dueDate: '应收日期',
  received_date: '到账日期',
  receivedDate: '到账日期',
  payment_method: '付款方式',
  paymentMethod: '付款方式',

  // 月度经营支出
  month: '归属月份',
  expense_month: '归属月份',
  expenseMonth: '归属月份',
  outbound_freight_cents: '发货运费',
  outboundFreightCents: '发货运费',
  labor_cents: '人工成本',
  laborCents: '人工成本',
  rent_cents: '房租分摊',
  rentCents: '房租分摊',
  other_cents: '其他支出',
  otherCents: '其他支出',
  product_id: '关联产品',
  productId: '关联产品',
  seq_no: '序号',
  seqNo: '序号',
  item_id: '明细项编号',
  itemId: '明细项编号',
};

export const AUDIT_VALUE_LABELS: Record<string, string> = {
  // 状态值
  draft: '草稿',
  signed: '已签署',
  performing: '执行中',
  completed: '已完成',
  cancelled: '已作废',
  shipped: '已发货',
  delivered: '已送达',
  received: '已签收',
  active: '有效 / 在用',
  released: '已释放',
  confirmed: '已确认',
  open: '进行中',
  on_hold: '已暂停',
  won: '已成交赢单',
  lost: '已失败输单',
  pending: '待处理',
  in_progress: '处理中',
  resolved: '已解决',
  closed: '已关闭',
  diagnosing: '诊断中',
  waiting_customer: '待客户确认',
  waiting_part: '待配件',
  scheduled: '已预约',
  new: '新建',

  // 设备生命周期
  planned: '计划中',
  delivering: '交付中',
  installing: '安装中',
  repairing: '维修中',
  idle: '闲置',
  transferred: '已调拨',
  retired: '已退役',

  // 质检状态
  qualified: '合格',
  defective: '不合格',
  pending_inspection: '待检验',

  // 库存管理模式
  serial: '一机一码 (序列号)',
  batch: '批次数量',
  none: '非库存/服务',

  // 分类与类型
  service: '服务',
  instrument: '仪器整机',
  device: '仪器设备',
  consumable: '耗材配件',
  software: '软件授权',
  university: '高校/大学',
  research_institute: '科研院所',
  enterprise: '企业',
  hospital: '医院',
  other: '其他',

  // 质保与收费
  warranty: '保修期内免费',
  paid: '有偿收费服务',
  free_service: '商务赠送免费',
  undecided: '未定',

  // 付款方式
  bank_transfer: '银行转账',
  cash: '现金',

  // 合同方角色
  seller: '销售方',
  buyer: '购买方',
  payer: '付款方',
  invoice_party: '开票方',
  end_user: '实际使用者',
  receiver: '收货方',

  // 来源与模式
  our_contract: '本公司销售合同',
  external: '外部来源',
  per_unit: '按单台设备',

  // 优先级/重要性
  high: '高',
  medium: '中',
  low: '低',
  urgent: '紧急',
  normal: '普通',
  key: '重点',
};

export function formatAuditFieldLabel(field: string): string {
  if (AUDIT_FIELD_LABELS[field]) {
    return AUDIT_FIELD_LABELS[field];
  }
  if (field.includes('.')) {
    const parts = field.split('.');
    return parts.map((p) => AUDIT_FIELD_LABELS[p] ?? p).join(' · ');
  }
  return field;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function formatAuditDiffValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '无';
  }

  // Cent amounts formatting: e.g. amountCents, total_amount_cents, itemTotalCents
  const lowerField = field.toLowerCase();
  if (
    lowerField.endsWith('cents') ||
    lowerField.includes('cents') ||
    lowerField.includes('amount') ||
    lowerField.includes('freight') ||
    lowerField.includes('cost') ||
    lowerField.includes('rent') ||
    lowerField.includes('labor')
  ) {
    if (typeof value === 'number') {
      return `¥${(value / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
  }

  // Boolean formatting
  if (typeof value === 'boolean') {
    return value ? '是' : '否';
  }

  // Number count/quantity formatting
  if (typeof value === 'number') {
    if (lowerField === 'count' || lowerField === 'quantity') {
      return `${value} 项`;
    }
    return String(value);
  }

  // Arrays
  if (Array.isArray(value)) {
    if (value.length === 0) return '无';
    if (value.every((item) => typeof item === 'string' || typeof item === 'number')) {
      return value.map((item) => formatAuditDiffValue(field, item)).join('、');
    }
    return `共 ${value.length} 项`;
  }

  // Plain objects: render friendly Chinese key-value pairs
  if (isPlainObject(value)) {
    const entries = Object.entries(value).filter(([k]) => !NOISE_AUDIT_FIELDS.has(k));
    if (entries.length === 0) return '无';
    return entries
      .map(([k, v]) => `${formatAuditFieldLabel(k)}: ${formatAuditDiffValue(k, v)}`)
      .join('，');
  }

  // String values: try enum mapping, JSON parsing, or date formatting
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '无';

    // Try parsing if string looks like JSON object or array
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        const parsed = JSON.parse(trimmed);
        return formatAuditDiffValue(field, parsed);
      } catch {
        // Not valid JSON, continue with normal string handling
      }
    }

    if (AUDIT_VALUE_LABELS[trimmed]) {
      return AUDIT_VALUE_LABELS[trimmed];
    }
    if (OPPORTUNITY_STAGE_LABELS[trimmed]) return OPPORTUNITY_STAGE_LABELS[trimmed];
    if (OPPORTUNITY_STATUS_LABELS[trimmed]) return OPPORTUNITY_STATUS_LABELS[trimmed];
    if (CONTRACT_STATUS_LABELS[trimmed]) return CONTRACT_STATUS_LABELS[trimmed];
    if (SERVICE_STATUS_LABELS[trimmed]) return SERVICE_STATUS_LABELS[trimmed];
    if (INSTALLMENT_STATUS_LABELS[trimmed]) return INSTALLMENT_STATUS_LABELS[trimmed];
  }

  return formatDisplayValue(value);
}

export function auditActionTagType(
  action: string,
): 'danger' | 'warning' | 'success' | 'info' {
  const norm = action.toLowerCase();
  if (
    norm.includes('cancel') ||
    norm.includes('void') ||
    norm.includes('reverse') ||
    norm.includes('delete') ||
    norm.includes('archive') ||
    norm.includes('lose') ||
    norm.includes('login_failed')
  ) {
    return 'danger';
  }
  if (
    norm.includes('permissions') ||
    norm.includes('reset_password') ||
    norm.includes('reopen') ||
    norm.includes('correct') ||
    norm.includes('hold') ||
    norm.includes('override')
  ) {
    return 'warning';
  }
  if (
    norm.includes('create') ||
    norm.includes('sign') ||
    norm.includes('complete') ||
    norm.includes('resolve') ||
    norm.includes('restore') ||
    norm.includes('win') ||
    norm.includes('received') ||
    norm.includes('confirm')
  ) {
    return 'success';
  }
  return 'info';
}

export interface AuditSummaryInput {
  action: string;
  entityType: string;
  entityTitle?: string | null;
  diffs?: Array<{ field: string; before?: unknown; after?: unknown }>;
  reason?: string | null;
}

export function formatAuditSummary(item: AuditSummaryInput): string {
  const action = item.action;
  const title = item.entityTitle ? `【${item.entityTitle}】` : '';
  const diffs = item.diffs ?? [];

  // Special tailored summaries based on action
  if (action === 'contract.sign') {
    return `签署合同 ${title}，进入生效状态`;
  }
  if (action === 'contract.sign_with_win') {
    return `签署合同 ${title} 并同步标记商机赢单`;
  }
  if (action === 'contract.start_performance') {
    return `合同 ${title} 开始履行`;
  }
  if (action === 'contract.cancel') {
    return `作废合同 ${title}`;
  }
  if (action === 'contract.complete' || action === 'contract.complete_override') {
    return `完成合同 ${title} 履行`;
  }
  if (action === 'contract.items') {
    return `更新合同 ${title} 产品明细`;
  }
  if (action === 'contract.parties') {
    return `更新合同 ${title} 方信息`;
  }
  if (action === 'contract.opportunities') {
    return `更新合同 ${title} 关联销售机会`;
  }
  if (action === 'opportunity.change_stage') {
    const stageDiff = diffs.find((d) => d.field.toLowerCase().includes('stage'));
    if (stageDiff?.after) {
      return `推进商机 ${title} 阶段至「${formatAuditDiffValue('stage', stageDiff.after)}」`;
    }
    return `调整商机 ${title} 销售阶段`;
  }
  if (action === 'account.permissions') {
    return `调整账号 ${title} 的权限配置`;
  }
  if (action === 'account.reset_password') {
    return `重置账号 ${title} 登录密码`;
  }
  if (action === 'organization.merge') {
    return `执行客户机构合并`;
  }
  if (action === 'inventory_item.correct_serial') {
    return `更正设备序列号 ${title}`;
  }
  if (action === 'delivery_order.created') {
    return `创建发货单 ${title}`;
  }
  if (action === 'delivery_order.received') {
    return `确认签收发货单 ${title}`;
  }
  if (action === 'delivery_order.reverse') {
    return `冲销发货单 ${title}`;
  }
  if (action === 'goods_receipt.confirm') {
    return `确认到货并完成实物入库`;
  }
  if (action === 'goods_receipt.create') {
    return `创建到货单 ${title}`;
  }
  if (action === 'monthly_expense.save') {
    return `保存 ${title} 经营支出与成本`;
  }
  if (action === 'payment_receipt.create') {
    return `登记回款 ${title}`;
  }
  if (action === 'payment_receipt.reverse') {
    return `冲销回款更正`;
  }
  if (action === 'service_case.change_status') {
    const statusDiff = diffs.find((d) => d.field.toLowerCase().includes('status'));
    if (statusDiff?.after) {
      return `工单 ${title} 状态变更为「${formatAuditDiffValue('status', statusDiff.after)}」`;
    }
  }

  // Look for status / stage in diffs
  const statusDiff = diffs.find((d) => d.field === 'status' || d.field.endsWith('.status'));
  if (statusDiff && statusDiff.after !== undefined) {
    const beforeStr = statusDiff.before !== undefined ? `由「${formatAuditDiffValue('status', statusDiff.before)}」` : '';
    const afterStr = `变更为「${formatAuditDiffValue('status', statusDiff.after)}」`;
    return `${auditActionLabel(action)} ${title}：状态${beforeStr}${afterStr}`;
  }

  const stageDiff = diffs.find((d) => d.field === 'stage' || d.field.endsWith('.stage'));
  if (stageDiff && stageDiff.after !== undefined) {
    return `${auditActionLabel(action)} ${title}：阶段变更为「${formatAuditDiffValue('stage', stageDiff.after)}」`;
  }

  // Look for amount diff
  const amountDiff = diffs.find((d) => d.field.toLowerCase().includes('cents'));
  if (amountDiff && amountDiff.after !== undefined) {
    return `${auditActionLabel(action)} ${title}：金额调整为 ${formatAuditDiffValue(amountDiff.field, amountDiff.after)}`;
  }

  const entityName = labelOf(ENTITY_TYPE_LABELS, item.entityType);
  const actionName = auditActionLabel(action);

  if (title) {
    return `${actionName} ${title}`;
  }
  return `${actionName}（${entityName}）`;
}

export function getActionEmptyDiffHint(action: string): string {
  const norm = action.toLowerCase();
  if (norm.includes('create') || norm.includes('setup')) {
    return '单据新建，已初始化初始数据';
  }
  if (norm.includes('sign')) {
    return '合同签署生效，状态已推进';
  }
  if (norm.includes('cancel') || norm.includes('void')) {
    return '单据已作废，流程终止';
  }
  if (norm.includes('reverse')) {
    return '冲销红冲更正已生效';
  }
  if (norm.includes('complete') || norm.includes('resolve') || norm.includes('close')) {
    return '单据已归档办结';
  }
  if (norm.includes('permissions')) {
    return '账号功能权限已更新生效';
  }
  if (norm.includes('reset_password')) {
    return '密码已重置，需下次登录修改';
  }
  if (norm.includes('login')) {
    return '账号成功通过身份验证登录';
  }
  return '业务操作已记录，无独立字段变更';
}
