import { z } from 'zod';

export const dataQualitySeveritySchema = z.enum(['error', 'warning', 'info']);
export type DataQualitySeverity = z.infer<typeof dataQualitySeveritySchema>;

export const dataQualityCategorySchema = z.enum([
  'org',
  'contact',
  'opportunity',
  'contract',
  'payment',
  'asset',
  'service',
]);
export type DataQualityCategory = z.infer<typeof dataQualityCategorySchema>;

export const dataQualityEntityTypeSchema = z.enum([
  'organization_unit',
  'contact',
  'opportunity',
  'contract',
  'payment_installment',
  'asset',
  'service_case',
]);
export type DataQualityEntityType = z.infer<typeof dataQualityEntityTypeSchema>;

export const dataQualityRuleCodeSchema = z.enum([
  'duplicate_organization',
  'org_missing_region',
  'key_org_without_owner',
  'key_org_without_contact',
  'org_archived_parent',
  'duplicate_contact_channel',
  'contact_without_primary',
  'contact_without_channel',
  'contact_stale',
  'opp_no_product',
  'opp_no_stakeholder',
  'opp_no_decision_maker',
  'opp_no_next_action',
  'opp_stale',
  'opp_expected_close_past',
  'opp_amount_without_override',
  'contract_amount_mismatch',
  'contract_missing_required_party',
  'contract_item_amount_mismatch',
  'payment_plan_mismatch',
  'payment_over_collection',
  'payment_overdue',
  'asset_duplicate_serial',
  'asset_contract_qty_incomplete',
  'asset_missing_serial',
  'asset_date_sequence_invalid',
  'asset_age_over_5y',
  'asset_maintenance_overdue',
  'asset_warranty_expiring',
  'service_high_priority_stale',
  'service_scheduled_past',
  'service_resolved_not_closed',
  'service_fee_incomplete',
  'service_closed_pending_task',
]);
export type DataQualityRuleCode = z.infer<typeof dataQualityRuleCodeSchema>;

export const DATA_QUALITY_RULE_META: Record<
  DataQualityRuleCode,
  {
    category: DataQualityCategory;
    severity: DataQualitySeverity;
    module:
      | 'customer_map'
      | 'opportunity'
      | 'contract'
      | 'asset'
      | 'service';
    title: string;
    description: string;
    suggestion: string;
    entityType: DataQualityEntityType;
  }
