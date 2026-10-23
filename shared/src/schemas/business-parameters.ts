import { z } from 'zod';
import { DEFAULT_RFM_THRESHOLDS } from './customer-rfm';
import { SUPPORTED_CURRENCIES } from '../lib/currency';
import type { PermissionModule } from '../enums/modules';

export type BusinessParameterValue =
  number | string | boolean | null | number[] | Record<string, number>;
export type BusinessParameterKey = string;
export const businessParameterGroups = [
  { key: 'notification', label: '通知与待办' },
  { key: 'customer', label: '客户与商机' },
  { key: 'payment', label: '合同与回款' },
  { key: 'delivery', label: '采购与交付' },
  { key: 'inventory', label: '库存' },
  { key: 'service', label: '设备与售后' },
  { key: 'analysis', label: '经营分析' },
  { key: 'display', label: '统计与显示' },
  { key: 'field', label: '字段要求' },
] as const;
export type BusinessParameterGroup = (typeof businessParameterGroups)[number]['key'];
export interface BusinessParameterDefinition {
  key: string;
  group: BusinessParameterGroup;
  label: string;
  type: 'number' | 'boolean' | 'select' | 'breakpoints' | 'productStock';
  defaultValue: BusinessParameterValue;
  modules: PermissionModule[];
  min?: number;
  max?: number;
  nullable?: boolean;
  options?: { value: string | number; label: string }[];
  unit?: string;
  effect: string;
  override: string;
}
const definitions: BusinessParameterDefinition[] = [];
function number(
  key: string,
  group: BusinessParameterGroup,
  label: string,
  value: number | null,
  modules: PermissionModule[],
  max = 36500,
  unit = '天',
  min = 0,
) {
  definitions.push({
    key,
    group,
    label,
    type: 'number',
    defaultValue: value,
    modules,
    min,
    max,
    nullable: value === null,
    unit,
    effect: '下次业务计算生效；不修改已有单据事实',
    override: '平台统一规则',
  });
}
function select(
  key: string,
  group: BusinessParameterGroup,
  label: string,
  value: string | number,
  values: (string | number)[],
  modules: PermissionModule[],
  effect = '新开页面或查询生效；当前明确选择优先',
) {
  definitions.push({
    key,
    group,
    label,
    type: 'select',
    defaultValue: value,
    options: values.map((value) => ({ value, label: String(value) })),
    modules,
    effect,
    override: '当前明确选择优先',
  });
}
function bool(
  key: string,
  group: BusinessParameterGroup,
  label: string,
  value: boolean,
  modules: PermissionModule[],
) {
  definitions.push({
    key,
    group,
    label,
    type: 'boolean',
    defaultValue: value,
    modules,
    effect: '下次每日提醒计算生效',
    override: '平台统一规则',
  });
}
function breaks(
  key: string,
  group: BusinessParameterGroup,
  label: string,
  modules: PermissionModule[],
) {
  definitions.push({
    key,
    group,
    label,
    type: 'breakpoints',
    defaultValue: null,
    nullable: true,
    min: 1,
    max: 36500,
    unit: '天',
    modules,
    effect: '未配置不分档；下次查询生效',
    override: '平台统一规则',
  });
}
number('notification.task_due_days', 'notification', '待办提前提醒', 0, ['work'], 365);
number(
  'notification.due_window_days',
  'notification',
  '临近到期列表窗口',
  7,
  ['dashboard', 'work'],
  365,
);
number('notification.escalation_days', 'notification', '逾期升级天数', null, ['work'], 365);
number(
  'notification.repeat_days',
  'notification',
  '重复提醒间隔（未配置则关闭）',
  null,
  ['work'],
  365,
  '天',
  1,
);
for (const [key, label] of [
  ['task_due', '待办到期'],
  ['warranty_expiring', '质保到期'],
  ['consumable_due', '耗材到期'],
  ['calibration_due', '校准到期'],
  ['payment_due', '回款到期'],
  ['shipped_unpaid', '发货未收款'],
  ['service_scheduled', '售后预约'],
  ['missing_next_action', '缺少下一步'],
] as const)
  bool(
    `notification.enabled.${key}`,
    'notification',
    `${label}提醒`,
    key !== 'payment_due',
    key === 'task_due'
      ? ['work']
      : ['warranty_expiring', 'consumable_due', 'calibration_due'].includes(key)
        ? ['asset']
        : key === 'service_scheduled'
          ? ['service']
          : key === 'missing_next_action'
            ? ['opportunity']
            : ['payment'],
  );
