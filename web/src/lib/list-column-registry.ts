import type { ColumnMetaDef, SupportedListId } from '@ruiding/shared';

export const LIST_REGISTRY: Record<SupportedListId, ColumnMetaDef[]> = {
  'contract-list': [
    { key: 'contractNo', label: '合同号', defaultWidth: 130, minWidth: 100, isLocked: true },
    { key: 'title', label: '标题', defaultWidth: 170, minWidth: 120 },
    { key: 'buyerName', label: '合同甲方', defaultWidth: 150, minWidth: 110 },
    { key: 'endUserName', label: '实际使用者', defaultWidth: 150, minWidth: 110 },
    { key: 'opportunity', label: '关联商机', defaultWidth: 150, minWidth: 110 },
    { key: 'status', label: '状态', defaultWidth: 110, minWidth: 80 },
    { key: 'amount', label: '合同金额（元）', defaultWidth: 130, minWidth: 100, align: 'right', requiredPermission: 'canViewAmount' },
    { key: 'actualAmount', label: '实际合同额（元）', defaultWidth: 140, minWidth: 100, align: 'right', requiredPermission: 'canViewAmount' },
    { key: 'signDate', label: '签约日期', defaultWidth: 110, minWidth: 90 },
    { key: 'warrantyEnd', label: '质保截止', defaultWidth: 110, minWidth: 90 },
    { key: 'paymentProgress', label: '回款进度', defaultWidth: 130, minWidth: 100, requiredPermission: 'canViewAmount' },
    { key: 'owner', label: '负责人', defaultWidth: 110, minWidth: 80 },
  ],

  'payment-list': [
    { key: 'contractNo', label: '合同号', defaultWidth: 142, minWidth: 110, isLocked: true },
    { key: 'title', label: '合同主题', defaultWidth: 190, minWidth: 130 },
    { key: 'parties', label: '采购单位 / 实际使用者', defaultWidth: 170, minWidth: 120 },
    { key: 'amount', label: '合同金额（元）', defaultWidth: 145, minWidth: 100, align: 'right', requiredPermission: 'canViewAmount' },
    { key: 'actualAmount', label: '实际合同额（元）', defaultWidth: 145, minWidth: 100, align: 'right', requiredPermission: 'canViewAmount' },
    { key: 'received', label: '已到款（元）', defaultWidth: 130, minWidth: 90, align: 'right' },
    { key: 'unreceived', label: '未收（元）', defaultWidth: 130, minWidth: 90, align: 'right', requiredPermission: 'canViewAmount' },
    { key: 'status', label: '状态', defaultWidth: 112, minWidth: 80, align: 'center', requiredPermission: 'canViewAmount' },
    { key: 'signDate', label: '签约日', defaultWidth: 116, minWidth: 90 },
  ],

  'opportunity-list': [
    { key: 'title', label: '主题', defaultWidth: 180, minWidth: 120, isLocked: true },
    { key: 'organization', label: '客户机构 / 老师', defaultWidth: 170, minWidth: 120 },
    { key: 'stage', label: '跟进状态', defaultWidth: 100, minWidth: 80 },
    { key: 'source', label: '来源', defaultWidth: 90, minWidth: 70 },
    { key: 'expectedAmount', label: '预计金额（元）', defaultWidth: 120, minWidth: 90, align: 'right' },
    { key: 'expectedCloseDate', label: '预计成交', defaultWidth: 110, minWidth: 90 },
    { key: 'owner', label: '负责人', defaultWidth: 90, minWidth: 70 },
    { key: 'lastFollowUp', label: '最后跟进', defaultWidth: 100, minWidth: 80 },
    { key: 'nextStep', label: '下一步', defaultWidth: 150, minWidth: 100 },
  ],

  'contact-list': [
    { key: 'name', label: '姓名', defaultWidth: 140, minWidth: 100, isLocked: true },
    { key: 'organization', label: '所属机构', defaultWidth: 180, minWidth: 120 },
    { key: 'phone', label: '电话', defaultWidth: 120, minWidth: 90 },
    { key: 'email', label: '邮箱', defaultWidth: 180, minWidth: 110 },
    { key: 'remark', label: '备注', defaultWidth: 160, minWidth: 100 },
  ],

  'asset-list': [
    { key: 'brand', label: '品牌', defaultWidth: 120, minWidth: 80 },
    { key: 'model', label: '型号', defaultWidth: 140, minWidth: 90 },
    { key: 'archived', label: '归档', defaultWidth: 82, minWidth: 60 },
    { key: 'serialNo', label: '序列号', defaultWidth: 150, minWidth: 100, isLocked: true },
    { key: 'contractNo', label: '合同号', defaultWidth: 130, minWidth: 90 },
    { key: 'endUser', label: '使用者', defaultWidth: 160, minWidth: 110 },
    { key: 'status', label: '状态', defaultWidth: 100, minWidth: 70 },
    { key: 'warrantyUntil', label: '保修至', defaultWidth: 120, minWidth: 90 },
  ],

  'service-list': [
    { key: 'serviceNo', label: '售后工单', defaultWidth: 180, minWidth: 120, isLocked: true },
    { key: 'contract', label: '合同', defaultWidth: 150, minWidth: 100 },
    { key: 'client', label: '甲方 / 实际使用者', defaultWidth: 170, minWidth: 110 },
    { key: 'product', label: '产品 / 序列号', defaultWidth: 190, minWidth: 120 },
    { key: 'serviceContent', label: '服务内容 / 方式', defaultWidth: 145, minWidth: 100 },
    { key: 'status', label: '状态', defaultWidth: 96, minWidth: 70 },
    { key: 'scheduledTime', label: '预约时间', defaultWidth: 150, minWidth: 100 },
    { key: 'region', label: '服务区域', defaultWidth: 120, minWidth: 80 },
  ],

  'supplier-list': [
    { key: 'name', label: '供应商名称', defaultWidth: 200, minWidth: 130, isLocked: true },
    { key: 'brands', label: '代理 / 供货品牌', defaultWidth: 200, minWidth: 130 },
    { key: 'countryRegion', label: '国家/地区', defaultWidth: 100, minWidth: 80 },
    { key: 'contactName', label: '联系人', defaultWidth: 120, minWidth: 80 },
    { key: 'contactPhone', label: '联系电话', defaultWidth: 140, minWidth: 100 },
    { key: 'defaultCurrency', label: '结算币种', defaultWidth: 100, minWidth: 80 },
    { key: 'status', label: '状态', defaultWidth: 95, minWidth: 70 },
  ],

  'purchase-order-list': [
    { key: 'order_no', label: '采购单号', defaultWidth: 140, minWidth: 110, isLocked: true },
    { key: 'supplier_name', label: '供应商', defaultWidth: 160, minWidth: 110 },
    { key: 'product_brands', label: '产品品牌', defaultWidth: 140, minWidth: 100 },
    { key: 'status', label: '状态', defaultWidth: 100, minWidth: 70 },
    { key: 'amount', label: '采购金额', defaultWidth: 150, minWidth: 100, align: 'right' },
    { key: 'other_cost', label: '其他杂费', defaultWidth: 120, minWidth: 90, align: 'right' },
    { key: 'owner_name', label: '负责人', defaultWidth: 110, minWidth: 80 },
    { key: 'order_date', label: '下单日期', defaultWidth: 110, minWidth: 90 },
    { key: 'expected_delivery_date', label: '预计交期', defaultWidth: 110, minWidth: 90 },
    { key: 'remark', label: '备注', defaultWidth: 140, minWidth: 90 },
    { key: 'created_at', label: '创建时间', defaultWidth: 160, minWidth: 110 },
  ],

  'delivery-list': [
    { key: 'delivery_no', label: '记录编号', defaultWidth: 140, minWidth: 110, isLocked: true },
    { key: 'contract', label: '关联合同', defaultWidth: 180, minWidth: 120 },
    { key: 'status', label: '状态', defaultWidth: 100, minWidth: 70 },
    { key: 'shipped_date', label: '发货日期', defaultWidth: 120, minWidth: 90 },
    { key: 'carrier', label: '物流运单', defaultWidth: 150, minWidth: 100 },
    { key: 'recipient', label: '收件人', defaultWidth: 140, minWidth: 90 },
    { key: 'shipping_address', label: '收件地址', defaultWidth: 180, minWidth: 120 },
    { key: 'created_at', label: '创建时间', defaultWidth: 150, minWidth: 110 },
  ],

  'inventory-list': [
    { key: 'brandModel', label: '品牌 / 型号', defaultWidth: 180, minWidth: 120, isLocked: true },
    { key: 'productName', label: '产品名称', defaultWidth: 160, minWidth: 110 },
    { key: 'totalInStock', label: '在库台数', defaultWidth: 110, minWidth: 80, align: 'right' },
    { key: 'available', label: '可售', defaultWidth: 90, minWidth: 70, align: 'right' },
    { key: 'locked', label: '已锁定', defaultWidth: 90, minWidth: 70, align: 'right' },
    { key: 'other', label: '其他', defaultWidth: 90, minWidth: 70, align: 'right' },
  ],

  'product-list': [
    { key: 'brand', label: '品牌', defaultWidth: 120, minWidth: 80 },
    { key: 'specification', label: '规格/配置', defaultWidth: 140, minWidth: 90 },
    { key: 'model', label: '型号', defaultWidth: 140, minWidth: 90 },
    { key: 'name', label: '名称', defaultWidth: 200, minWidth: 130, isLocked: true },
    { key: 'suppliers', label: '厂商/供应商', defaultWidth: 190, minWidth: 120 },
    { key: 'category', label: '类别', defaultWidth: 110, minWidth: 80 },
    { key: 'inventoryMode', label: '库存模式', defaultWidth: 110, minWidth: 80 },
    { key: 'unit', label: '单位', defaultWidth: 70, minWidth: 50 },
    { key: 'contractPerformance', label: '签约表现', defaultWidth: 140, minWidth: 90 },
    { key: 'status', label: '状态', defaultWidth: 80, minWidth: 60 },
  ],

  'account-list': [
    { key: 'username', label: '用户名', defaultWidth: 140, minWidth: 90, isLocked: true },
    { key: 'displayName', label: '姓名', defaultWidth: 140, minWidth: 90 },
    { key: 'role', label: '角色', defaultWidth: 110, minWidth: 80 },
    { key: 'status', label: '状态', defaultWidth: 90, minWidth: 70 },
  ],
};

export function getListDefaultColumns(listId: SupportedListId): ColumnMetaDef[] {
  return LIST_REGISTRY[listId] || [];
}