> = {
  duplicate_organization: {
    category: 'org',
    severity: 'warning',
    module: 'customer_map',
    title: '潜在重复机构',
    description: '同级规范名或别名相似',
    suggestion: '核实是否为同一机构，必要时维护别名或合并',
    entityType: 'organization_unit',
  },
  org_missing_region: {
    category: 'org',
    severity: 'info',
    module: 'customer_map',
    title: '缺省省市',
    description: '机构未填写省份或城市',
    suggestion: '补充省市信息以便区域统计与筛选',
    entityType: 'organization_unit',
  },
  key_org_without_owner: {
    category: 'org',
    severity: 'warning',
    module: 'customer_map',
    title: '重点机构缺负责人',
    description: '重点机构未指定销售负责人',
    suggestion: '在客户地图中指定负责人',
    entityType: 'organization_unit',
  },
  key_org_without_contact: {
    category: 'org',
    severity: 'warning',
    module: 'customer_map',
    title: '重点机构无联系人',
    description: '重点机构下没有当前任职联系人',
    suggestion: '补充联系人并建立任职关系',
    entityType: 'organization_unit',
  },
  org_archived_parent: {
    category: 'org',
    severity: 'error',
    module: 'customer_map',
    title: '上级机构已停用',
    description: '当前机构仍在使用，但其上级机构已归档',
    suggestion: '调整机构归属，或恢复上级机构',
    entityType: 'organization_unit',
  },
  duplicate_contact_channel: {
    category: 'contact',
    severity: 'warning',
    module: 'customer_map',
    title: '潜在重复联系人',
    description: '手机号、邮箱或微信与其他联系人相同',
    suggestion: '核实是否为同一人，勿自动合并',
    entityType: 'contact',
  },
  contact_without_primary: {
    category: 'contact',
    severity: 'warning',
    module: 'customer_map',
    title: '无主要任职联系人',
    description: '联系人没有当前主要任职',
    suggestion: '指定主要任职机构',
    entityType: 'contact',
  },
  contact_without_channel: {
    category: 'contact',
    severity: 'warning',
    module: 'customer_map',
    title: '缺联系方式联系人',
    description: '电话、邮箱和微信均为空',
    suggestion: '补充至少一种联系方式',
    entityType: 'contact',
  },
  contact_stale: {
    category: 'contact',
    severity: 'warning',
    module: 'customer_map',
    title: '长时间未联系',
    description: '超过 180 天未更新联系记录',
    suggestion: '安排跟进或更新最后联系时间',
    entityType: 'contact',
  },
  opp_no_product: {
    category: 'opportunity',
    severity: 'warning',
    module: 'opportunity',
    title: '商机无产品',
    description: '开放商机未添加任何产品',
    suggestion: '补充意向产品',
    entityType: 'opportunity',
  },
  opp_no_stakeholder: {
    category: 'opportunity',
    severity: 'warning',
    module: 'opportunity',
    title: '商机无相关人员',
    description: '进行中的商机还没有登记相关人员',
    suggestion: '补充关键相关人员',
    entityType: 'opportunity',
  },
  opp_no_decision_maker: {
    category: 'opportunity',
    severity: 'warning',
    module: 'opportunity',
    title: '商机无决策者',
    description: '开放商机未登记决策者角色',
    suggestion: '补充决策人',
    entityType: 'opportunity',
  },
  opp_no_next_action: {
    category: 'opportunity',
    severity: 'warning',
    module: 'opportunity',
    title: '商机缺下一步',
    description: '开放商机未填写下一步行动',
    suggestion: '填写下一步行动与截止日期',
    entityType: 'opportunity',
  },
  opp_stale: {
    category: 'opportunity',
    severity: 'warning',
    module: 'opportunity',
    title: '商机停滞',
    description: '超过阶段阈值无有意义活动',
    suggestion: '安排跟进或更新阶段',
    entityType: 'opportunity',
  },
  opp_expected_close_past: {
    category: 'opportunity',
    severity: 'warning',
    module: 'opportunity',
    title: '预计成交已过',
    description: '预计成交日期早于今天',
    suggestion: '更新预计成交日期或调整状态',
    entityType: 'opportunity',
  },
  opp_amount_without_override: {
    category: 'opportunity',
    severity: 'error',
    module: 'opportunity',
    title: '金额与产品合计不一致',
    description: '商机金额与产品合计不一致，且未填写原因',
    suggestion: '核对产品金额，或填写改金额的原因',
    entityType: 'opportunity',
  },
  contract_amount_mismatch: {
    category: 'contract',
    severity: 'error',
    module: 'contract',
    title: '合同金额不一致',
    description: '已签署合同总额与明细合计不一致',
    suggestion: '核对合同金额与明细行',
    entityType: 'contract',
  },
  contract_missing_required_party: {
    category: 'contract',
    severity: 'warning',
    module: 'contract',
    title: '合同缺角色方',
    description: '已签署合同缺少销售方/购买方/最终用户',
    suggestion: '补充销售方、购买方和最终用户',
    entityType: 'contract',
  },
  contract_item_amount_mismatch: {
    category: 'contract',
    severity: 'error',
    module: 'contract',
    title: '合同行金额异常',
    description: '明细行金额不等于数量×单价',
    suggestion: '修正明细行金额或单价',
    entityType: 'contract',
  },
  payment_plan_mismatch: {
    category: 'payment',
    severity: 'warning',
    module: 'contract',
    title: '回款计划差异',
    description: '回款计划合计与合同金额不一致',
    suggestion: '调整回款计划期次',
    entityType: 'contract',
  },
  payment_over_collection: {
    category: 'payment',
    severity: 'error',
    module: 'contract',
    title: '回款超收',
    description: '某期次有效实收超过计划金额',
    suggestion: '核对回款记录，必要时冲销更正',
    entityType: 'payment_installment',
  },
  payment_overdue: {
    category: 'payment',
    severity: 'warning',
    module: 'contract',
    title: '回款逾期',
    description: '计划到期且未足额回款',
    suggestion: '跟进催收或更新计划',
    entityType: 'payment_installment',
  },
  asset_duplicate_serial: {
    category: 'asset',
    severity: 'warning',
    module: 'asset',
    title: '重复序列号候选',
    description: '序列号与其他设备相同',
    suggestion: '核实设备台账，勿自动合并',
    entityType: 'asset',
  },
  asset_contract_qty_incomplete: {
    category: 'asset',
    severity: 'warning',
    module: 'asset',
    title: '合同数量未生成完',
    description: '我方合同设备生成数量不足',
    suggestion: '按合同明细继续生成设备',
    entityType: 'contract',
  },
  asset_missing_serial: {
    category: 'asset',
    severity: 'warning',
    module: 'asset',
    title: '缺序列号',
    description: '我方合同设备未填写序列号',
    suggestion: '补充设备序列号',
    entityType: 'asset',
  },
  asset_date_sequence_invalid: {
    category: 'asset',
    severity: 'error',
    module: 'asset',
    title: '日期逆序',
    description: '采购/交付/安装/验收日期顺序异常',
    suggestion: '按时间顺序修正日期',
    entityType: 'asset',
  },
  asset_age_over_5y: {
    category: 'asset',
    severity: 'info',
    module: 'asset',
    title: '设备超过 5 年',
    description: '采购或交付日期超过 5 年',
    suggestion: '评估维保与更换计划',
    entityType: 'asset',
  },
  asset_maintenance_overdue: {
    category: 'asset',
    severity: 'warning',
    module: 'asset',
    title: '长期未维护',
    description: '下次维保日期已过',
    suggestion: '安排保养或更新维保计划',
    entityType: 'asset',
  },
  asset_warranty_expiring: {
    category: 'asset',
    severity: 'info',
    module: 'asset',
    title: '即将过保',
    description: '保修将在 30 天内到期',
    suggestion: '提前沟通续保或延保',
    entityType: 'asset',
  },
  service_high_priority_stale: {
    category: 'service',
    severity: 'warning',
    module: 'service',
    title: '高优先级长期未处理',
    description: '高/紧急优先级超过 7 天未关闭',
    suggestion: '加快处理或更新状态',
    entityType: 'service_case',
  },
  service_scheduled_past: {
    category: 'service',
    severity: 'warning',
    module: 'service',
    title: '预约时间已过',
    description: '售后已预约，但预约时间已经过去',
    suggestion: '更新预约时间，或改为处理中',
    entityType: 'service_case',
  },
  service_resolved_not_closed: {
    category: 'service',
    severity: 'warning',
    module: 'service',
    title: '已解决未关闭',
    description: '售后已解决超过 14 天，但仍未关闭',
    suggestion: '确认后关闭售后单',
    entityType: 'service_case',
  },
  service_fee_incomplete: {
    category: 'service',
    severity: 'warning',
    module: 'service',
    title: '费用信息不完整',
    description: '收费类型为付费但缺少费用信息',
    suggestion: '补充预估或实际费用',
    entityType: 'service_case',
  },
  service_closed_pending_task: {
    category: 'service',
    severity: 'warning',
    module: 'service',
    title: '已关闭仍有待办',
    description: '工单已关闭但关联任务未完成',
    suggestion: '完成待办，或重新打开售后单',
    entityType: 'service_case',
  },
};