for (const enabled of definitions.filter((d) => d.key.startsWith('notification.enabled.'))) {
  const type = enabled.key.slice('notification.enabled.'.length);
  const initial = ['consumable_due', 'calibration_due'].includes(type)
    ? 'responsible_and_admin'
    : type === 'shipped_unpaid'
      ? 'permitted'
      : 'responsible';
  select(
    `notification.recipient.${type}`,
    'notification',
    `${enabled.label}接收范围`,
    initial,
    ['responsible', 'admin', 'responsible_and_admin', 'permitted'],
    enabled.modules,
    '下一次每日任务生效；始终与接收人的业务权限取交集',
  );
}
number('customer.inactive_days', 'customer', '联系人长期未联系', null, ['customer_map']);
number('opportunity.next_action_days', 'customer', '下一步提前提醒', 0, ['opportunity'], 365);
number('opportunity.overdue_days', 'customer', '下一步逾期风险天数', null, ['opportunity']);
number('opportunity.expected_close_days', 'customer', '预计成交临近窗口', null, ['opportunity']);
number('payment.due_days', 'payment', '回款计划提前提醒', 0, ['payment'], 365);
number('payment.shipped_unpaid_days', 'payment', '发货后未全额回款', 90, ['payment'], 36500);
breaks('payment.overdue_bands', 'payment', '回款逾期风险分档', ['payment']);
number(
  'contract.large_amount_cents',
  'payment',
  '大额合同提示线',
  null,
  ['contract'],
  Number.MAX_SAFE_INTEGER,
  '分',
);
number('procurement.arrival_days', 'delivery', '采购到货提前提醒', null, ['procurement']);
breaks('procurement.delay_bands', 'delivery', '采购延期分档', ['procurement']);
number('delivery.backlog_days', 'delivery', '待发货积压天数', null, ['delivery']);
number('delivery.unsigned_days', 'delivery', '发货未签收天数', null, ['delivery']);
select(
  'procurement.default_currency',
  'delivery',
  '新采购单默认币种',
  'CNY',
  [...SUPPORTED_CURRENCIES],
  ['procurement'],
  '只影响后续新建；汇率仍独立校验',
);
bool('inventory.inherit_safety_stock', 'inventory', '启用平台默认安全库存', false, ['inventory']);
number(
  'inventory.safety_stock',
  'inventory',
  '默认安全库存',
  null,
  ['inventory'],
  1_000_000_000,
  '产品原计量单位',
);
definitions.push({
  key: 'inventory.product_safety_stock',
  group: 'inventory',
  label: '产品安全库存覆盖',
  type: 'productStock',
  defaultValue: {},
  modules: ['inventory'],
  effect: '产品显式覆盖优先；移除覆盖后跟随平台',
  override: '产品级覆盖',
});
breaks('inventory.age_bands', 'inventory', '库龄分档', ['inventory']);
number('inventory.inactive_days', 'inventory', '库存长期未动天数', null, ['inventory']);
number('notification.warranty_days', 'service', '质保提前提醒', 30, ['asset'], 365);
number('notification.consumable_days', 'service', '耗材提前提醒', 30, ['asset'], 365);
number('notification.calibration_days', 'service', '校准提前提醒', 30, ['asset'], 365);
number('service.appointment_days', 'service', '售后预约提前提醒', 1, ['service'], 365);
breaks('service.unhandled_bands', 'service', '售后未处理时长分档', ['service']);
breaks('service.resolution_bands', 'service', '售后解决时长分档', ['service']);
number(
  'analysis.rfm_recent_days',
  'analysis',
  'RFM近期成交分界',
  DEFAULT_RFM_THRESHOLDS.recentDays,
  ['contract'],
  36500,
  '天',
  1,
);
number(
  'analysis.rfm_frequent_count',
  'analysis',
  'RFM高频合同分界',
  DEFAULT_RFM_THRESHOLDS.frequentCount,
  ['contract'],
  1_000_000,
  '份',
  1,
);
number(
  'analysis.rfm_high_amount_cents',
  'analysis',
  'RFM高额成交分界',
  DEFAULT_RFM_THRESHOLDS.highAmountCents,
  ['contract'],
  Number.MAX_SAFE_INTEGER,
  '分',
  1,
);
select(
  'analysis.rfm_party_role',
  'analysis',
  'RFM默认客户视角',
  'end_user',
  ['end_user', 'buyer'],
  ['contract'],
);
number('analysis.rfm_period_months', 'analysis', 'RFM默认观察期', 12, ['contract'], 120, '月', 1);
number(
  'analysis.low_margin_percent',
  'analysis',
  '低毛利率提示线',
  null,
  ['monthly_profit', 'contract'],
  100,
  '%',
  -100,
);
number(
  'analysis.price_min_samples',
  'analysis',
  '价格分析最小样本数',
  3,
  ['contract', 'procurement'],
  10000,
  '条',
  1,
);
number('analysis.trend_months', 'analysis', '默认趋势跨度', 6, ['monthly_profit'], 120, '月', 1);
select(
  'display.amount_unit',
  'display',
  '金额显示单位',
  'yuan',
  ['yuan', 'wan'],
  ['dashboard', 'contract', 'monthly_profit'],
);
select(
  'display.decimals',
  'display',
  '金额显示小数位',
  2,
  [0, 1, 2],
  ['dashboard', 'contract', 'monthly_profit'],
);
select(
  'display.default_period',
  'display',
  '默认统计期间',
  'year',
  ['month', 'quarter', 'year', 'last12months'],
  ['dashboard', 'contract', 'monthly_profit'],
);
select(
  'display.granularity',
  'display',
  '默认统计粒度',
  'month',
  ['month', 'quarter', 'year'],
  ['dashboard', 'monthly_profit'],
);
select(
  'display.archive_scope',
  'display',
  '普通分析归档范围',
  'active',
  ['active', 'all'],
  ['contract'],
);
select(
  'display.contract_status',
  'display',
  '普通合同分析默认状态',
  'all',
  ['all', 'signed', 'performing', 'completed'],
  ['contract'],
);
select(
  'display.customer_role',
  'display',
  '默认客户归属维度',
  'end_user',
  ['end_user', 'buyer'],
  ['contract'],
);
select(
  'display.page_size',
  'display',
  '默认每页条数',
  20,
  [10, 20, 50, 100],
  ['dashboard', 'contract', 'procurement', 'inventory', 'customer_map', 'opportunity'],
);
select(
  'display.sort_order',
  'display',
  '默认排序方向',
  'descending',
  ['ascending', 'descending'],
  ['dashboard', 'contract', 'procurement', 'inventory', 'customer_map', 'opportunity'],
);

