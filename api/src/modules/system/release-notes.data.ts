import { z } from 'zod';
import { PERMISSION_MODULES, releaseIdSchema } from '@ruiding/shared';

const accessSchema = z
  .object({
    requiredModules: z.array(z.enum(PERMISSION_MODULES)),
    requiredAnyModules: z.array(z.enum(PERMISSION_MODULES)).min(1).optional(),
    requiresAdmin: z.boolean(),
    requiredContractFields: z.array(z.enum(['amount', 'actualAmount', 'buyer', 'paymentStatus'])),
  })
  .strict();
export const releaseManifestSchema = z
  .array(
    z
      .object({
        releaseId: releaseIdSchema,
        releasedAt: z.string().datetime(),
        items: z
          .array(
            z
              .object({
                id: releaseIdSchema,
                category: z.enum(['feature', 'fix', 'optimize']),
                title: z.string().trim().min(1).max(80),
                content: z.string().trim().min(1).max(1000),
                access: accessSchema,
              })
              .strict(),
          )
          .min(1)
          .refine((items) => new Set(items.map((i) => i.id)).size === items.length),
      })
      .strict(),
  )
  .refine((rows) => new Set(rows.map((r) => r.releaseId)).size === rows.length);
export type ReleaseDefinition = z.infer<typeof releaseManifestSchema>[number];