export const dataQualityIssueSchema = z.object({
  issueKey: z.string().min(1),
  ruleCode: dataQualityRuleCodeSchema,
  category: dataQualityCategorySchema,
  severity: dataQualitySeveritySchema,
  title: z.string(),
  summary: z.string(),
  suggestion: z.string(),
  entityType: dataQualityEntityTypeSchema,
  entityId: z.number().int().positive(),
  name: z.string(),
  href: z.string(),
  detectedValue: z.string().nullable(),
  updatedAt: z.string(),
  ownerAccountId: z.number().int().positive().nullable(),
});
export type DataQualityIssue = z.infer<typeof dataQualityIssueSchema>;

export const dataQualityIssuesQuerySchema = z.object({
  category: dataQualityCategorySchema.optional(),
  severity: dataQualitySeveritySchema.optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
export type DataQualityIssuesQuery = z.infer<typeof dataQualityIssuesQuerySchema>;

export const dataQualitySummarySchema = z.object({
  generatedAt: z.string(),
  total: z.number().int().nonnegative(),
  bySeverity: z.record(dataQualitySeveritySchema, z.number().int().nonnegative()),
  byCategory: z.record(dataQualityCategorySchema, z.number().int().nonnegative()),
});
export type DataQualitySummary = z.infer<typeof dataQualitySummarySchema>;

export const dataQualityIssuesListSchema = z.object({
  items: z.array(dataQualityIssueSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});
export type DataQualityIssuesList = z.infer<typeof dataQualityIssuesListSchema>;

export const dataQualityContextSchema = z.object({
  issueKey: z.string(),
  issue: dataQualityIssueSchema,
  context: z.record(z.string(), z.unknown()),
});
export type DataQualityContext = z.infer<typeof dataQualityContextSchema>;