export type FieldRequirement = 'optional' | 'warning' | 'required';
export interface FieldRequirementDefinition {
  key: string;
  action: string;
  fields: string[];
  label: string;
  module: PermissionModule;
}
export const fieldRequirementDefinitions: FieldRequirementDefinition[] = [];
function fields(
  actions: string[],
  module: PermissionModule,
  entries: Record<string, string | { label: string; fields: string[] }>,
) {
  for (const action of actions)
    for (const [field, item] of Object.entries(entries)) {
      const label = typeof item === 'string' ? item : item.label;
      const key = `field.${action}.${field}`;
      fieldRequirementDefinitions.push({
        key,
        action,
        fields: typeof item === 'string' ? [field] : item.fields,
        label,
        module,
      });
      select(
        key,
        'field',
        `${action} · ${label}`,
        'optional',
        ['optional', 'warning', 'required'],
        [module],
        '保存后新动作与相关资料组编辑生效；不追溯历史单据',
      );
    }
}
fields(['contact.create', 'contact.update'], 'customer_map', {
  contactMethods: { label: '电话/邮箱/微信至少一种', fields: ['phone', 'email', 'wechat'] },
  title: '职称',
  ownerAccountId: '负责人',
});
fields(['opportunity.create', 'opportunity.update'], 'opportunity', {
  expectedCloseDate: '预计成交日期',
  nextActionSummary: '下一步内容',
  nextActionDueDate: '下一步日期',
});
fields(['contract.create', 'contract.update', 'contract.sign'], 'contract', {
  paymentTerms: '付款条款',
  deliveryRequirement: '交付要求',
  acceptanceRequirement: '验收要求',
});
fields(['procurement.create', 'procurement.update'], 'procurement', {
  expectedDeliveryDate: '预计到货日',
  remark: '采购说明',
});
fields(['delivery.create', 'delivery.update'], 'delivery', {
  recipientName: '收件人',
  recipientPhone: '电话',
  shippingAddress: '地址',
  carrierName: '承运商',
  trackingNo: '物流单号',
});
fields(['delivery.receive'], 'delivery', { recipientSignName: '签收人', notes: '签收备注' });
fields(['service.create'], 'service', {
  scheduledAt: '预约时间',
});
fields(['service.update'], 'service', { scheduledAt: '预约时间' });
fields(['service.action'], 'service', { result: '处理结果', nextAction: '下一步' });