// SERVER ONLY. Deployment agents append grounded notes before building the target Worker.
export const RELEASE_NOTES = releaseManifestSchema.parse([
  {
    releaseId: '2026-10-26.1',
    releasedAt: '2026-10-26T00:45:00.000Z',
    items: [
      {
        id: 'release-history',
        category: 'feature',
        title: '系统设置里可以查看更新日志',
        content: '系统设置新增更新日志；确认读过后，同一账号换设备也不会重复提醒。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'private-feedback',
        category: 'feature',
        title: '可以提交问题和建议，查看答复',
        content:
          '可在系统设置提交问题和建议，查看管理员答复。反馈仅本人和管理员可见，可选择附带最近15条安全操作记录。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'feedback-handling',
        category: 'feature',
        title: '管理员可以处理反馈',
        content: '意见反馈中可查看全部提交、填写答复并调整处理状态，系统设置入口显示待评估数量。',
        access: { requiredModules: [], requiresAdmin: true, requiredContractFields: [] },
      },
      {
        id: 'first-password-refresh',
        category: 'fix',
        title: '修复首次修改密码后无法进入系统的问题',
        content: '首次修改临时密码后会重新读取账号状态，完成后可正常进入系统。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-26.2',
    releasedAt: '2026-10-26T11:41:15.000Z',
    items: [
      {
        id: 'contract-loading-feedback',
        category: 'optimize',
        title: '合同先显示主要信息，保存后及时提示',
        content:
          '合同主信息先显示，到款、售后等区域分别加载；保存成功后及时反馈，相关信息在后台更新。',
        access: { requiredModules: ['contract'], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'contract-save-consistency',
        category: 'fix',
        title: '修复合同保存后关联丢失和内容变旧的问题',
        content:
          '修复关联销售机会读取较慢时保存可能丢失关联，以及旧读取结果覆盖最新保存内容的问题。',
        access: { requiredModules: ['contract'], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'contract-margin-refresh',
        category: 'fix',
        title: '修改实际合同额后，毛利会自动更新',
        content: '修改实际合同额后，合同毛利自动刷新，避免继续显示旧结果。',
        access: {
          requiredModules: ['contract', 'procurement'],
          requiresAdmin: false,
          requiredContractFields: ['actualAmount'],
        },
      },
      {
        id: 'list-return-prefetch',
        category: 'optimize',
        title: '返回列表时保留原来的筛选和位置',
        content:
          '从详情返回主要列表时保留筛选、页码和浏览位置；常用页面少量预加载，前台查询和保存优先处理。',
        access: {
          requiredModules: [],
          requiredAnyModules: [
            'contract',
            'payment',
            'research',
            'opportunity',
            'asset',
            'service',
            'procurement',
            'delivery',
            'inventory',
            'work',
            'customer_map',
          ],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
      {
        id: 'detail-region-loading',
        category: 'optimize',
        title: '详情分开加载，哪里失败就在哪里重试',
        content:
          '设备、售后、商机、供应商、库存、采购与交付详情分别加载主信息和附属内容，读取失败可在对应区域重试。',
        access: {
          requiredModules: [],
          requiredAnyModules: [
            'asset',
            'service',
            'opportunity',
            'procurement',
            'inventory',
            'delivery',
          ],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
      {
        id: 'contribution-pagination-reuse',
        category: 'optimize',
        title: '贡献分析翻页时减少重复加载',
        content: '品牌与单品贡献分析的本地翻页复用当前结果，减少重复读取。',
        access: {
          requiredModules: ['monthly_profit'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
    ],
  },
  {
    releaseId: '2026-10-26.3',
    releasedAt: '2026-10-26T12:17:00.000Z',
    items: [
      {
        id: 'business-undo',
        category: 'feature',
        title: '录错的合同、到款、发货和收货可以按步骤撤回',
        content:
          '管理员可在操作记录或全局联查里撤回误录的到款、发货和收货确认，也可以撤销合同签署、开始执行、完成或作废。\n如果后面还有业务没处理，要先撤回后面的操作。部分历史合同不支持撤销，系统会说明原因。',
        access: { requiredModules: [], requiresAdmin: true, requiredContractFields: [] },
      },
      {
        id: 'asset-maintenance',
        category: 'feature',
        title: '设备可以设置耗材更换和校准提醒',
        content:
          '在设备详情里按需添加维护项目和周期，提前30天提醒合同负责人和管理员。\n可以记录跟进、暂缓处理、确认完成，也可以关联商机或售后工单。不需要维护计划的设备可以不填。',
        access: { requiredModules: ['asset'], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'product-maintenance-defaults',
        category: 'feature',
        title: '同型号设备可以带入统一的维护项目',
        content:
          '管理员可在产品型号里设置常用的耗材更换、校准项目，再带入尚未配置的设备。\n带入后每台设备可以单独调整；修改型号配置不会覆盖设备已有的维护计划。',
        access: { requiredModules: [], requiresAdmin: true, requiredContractFields: [] },
      },
      {
        id: 'business-data-export',
        category: 'feature',
        title: '可以按业务范围导出Excel，默认隐藏客户身份',
        content:
          '在系统设置的“数据导出”里选择需要的数据。默认勾选“是否脱敏后导出”，业务数据和客户身份对照表分开下载。\n取消勾选后，可以导出原始数据。能导出哪些内容和金额，仍按你已有的查看权限决定。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'navigation-customization',
        category: 'feature',
        title: '左侧菜单可以按自己的习惯调整',
        content:
          '在系统设置的“UI设置”里，可以修改菜单分组名称、调整顺序、移动模块和设置折叠。\n设置只影响自己的账号，需要时可以恢复默认。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'list-customization',
        category: 'feature',
        title: '常用列表可以调整显示列',
        content:
          '12个主要列表支持选择显示哪些列、调整顺序、修改列名和列宽。可在列表旁直接调整，也可在“UI设置”里集中设置。\n部分列表去掉了重复的“查看”按钮，点击一行就能打开详情。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'list-system-defaults',
        category: 'feature',
        title: '管理员可以设置大家共用的列表默认样式',
        content: '管理员可以把列表列设置保存为全员默认。每个人仍可按自己的习惯单独调整。',
        access: { requiredModules: [], requiresAdmin: true, requiredContractFields: [] },
      },
      {
        id: 'customer-map-width',
        category: 'optimize',
        title: '客户组织树可以拖宽，方便看清名称',
        content:
          '拖动组织树和关系图之间的分隔条，就能调整宽度；双击可以恢复默认。\n全局联查入口移到右侧，给客户名称留出更多空间。',
        access: {
          requiredModules: ['customer_map'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
      {
        id: 'mobile-business-browsing',
        category: 'optimize',
        title: '手机上查看合同、联系人、库存和客户更方便',
        content:
          '手机上，合同和联系人用卡片展示；库存按型号分组，可继续查看每台设备。\n客户地图可以逐层进入机构，查看客户详情。表格、表单和弹窗也调整了小屏显示。',
        access: {
          requiredModules: [],
          requiredAnyModules: ['contract', 'research', 'inventory', 'customer_map'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
      {
        id: 'fullscreen-view',
        category: 'feature',
        title: '右上角可以切换全屏查看',
        content:
          '点击右上角的全屏按钮，可以扩大查看区域。浏览器不支持全屏时，会尽量扩大页面，并保留退出入口。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'release-note-details',
        category: 'optimize',
        title: '更新日志先看标题，展开再看详情',
        content:
          '每条更新先显示标题，点击后展开详细说明。更新弹窗和历史日志都按这个方式显示，近期已上线的功能说明也补在这里。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-27.1',
    releasedAt: '2026-10-27T04:00:00.000Z',
    items: [
      {
        id: 'legacy-service-without-contract',
        category: 'feature',
        title: '没有录入合同，也能直接新建售后',
        content:
          '售后中心新建售后时可以选“没有合同，新建设备”。\n填写客户（可不填）和产品型号（必填），序列号可不填；系统会自动在设备台账建一条“客户口述”设备并关联到本售后。\n还可以填写历史合同号或备注，方便记录 2025 年等未录入系统的老合同。产品型号找不到时，可以在弹窗里直接新建产品。\n新建售后需要售后编辑权限；新建客户、产品仍按对应模块的权限执行。',
        access: { requiredModules: ['service'], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-27.2',
    releasedAt: '2026-10-27T06:00:00.000Z',
    items: [
      {
        id: 'notification-status-order',
        category: 'optimize',
        title: '通知列表按状态排序',
        content:
          '通知中心默认把已解决的通知排到最后。\n未解决的通知里，未读排在已读前面；同一状态内仍按提醒时间从新到旧排列。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-28.1',
    releasedAt: '2026-10-28T12:25:00.000Z',
    items: [
      {
        id: 'security-maintenance',
        category: 'fix',
        title: '完成系统基础组件安全维护',
        content:
          '更新系统使用的基础组件，修复已公开的安全问题。合同、回款、库存和售后等业务操作及现有账号权限保持不变，无需重新录入数据。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-28.2',
    releasedAt: '2026-10-28T11:00:00.000Z',
    items: [
      {
        id: 'service-customer-display',
        category: 'fix',
        title: '无合同售后可以查看和补录客户',
        content:
          '修复无合同售后已选客户却显示“未填写”的问题，现在列表、详情和客户搜索会读取设备上的客户。新建时输入客户名称后，需要从下拉列表点选，避免名称未选中就提交。无合同售后详情的设备下新增“补录/修改客户”，保存后同步更新设备台账；需要售后和设备编辑权限。客户暂时不清楚的旧记录，请核实后再补录。',
        access: { requiredModules: ['service'], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-30.3',
    releasedAt: '2026-10-30T09:00:00.000Z',
    items: [
      {
        id: 'service-detail-redesign',
        category: 'optimize',
        title: '售后工单详情全新改版并支持填写联系人',
        content:
          '售后工单详情页面重构为全新双栏布局：顶部突出售后类型、预约时间、服务方式及服务设备四大核心指标；左侧整合基础信息、关联设备与合同及问题描述，清晰展示工单主题、编号（支持一键复制）、服务方式、服务地区及客户单位；右侧精简展示四阶段处理进度条（创建工单、工程师待处理、处理中、处理完成）与处理记录。\n同时，发起售后服务与详情编辑支持选填联系人，支持优先筛选客户联系人或新建联系人，工单详情中可直接查看联系人电话与邮箱。',
        access: { requiredModules: ['service'], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-30.4',
    releasedAt: '2026-10-30T11:17:35.000Z',
    items: [
      {
        id: 'customer-analysis-clues',
        category: 'feature',
        title: '客户分析增加分级和跟进线索',
        content:
          '客户按历史成交金额统一分为 A、B、C 类，搜索或翻页不改变等级。可查看高价值客户静默、重点用户跟进和采购金额骤降线索，调整提示阈值并导出。同比需足够历史；查看需要合同与金额权限，买方相关线索还需买方权限。',
        access: {
          requiredModules: ['contract'],
          requiresAdmin: false,
          requiredContractFields: ['amount'],
        },
      },
      {
        id: 'product-analysis-clues',
        category: 'feature',
        title: '品牌单品可查看长库龄和维修线索',
        content:
          '品牌与单品贡献增加 A/B/C 分级、长库龄无成交和维修频次偏高线索，可调阈值并导出。已锁库待发的货物不计入可用库存。需要月度利润查看权限；库存和维修数据分别需要库存、售后查看权限。',
        access: {
          requiredModules: ['monthly_profit'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
      {
        id: 'monthly-profit-analysis-clues',
        category: 'feature',
        title: '月报可查看费用覆盖和量价成本变化',
        content:
          '月度利润默认查看最近完整月份，增加费用覆盖率、毛利变化提示及量价成本拆解。缺成本或费用未确认会提示待核实，不推算完整利润。导出全月合同毛利和单列月费用，不向合同分摊费用。沿用月度利润查看权限。',
        access: {
          requiredModules: ['monthly_profit'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
      {
        id: 'receivable-overdue-clues',
        category: 'fix',
        title: '部分收款也会准确显示逾期',
        content:
          '修复部分收款期次逾期天数为零的漏报。应收货款增加按付款计划逾期、签收后未收时长和买方垫资敞口，可调天数并导出本页明细。需要回款及合同金额查看权限；买方敞口还需买方查看权限。多个买方且金额归属不明的合同暂不纳入敞口。',
        access: {
          requiredModules: ['payment'],
          requiresAdmin: false,
          requiredContractFields: ['amount'],
        },
      },
    ],
  },
  {
    releaseId: '2026-10-30.5',
    releasedAt: '2026-10-30T11:47:00.000Z',
    items: [
      {
        id: 'customer-rfm-only-segments',
        category: 'optimize',
        title: '客户分析统一使用 RFM 分层',
        content:
          '客户分析移除 A/B/C 分类，保留 RFM 分层与历史成交集中度。静默和重点跟进线索中的高额客户，统一按所选观察期的 RFM 高额金额阈值判断；观察期无成交的客户仍可在原分层中查看。导出同步使用 RFM 分层。查看仍需合同与金额权限，买方相关线索还需买方权限。',
        access: {
          requiredModules: ['contract'],
          requiresAdmin: false,
          requiredContractFields: ['amount'],
        },
      },
      {
        id: 'product-sales-margin-categories',
        category: 'optimize',
        title: '品牌与单品按销售额和毛利率分类',
        content:
          '品牌与单品贡献将 A/B/C 改为销售额高低与毛利率高低的四类标签，亏损、未成交、成本待核对单独显示。在“阈值设置”中可修改两项分界，支持取消和恢复默认；品牌与单品分别保存，仅对当前账号、当前浏览器生效。图表分界线、明细、详情和导出同步更新。毛利尚未扣除公司费用和未登记的售后成本。查看仍需月度利润权限，库存与维修仍分别受原权限限制。',
        access: {
          requiredModules: ['monthly_profit'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
    ],
  },
  {
    releaseId: '2026-10-30.6',
    releasedAt: '2026-10-30T11:53:20.000Z',
    items: [
      {
        id: 'monthly-remove-expense-coverage',
        category: 'optimize',
        title: '月度利润移除费用覆盖率区域',
        content:
          '月度利润页面移除费用覆盖率整块区域，包括其中的综合毛利率比较和经营提示。原有费用录入、利润汇总、趋势图、量价成本拆解及导出继续保留。查看与录入仍沿用现有月度利润权限。',
        access: {
          requiredModules: ['monthly_profit'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
    ],
  },
  {
    releaseId: '2026-10-30.7',
    releasedAt: '2026-10-30T12:30:00.000Z',
    items: [
      {
        id: 'rfm-ui-threshold-redesign',
        category: 'optimize',
        title: 'RFM 客户分析视觉美化与阈值白话双列重构',
        content:
          'RFM 客户分析页面升级为现代化概览卡片，布局更清晰。阈值设置弹窗重构为双列布局，使用“大客户沉睡天数”、“采购断崖报警降幅”等通俗业务语言；已彻底剔除不适用的渠道联动规则。支持按账号本地保存阈值与一键恢复默认。需要合同及金额权限。',
        access: {
          requiredModules: ['contract'],
          requiresAdmin: false,
          requiredContractFields: ['amount'],
        },
      },
      {
        id: 'monthly-profit-decomp-executive-board',
        category: 'optimize',
        title: '月度利润量价成本拆解升级为可视化等式看板',
        content:
          '月度利润中的量价成本拆解重构为现代化看板，通过公式卡片直观呈现销售额变化的驱动因素：单价涨跌、销量增减、新业务/非标及整单打包差额；采购到岸成本独立列出监控，并提供通俗业务说明与对比引导。需要月度利润查看权限。',
        access: {
          requiredModules: ['monthly_profit'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
      {
        id: 'profit-contribution-ui-refinement',
        category: 'optimize',
        title: '品牌与产品贡献分析视觉与图表排布优化',
        content:
          '品牌与单品利润贡献分析页面优化概览卡片与图表交互，强化销售额×毛利率四分类散点图体验，适配移动端和桌面端排布。需要月度利润查看权限。',
        access: {
          requiredModules: ['monthly_profit'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
    ],
  },
  {
    releaseId: '2026-10-31.1',
    releasedAt: '2026-10-31T06:00:00.000Z',
    items: [
      {
        id: 'monthly-profit-decomposition-fullscreen',
        category: 'optimize',
        title: '量价成本拆解改为全屏查看',
        content:
          '月度利润中的“量价成本拆解”改为全屏窗口，公式卡片和对比明细有更多展示空间。点击右上角关闭或按 Esc 返回月报。需要月度利润查看权限。',
        access: {
          requiredModules: ['monthly_profit'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
    ],
  },
  {
    releaseId: '2026-10-31.2',
    releasedAt: '2026-10-31T06:46:52.700Z',
    items: [
      {
        id: 'design-optimization',
        category: 'optimize',
        title: '优化设计',
        content: '优化设计。各功能仍按现有账号权限使用。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-31.3',
    releasedAt: '2026-10-31T11:23:52.159Z',
    items: [
      {
        id: 'service-contact-organization-entry',
        category: 'fix',
        title: '售后可直接选择和新增联系人、机构',
        content:
          '有售后编辑权限即可在售后中搜索、选择和新增联系人；无合同新建设备时也可选择、新增客户机构。新增后自动选用，仍保留查重提示。无需开放客户与机构模块权限，也不会获得该模块的修改、归档权限。',
        access: { requiredModules: ['service'], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-31.4',
    releasedAt: '2026-10-31T11:34:45.072Z',
    items: [
      {
        id: 'service-global-contact-search',
        category: 'fix',
        title: '修复无合同售后搜不到联系人的问题',
        content:
          '有售后编辑权限时，选择客户后仍可按姓名搜索并选择已有联系人，不再因联系人未登记在该客户机构下而被过滤。新建联系人仍默认填入所选机构，账号原有权限不变。',
        access: { requiredModules: ['service'], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-31.5',
    releasedAt: '2026-10-31T11:43:00.008Z',
    items: [
      {
        id: 'service-required-customer-contact',
        category: 'optimize',
        title: '新建售后须填写客户和联系人',
        content:
          '有售后编辑权限新建售后时，选择合同或已有设备后必须选择联系人；无合同新建设备时，客户和联系人均为必填。请从下拉框选择或新建成功后选用，仅输入名称不能提交。历史记录及详情修改不强制补填，原账号权限不变。',
        access: { requiredModules: ['service'], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: '2026-10-31.7',
    releasedAt: '2026-10-31T12:02:27.151Z',
    items: [
      {
        id: 'service-entry-approved',
        category: 'optimize',
        title: '售后客户与联系人录入优化',
        content:
          '新建售后时，可直接搜索、选择或新增客户和联系人，新增后自动选用。选择客户后，仍可按姓名搜索已有联系人。\n\n已有合同或设备的售后，联系人为必填；无合同新建设备时，客户和联系人均为必填。请从下拉列表选择或新建后选用，仅输入名称不能提交。历史记录不要求补填。',
        access: {
          requiredModules: ['service'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
    ],
  },
  {
    releaseId: '2026-11-03.1',
    releasedAt: '2026-11-03T02:43:12.000Z',
    items: [
      {
        id: 'contract-invoice-info',
        category: 'feature',
        title: '合同新增发票信息',
        content:
          '合同详情的质保信息上方新增发票信息，可填写开票时间、选择专票或普票，并记录发票号。三项均为选填，保存后可继续修改或清空。',
        access: {
          requiredModules: ['contract'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
    ],
  },
  {
    releaseId: '2026-11-04.1',
    releasedAt: '2026-11-04T02:09:12.817Z',
    items: [
      {
        id: 'public-acquisition-research',
        category: 'feature',
        title: '新增公开信息获客研究',
        content:
          '客户与商机中新增“公开信息获客”，可查看33组产品用途覆盖、待核实候选、来源证据、未知项、下一步和同一项目的变化历史。当前研究服务尚未配置，暂不能执行搜索；配置并完成两轮真实验证后，才可启用每日运行。',
        access: {
          requiredModules: [],
          requiredAnyModules: ['opportunity', 'research'],
          requiresAdmin: false,
          requiredContractFields: [],
        },
      },
    ],
  },
]);
