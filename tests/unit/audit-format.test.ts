import { describe, expect, it } from 'vitest';
import {
  auditActionTagType,
  formatAuditDiffValue,
  formatAuditFieldLabel,
  formatAuditSummary,
  getActionEmptyDiffHint,
} from '../../shared/src/lib/audit-format';
import { resolveAuditEntityLink } from '../../web/src/lib/entity-link';

describe('audit-format utilities', () => {
  it('labels invoice references without converting invoice numbers to numbers', () => {
    expect(formatAuditFieldLabel('invoiceDate')).toBe('开票时间');
    expect(formatAuditFieldLabel('invoiceType')).toBe('发票类型');
    expect(formatAuditFieldLabel('invoiceNumber')).toBe('发票号');
    expect(formatAuditDiffValue('invoiceType', 'special')).toBe('专票');
    expect(formatAuditDiffValue('invoiceType', 'ordinary')).toBe('普票');
    expect(formatAuditDiffValue('invoiceNumber', '00012345678901234567')).toBe('00012345678901234567');
  });
  it('keeps identifiers and free text intact while labeling actual audit fields',()=>{
    expect(formatAuditDiffValue('parentId',101)).toBe('101');
    expect(formatAuditDiffValue('source.parentId',101)).toBe('101');
    expect(formatAuditDiffValue('remark','draft')).toBe('draft');
    expect(formatAuditDiffValue('model','normal')).toBe('normal');
    expect(formatAuditDiffValue('isPrimary',1)).toBe('是');
    expect(formatAuditFieldLabel('assetId')).toBe('关联设备');
    expect(formatAuditFieldLabel('archivedAt')).toBe('归档时间');
  });
  it('translates common business field names and nested paths to Chinese (both camelCase and snake_case)', () => {
    expect(formatAuditFieldLabel('total_amount_cents')).toBe('合同总金额');
    expect(formatAuditFieldLabel('amountCents')).toBe('合同金额');
    expect(formatAuditFieldLabel('actualAmountCents')).toBe('实际结算金额');
    expect(formatAuditFieldLabel('itemTotalCents')).toBe('明细总金额');
    expect(formatAuditFieldLabel('deliveryNo')).toBe('发货单号');
    expect(formatAuditFieldLabel('contractNo')).toBe('合同编号');
    expect(formatAuditFieldLabel('opportunityIds')).toBe('关联商机');
    expect(formatAuditFieldLabel('wonOpportunities')).toBe('同步赢单商机');
    expect(formatAuditFieldLabel('shippedDate')).toBe('发货日期');
    expect(formatAuditFieldLabel('outboundFreightCents')).toBe('发货运费');
    expect(formatAuditFieldLabel('inventoryMode')).toBe('库存管理模式');
    expect(formatAuditFieldLabel('status')).toBe('状态');
    expect(formatAuditFieldLabel('stage')).toBe('销售阶段');
    expect(formatAuditFieldLabel('serialNo')).toBe('序列号');
    expect(formatAuditFieldLabel('order_no')).toBe('单据编号');
    expect(formatAuditFieldLabel('count')).toBe('数量');
    expect(formatAuditFieldLabel('party.name')).toBe('party · 名称');
    expect(formatAuditFieldLabel('unknown_custom_field')).toBe('unknown_custom_field');
  });

  it('formats diff values with currency conversion, booleans and status enums', () => {
    expect(formatAuditDiffValue('total_amount_cents', 15000000)).toBe('¥150,000.00');
    expect(formatAuditDiffValue('amountCents', 11100)).toBe('¥111.00');
    expect(formatAuditDiffValue('outboundFreightCents', 2000)).toBe('¥20.00');
    expect(formatAuditDiffValue('is_active', true)).toBe('是');
    expect(formatAuditDiffValue('is_active', false)).toBe('否');
    expect(formatAuditDiffValue('isDirectShip', false)).toBe('否');
    expect(formatAuditDiffValue('status', 'draft')).toBe('草稿');
    expect(formatAuditDiffValue('status', 'signed')).toBe('已签署');
    expect(formatAuditDiffValue('status', 'performing')).toBe('执行中');
    expect(formatAuditDiffValue('status', 'shipped')).toBe('已发货');
    expect(formatAuditDiffValue('inventoryMode', 'serial')).toBe('一机一码 (序列号)');
    expect(formatAuditDiffValue('qualityStatus', 'qualified')).toBe('合格');
    expect(formatAuditDiffValue('lifecycleStatus', 'planned')).toBe('计划中');
    expect(formatAuditDiffValue('stage', 'solution_proposed')).toBe('技术方案');
    expect(formatAuditDiffValue('remark', null)).toBe('无');
    expect(formatAuditDiffValue('count', 2)).toBe('2 项');
    expect(formatAuditDiffValue('opportunityIds', [])).toBe('无');
  });

  it('formats objects and JSON structures into clear Chinese text', () => {
    const formattedObj = formatAuditDiffValue('summary', { count: 1, itemTotalCents: 11100 });
    expect(formattedObj).toContain('数量: 1 项');
    expect(formattedObj).toContain('明细总金额: ¥111.00');

    const formattedJson = formatAuditDiffValue('signature', '{"contractId":29}');
    expect(formattedJson).toContain('关联合同: 29');
  });

  it('assigns semantic tag types based on risk', () => {
    expect(auditActionTagType('contract.cancel')).toBe('danger');
    expect(auditActionTagType('delivery_order.reverse')).toBe('danger');
    expect(auditActionTagType('account.delete')).toBe('danger');
    expect(auditActionTagType('account.permissions')).toBe('warning');
    expect(auditActionTagType('account.reset_password')).toBe('warning');
    expect(auditActionTagType('inventory_item.correct_serial')).toBe('warning');
    expect(auditActionTagType('contract.sign')).toBe('success');
    expect(auditActionTagType('contract.create')).toBe('success');
    expect(auditActionTagType('contract.update')).toBe('info');
    expect(auditActionTagType('goods_receipt.confirm')).toBe('success');
  });

  it('generates natural language summaries for audit events', () => {
    expect(
      formatAuditSummary({
        action: 'contract.sign',
        entityType: 'contract',
        entityTitle: 'RD260930001 (清华大学实验设备)',
      }),
    ).toBe('签署合同 【RD260930001 (清华大学实验设备)】，进入生效状态');

    expect(
      formatAuditSummary({
        action: 'opportunity.change_stage',
        entityType: 'opportunity',
        entityTitle: '北京理工采购项目',
        diffs: [{ field: 'stage', before: 'lead', after: 'solution_proposed' }],
      }),
    ).toBe('推进商机 【北京理工采购项目】 阶段至「技术方案」');

    expect(
      formatAuditSummary({
        action: 'contract.update',
        entityType: 'contract',
        entityTitle: 'RD260930001',
        diffs: [{ field: 'status', before: 'draft', after: 'signed' }],
      }),
    ).toBe('更新合同基本信息 【RD260930001】：状态由「草稿」变更为「已签署」');

    expect(
      formatAuditSummary({
        action: 'contract.items',
        entityType: 'contract',
        entityTitle: 'RD260930001',
      }),
    ).toBe('更新合同 【RD260930001】 产品明细');

    expect(
      formatAuditSummary({
        action: 'delivery_order.created',
        entityType: 'delivery_order',
        entityTitle: 'DO260929001',
      }),
    ).toBe('创建发货单 【DO260929001】');
  });

  it('provides helpful empty-diff hints', () => {
    expect(getActionEmptyDiffHint('contract.create')).toContain('单据新建');
    expect(getActionEmptyDiffHint('contract.cancel')).toContain('单据已作废');
    expect(getActionEmptyDiffHint('delivery_order.reverse')).toContain('冲销红冲更正');
    expect(getActionEmptyDiffHint('auth.login')).toBe('账号成功通过身份验证登录');
  });

  it('resolves audit entity types to matching frontend routes', () => {
    expect(resolveAuditEntityLink('contract', 12)).toBe('/contracts/12');
    expect(resolveAuditEntityLink('organization_unit', 5)).toBe('/customer-map?id=5');
    expect(resolveAuditEntityLink('opportunity', 8)).toBe('/opportunities/8');
    expect(resolveAuditEntityLink('asset', 101)).toBe('/assets/101');
    expect(resolveAuditEntityLink('service_case', 20)).toBe('/service-cases/20');
    expect(resolveAuditEntityLink('delivery_order', 30)).toBe('/deliveries/30');
    expect(resolveAuditEntityLink('purchase_order', 40)).toBe('/purchase-orders/40');
    expect(resolveAuditEntityLink('account', 1)).toBe('/system/accounts');
    expect(resolveAuditEntityLink('unknown', 1)).toBeNull();
    expect(resolveAuditEntityLink('contract', null)).toBeNull();
  });
});