export const businessParameterDefinitions: readonly BusinessParameterDefinition[] = definitions;
export const businessParameterDefinitionMap = new Map(definitions.map((d) => [d.key, d]));
export const businessParameterDefaults = Object.fromEntries(
  definitions.map((d) => [d.key, d.defaultValue]),
) as Record<BusinessParameterKey, BusinessParameterValue>;
export interface BusinessParameterSnapshot {
  values: Record<BusinessParameterKey, BusinessParameterValue>;
  tokens: Record<BusinessParameterKey, string | null>;
  updated: Record<BusinessParameterKey, { at: string; by: number } | null>;
}
export function parseBusinessParameterValue(key: string, value: unknown): BusinessParameterValue {
  const d = businessParameterDefinitionMap.get(key);
  if (!d) throw new Error(`未知业务参数：${key}`);
  if (value === null && d.nullable) return null;
  if (
    d.type === 'productStock' &&
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length <= 5000 &&
    Object.entries(value).every(
      ([id, v]) =>
        /^[1-9]\d*$/.test(id) &&
        Number.isSafeInteger(Number(id)) &&
        typeof v === 'number' &&
        Number.isSafeInteger(v) &&
        v >= 0 &&
        v <= 1_000_000_000,
    )
  )
    return value as Record<string, number>;
  if (d.type === 'boolean' && typeof value === 'boolean') return value;
  if (d.type === 'select' && d.options?.some((o) => o.value === value))
    return value as string | number;
  if (
    d.type === 'number' &&
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= (d.min ?? 0) &&
    value <= (d.max ?? Number.MAX_SAFE_INTEGER)
  )
    return value;
  if (
    d.type === 'breakpoints' &&
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 5 &&
    value.every(
      (v, i) =>
        typeof v === 'number' &&
        Number.isSafeInteger(v) &&
        v >= (d.min ?? 1) &&
        v <= (d.max ?? 36500) &&
        (i === 0 || v > value[i - 1]),
    )
  )
    return value as number[];
  throw new Error(`业务参数值无效：${d.label}`);
}
export const saveBusinessParametersSchema = z
  .object({
    group: z.enum(
      businessParameterGroups.map((g) => g.key) as [
        BusinessParameterGroup,
        ...BusinessParameterGroup[],
      ],
    ),
    changes: z.record(z.string(), z.unknown()),
    expectedTokens: z.record(z.string(), z.string().nullable()),
    reason: z.string().trim().min(1).max(1000),
    requestId: z.string().uuid(),
  })
  .strict()
  .superRefine((input, ctx) => {
    const keys = Object.keys(input.changes);
    if (!keys.length || keys.length > 150)
      ctx.addIssue({ code: 'custom', message: '请选择要修改的参数' });
    for (const key of keys) {
      const definition = businessParameterDefinitionMap.get(key);
      if (!definition || definition.group !== input.group || !(key in input.expectedTokens)) {
        ctx.addIssue({ code: 'custom', path: ['changes', key], message: '参数分组或版本无效' });
        continue;
      }
      try {
        parseBusinessParameterValue(key, input.changes[key]);
      } catch (error) {
        ctx.addIssue({ code: 'custom', path: ['changes', key], message: (error as Error).message });
      }
    }
    if (Object.keys(input.expectedTokens).some((key) => !keys.includes(key)))
      ctx.addIssue({ code: 'custom', message: '版本范围须与修改参数一致' });
  });
export type SaveBusinessParametersRequest = z.infer<typeof saveBusinessParametersSchema>;
export const businessAccountingBaselines = [
  { label: '应收/未收/结清', value: '合同金额 amount_cents' },
  { label: '利润销售基准', value: '实际合同额 actual_amount_cents' },
  { label: '利润归属期间', value: '合同号年月' },
  { label: '成本与分摊', value: '现有可追溯采购与库存成本；缺成本待核对' },
  { label: '经营费用', value: '现有月费用及确认规则' },
] as const;
