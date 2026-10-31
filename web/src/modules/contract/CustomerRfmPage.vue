<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import {
  ArrowDown,
  Close,
  DArrowLeft,
  DArrowRight,
  Document,
  Money,
  OfficeBuilding,
  QuestionFilled,
  Refresh,
  Setting,
  User,
} from '@element-plus/icons-vue';
import {
  beijingToday,
  RFM_SEGMENTS,
  DEFAULT_RFM_THRESHOLDS,
  rfmThresholdsSchema,
  type CustomerRfmFilters,
  type RfmCustomer,
  type RfmThresholds,
  type RfmSegment,
  type RfmSortBy,
  type RfmSortOrder,
} from '@ruiding/shared';
import { getCustomerRfm, getCustomerRfmDetails } from '@/api/customer-rfm';
import { useAuthStore } from '@/stores/auth';
import { money } from '@/utils/format';
import { downloadExportFile } from '@/lib/data-export-workbook';

interface SegmentMeta {
  key: RfmSegment;
  shortName: string;
  quadrant: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  theme: 'orange' | 'red' | 'blue' | 'green' | 'slate';
  colorHex: string;
}

interface StrategyInfo {
  name: string;
  description: string;
  actions: string[];
}

const STRATEGIES: Record<RfmSegment, StrategyInfo> = {
  '111': {
    name: '近期 · 高额 · 高频',
    description: '最近在规定时间内有成交，成交频次与成交金额均处于高位的核心标杆客户。',
    actions: [
      '安排高层定期互访与深度技术研讨，建立长期战略合作框架；',
      '优先提供新技术试用、备件快速响应及 VIP 绿色服务通道；',
      '挖掘多实验室、新课题组的横向设备需求，推动全案采购升级。',
    ],
  },
  '101': {
    name: '近期 · 高额 · 低频',
    description: '最近在规定时间内有成交，复购频次较低，但购买金额较高的重点客户。',
    actions: [
      '重点做好新设备安装培训与质保期回访，建立深厚信任；',
      '适时推荐配套分析模块、前处理设备及年度延保服务方案；',
      '协助用户申报科研成果或示范实验室，形成区域标杆示范。',
    ],
  },
  '110': {
    name: '近期 · 低额 · 高频',
    description: '最近在规定时间内有成交，成交频次较高，但单笔金额偏低的日常活跃客户。',
    actions: [
      '重点维护，安排客户回访，了解后续仪器采购与课题预算计划；',
      '推送高价值成套产品与整体解决方案，提升整机复购频次；',
      '由销售/技术方案团队制定专属跟进方案，巩固合作粘性。',
    ],
  },
  '100': {
    name: '近期 · 低额 · 低频',
    description: '近期有小额成交，合作刚刚起步或采购规模有限的初步合作客户。',
    actions: [
      '收集初次使用反馈，排查仪器使用障碍，建立良好初步印象；',
      '引导客户了解公司全系仪器与方案，寻找潜在增购契机；',
      '纳入定期行业资讯与应用文献推送群组，保持低成本持续触达。',
    ],
  },
  '011': {
    name: '长期 · 高额 · 高频',
    description: '历史复购频次与金额均极高，但超出近期阈值未再签约的核心老客户。',
    actions: [
      '立即组织销售主管与技术人员主动拜访，排查客户未复购原因；',
      '检查现有在役设备运行状态与售后满意度，提供免费巡检与保养；',
      '了解是否有新课题立项或设备更新换代补贴需求，积极介入商机。',
    ],
  },
  '001': {
    name: '长期 · 高额 · 低频',
    description: '较早前采购过高额设备，之后较长时间未产生新采购的设备更新周期老客户。',
    actions: [
      '根据设备服役年限（如3-5年），评估仪器折旧与以旧换新需求；',
      '推荐下一代新型号对比方案及性能提升报告，激发换代意愿；',
      '邀请参与新技术研讨会或行业用户会，重新建立关键商务联系。',
    ],
  },
  '010': {
    name: '长期 · 低额 · 高频',
    description: '历史上曾高频采购小单或耗材，但近期活跃度明显下降的沉睡老客户。',
    actions: [
      '电话回访实验员或采购负责人，了解常用耗材使用与库存消耗；',
      '推出老客户回馈、耗材满赠或促销活动，重新激活复购通道；',
      '确认采购人员是否发生岗位变更，及时更新关键联系人资料。',
    ],
  },
  '000': {
    name: '长期 · 低额 · 低频',
    description: '较早前有小额低频成交，长期未活跃的低价值边缘客户。',
    actions: [
      '采用企业微信或邮件低成本触达，推送通用促销产品与耗材目录；',
      '不投入过多一对一销售人力，保持基础客户信息留存；',
      '若客户主动咨询，由初级销售或客服承接初筛。',
    ],
  },
  no_period_orders: {
    name: '观察期无成交',
    description: '历史上有过签约记录，但在本次选定的观察期内无任何有效签约的历史客户。',
    actions: [
      '查看历史成交台账与设备档案，确认设备目前归属与运行状况；',
      '梳理是否有未结售后工单，解决历史遗留痛点与使用顾虑；',
      '根据历史采购类别，推荐相近耗材或下一代产品试用。',
    ],
  },
};

const OVERALL_STRATEGY: StrategyInfo = {
  name: '全部客户概览',
  description: '从最近成交、频次、金额三个维度全面评估客户价值，识别核心骨干与沉睡潜能。',
  actions: [
    '优先维护高频高额与高额客户，建立高层拜访与专属方案跟进机制；',
    '对近期低额高频客户加大整机与成套方案推广，提高客单价；',
    '对超出阈值的长期老客户按设备使用寿命分类排查，适时推进换代与巡检。',
  ],
};

const RECENT_SEGMENTS: SegmentMeta[] = [
  {
    key: '101',
    shortName: '高额 · 低频',
    quadrant: 'top-left',
    theme: 'orange',
    colorHex: '#F59E0B',
  },
  {
    key: '111',
    shortName: '高额 · 高频',
    quadrant: 'top-right',
    theme: 'red',
    colorHex: '#EF4444',
  },
  {
    key: '100',
    shortName: '低额 · 低频',
    quadrant: 'bottom-left',
    theme: 'blue',
    colorHex: '#3B82F6',
  },
  {
    key: '110',
    shortName: '低额 · 高频',
    quadrant: 'bottom-right',
    theme: 'green',
    colorHex: '#10B981',
  },
];

const LONG_SEGMENTS: SegmentMeta[] = [
  {
    key: '001',
    shortName: '高额 · 低频',
    quadrant: 'top-left',
    theme: 'orange',
    colorHex: '#F59E0B',
  },
  {
    key: '011',
    shortName: '高额 · 高频',
    quadrant: 'top-right',
    theme: 'red',
    colorHex: '#EF4444',
  },
  {
    key: '000',
    shortName: '低额 · 低频',
    quadrant: 'bottom-left',
    theme: 'blue',
    colorHex: '#3B82F6',
  },
  {
    key: '010',
    shortName: '低额 · 高频',
    quadrant: 'bottom-right',
    theme: 'green',
    colorHex: '#10B981',
  },
];

const auth = useAuthStore();
const canRead = computed(
  () => auth.canView('contract') && auth.canViewContractField('canViewAmount'),
);
const canReadBuyer = computed(() => auth.canViewContractField('canViewBuyer'));
const today = beijingToday();
const start = new Date(`${today}T00:00:00Z`);
start.setUTCMonth(start.getUTCMonth() - 12);
start.setUTCDate(start.getUTCDate() + 1);
const defaultStart = start.toISOString().slice(0, 10);
const range = ref<[string, string]>([defaultStart, today]);
const partyRole = ref<'end_user' | 'buyer'>('end_user');
const search = ref('');
const keyword = ref('');
const page = ref(1);
const pageSize = 20;
const settingsOpen = ref(false);

const activeTab = ref<'recent' | 'long'>('recent');
const selectedSegments = ref<Set<RfmSegment>>(new Set());
const isLeftCollapsed = ref(false);

const platformThresholds = computed<RfmThresholds>(() => ({
  ...DEFAULT_RFM_THRESHOLDS,
  recentDays: DEFAULT_RFM_THRESHOLDS.recentDays,
  frequentCount: DEFAULT_RFM_THRESHOLDS.frequentCount,
  highAmountCents: DEFAULT_RFM_THRESHOLDS.highAmountCents,
}));
const personalOverride = ref(false);
const storageKey = `crm:rfm-thresholds:${auth.account?.id}`;
function loadThresholds(): RfmThresholds {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored !== null) {
      const parsed = rfmThresholdsSchema.safeParse(JSON.parse(stored));
      if (!parsed.success) throw new Error('保存的阈值无效');
      personalOverride.value = true;
      return parsed.data;
    }
  } catch {
    ElMessage.warning('无法读取本机阈值，已使用默认值，可在阈值设置中重新保存');
  }
  return { ...platformThresholds.value };
}
const thresholds = ref<RfmThresholds>(loadThresholds());
const draft = reactive({
  silentDays: thresholds.value.silentDays,
  declinePercent: thresholds.value.declinePercent,
  recentDays: thresholds.value.recentDays,
  frequentCount: thresholds.value.frequentCount,
  highAmountYuan: thresholds.value.highAmountCents / 100,
});

function openSettings() {
  Object.assign(draft, {
    silentDays: thresholds.value.silentDays,
    declinePercent: thresholds.value.declinePercent,
    recentDays: thresholds.value.recentDays,
    frequentCount: thresholds.value.frequentCount,
    highAmountYuan: thresholds.value.highAmountCents / 100,
  });
  settingsOpen.value = true;
}

function resetSettings() {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    ElMessage.warning('浏览器无法清除个人覆盖，本次页面已跟随平台');
  }
  personalOverride.value = false;
  thresholds.value = { ...platformThresholds.value };
  Object.assign(draft, {
    silentDays: platformThresholds.value.silentDays,
    declinePercent: platformThresholds.value.declinePercent,
    recentDays: platformThresholds.value.recentDays,
    frequentCount: platformThresholds.value.frequentCount,
    highAmountYuan: platformThresholds.value.highAmountCents / 100,
  });
}

function saveSettings() {
  const parsed = rfmThresholdsSchema.safeParse({
    silentDays: draft.silentDays,
    declinePercent: draft.declinePercent,
    recentDays: draft.recentDays,
    frequentCount: draft.frequentCount,
    highAmountCents: Math.round(draft.highAmountYuan * 100),
  });
  if (!parsed.success) {
    ElMessage.error(parsed.error.issues[0]?.message ?? '请填写有效阈值');
    return;
  }
  thresholds.value = parsed.data;
  personalOverride.value = true;
  try {
    localStorage.setItem(storageKey, JSON.stringify(parsed.data));
  } catch {
    ElMessage.warning('阈值已应用，但浏览器未能保存；本次页面仍可使用');
  }
  settingsOpen.value = false;
}

const segmentFilterParam = computed(() => {
  if (selectedSegments.value.size === 0) return 'all';
  return Array.from(selectedSegments.value).join(',');
});

const sortBy = ref<RfmSortBy | undefined>('monetaryCents');
const sortOrder = ref<RfmSortOrder | undefined>('descending');

function handleSortChange({
  prop,
  order,
}: {
  column?: unknown;
  prop?: string;
  order?: 'ascending' | 'descending' | null;
}) {
  if (!order || !prop) {
    sortBy.value = undefined;
    sortOrder.value = undefined;
  } else {
    sortBy.value = prop as RfmSortBy;
    sortOrder.value = order;
  }
  page.value = 1;
}

const filters = computed<CustomerRfmFilters>(() => {
  const currentRange = range.value;
  const startDate = currentRange && currentRange[0] ? currentRange[0] : defaultStart;
  const endDate = currentRange && currentRange[1] ? currentRange[1] : today;
  return {
    partyRole: partyRole.value,
    startDate,
    endDate,
    ...thresholds.value,
    segment: segmentFilterParam.value,
    q: keyword.value,
    page: page.value,
    pageSize,
    sortBy: sortBy.value,
    sortOrder: sortOrder.value,
  };
});

const analysis = useQuery({
  queryKey: computed(() => ['customer-rfm', filters.value]),
  queryFn: ({ signal }) => getCustomerRfm(filters.value, signal),
  enabled: canRead,
  placeholderData: keepPreviousData,
  retry: false,
});
const report = computed(() => analysis.data.value);

function exportCsv() {
  if (!canRead.value || !report.value || analysis.isFetching.value || analysis.isError.value)
    return;
  // 使用服务端返回的完整筛选集合，导出不受当前页限制。
  const cell = (value: string | number) => {
    let text = String(value);
    if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const rows = [
    [
      '客户名',
      '机构路径',
      '视角',
      'R(天)',
      'F(份)',
      'M(元)',
      '历史累计贡献(元)',
      'RFM分层',
      '命中线索',
      '最近签约日期',
    ],
    ...report.value.points.map((row) => [
      row.name,
      row.organizationPath,
      report.value!.partyRole === 'buyer' ? '买方' : '最终用户',
      row.recencyDays,
      row.frequency,
      (row.monetaryCents / 100).toFixed(2),
      (row.lifetimeMonetaryCents / 100).toFixed(2),
      RFM_SEGMENTS.find((segment) => segment.key === row.segment)!.label,
      row.clues.join('；'),
      row.lastSignDate,
    ]),
  ];
  downloadExportFile(
    new Blob(['\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
    `客户RFM_${report.value.endDate}.csv`,
  );
}

const customer = ref<RfmCustomer | null>(null);
const detailPage = ref(1);
const drawerOpen = computed({
  get: () => customer.value !== null,
  set: (open) => {
    if (!open) customer.value = null;
  },
});
const detailFilters = computed(() => ({
  ...filters.value,
  customerId: customer.value?.customerId ?? 0,
  page: detailPage.value,
}));
const details = useQuery({
  queryKey: computed(() => ['customer-rfm-details', detailFilters.value]),
  queryFn: ({ signal }) => getCustomerRfmDetails(detailFilters.value, signal),
  enabled: computed(() => customer.value !== null && canRead.value),
  retry: false,
});

function onRangeChange() {
  selectedSegments.value = new Set();
  page.value = 1;
}

function selectCustomer(row: RfmCustomer) {
  customer.value = row;
  detailPage.value = 1;
}

const isTableHighlighted = ref(false);
let highlightTimer: ReturnType<typeof setTimeout> | undefined;

function scrollToCustomerTable() {
  const tableEl = document.querySelector('.rfm-table-card');
  if (tableEl) {
    tableEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    isTableHighlighted.value = true;
    if (highlightTimer) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      isTableHighlighted.value = false;
    }, 1800);
  }
}

function applySearch() {
  keyword.value = search.value.trim();
  page.value = 1;
}

function toggleSegment(key: RfmSegment) {
  const next = new Set(selectedSegments.value);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  selectedSegments.value = next;
  page.value = 1;
}

function resetSegments() {
  selectedSegments.value = new Set();
  page.value = 1;
}

watch(
  [partyRole, range, thresholds],
  () => {
    selectedSegments.value = new Set();
    page.value = 1;
    customer.value = null;
  },
  { deep: true },
);

const labels = Object.fromEntries(RFM_SEGMENTS.map((value) => [value.key, value.label])) as Record<
  RfmSegment,
  string
>;

const segmentCounts = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {};
  for (const s of report.value?.segments ?? []) {
    map[s.key] = s.count;
  }
  return map;
});

const totalScopeCustomers = computed(() => {
  return report.value?.allPoints?.length ?? report.value?.summary.customerCount ?? 0;
});

const currentTabSegments = computed<SegmentMeta[]>(() => {
  return activeTab.value === 'recent' ? RECENT_SEGMENTS : LONG_SEGMENTS;
});

const donutData = computed(() => {
  const metas = currentTabSegments.value;
  const items = metas.map((meta) => {
    const count = segmentCounts.value[meta.key] ?? 0;
    const pct = totalScopeCustomers.value > 0 ? (count / totalScopeCustomers.value) * 100 : 0;
    return {
      key: meta.key,
      label: meta.shortName,
      color: meta.colorHex,
      count,
      pct,
      pctFormatted: pct.toFixed(1),
    };
  });

  const tabTotal = items.reduce((acc, it) => acc + it.count, 0);

  const radius = 45;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const slices = items.map((it) => {
    const fraction = tabTotal > 0 ? it.count / tabTotal : 0;
    const strokeDash = fraction * circumference;
    const currentOffset = offset;
    offset += strokeDash;
    return {
      ...it,
      strokeDasharray: `${strokeDash} ${circumference}`,
      strokeDashoffset: -currentOffset,
    };
  });

  return {
    items,
    slices,
    tabTotal,
  };
});

const chart = computed(() => {
  const allPoints = report.value?.allPoints ?? report.value?.points ?? [];
  const maxR = Math.max(
    30,
    thresholds.value.recentDays,
    ...allPoints.map((point) => point.recencyDays),
  );
  const maxF = Math.max(
    2,
    thresholds.value.frequentCount,
    ...allPoints.map((point) => point.frequency),
  );
  const maxM = Math.max(1, ...allPoints.map((point) => point.monetaryCents));

  const hasSelection = selectedSegments.value.size > 0;

  return {
    maxR,
    maxF,
    rLine: 55 + (thresholds.value.recentDays / maxR) * 600,
    fLine: 270 - (thresholds.value.frequentCount / maxF) * 230,
    points: allPoints.map((point) => {
      const isSelected = !hasSelection || selectedSegments.value.has(point.segment);
      return {
        ...point,
        x: 55 + (point.recencyDays / maxR) * 600,
        y: 270 - (point.frequency / maxF) * 230,
        radius: 4 + Math.sqrt(point.monetaryCents / maxM) * 13,
        isSelected,
      };
    }),
  };
});

const activeStrategy = computed<StrategyInfo>(() => {
  if (selectedSegments.value.size === 0) {
    return OVERALL_STRATEGY;
  }
  if (selectedSegments.value.size === 1) {
    const key = Array.from(selectedSegments.value)[0];
    if (key && STRATEGIES[key]) {
      return STRATEGIES[key];
    }
    return OVERALL_STRATEGY;
  }
  return {
    name: `已选 ${selectedSegments.value.size} 个分群`,
    description: `已联合筛选并聚焦选中的 ${selectedSegments.value.size} 个客群，可查看综合运营指标与核心客户。`,
    actions: [
      '针对已选客群组合，按金额规模由高至低制定差异化跟进节奏；',
      '梳理多实验室横向设备配置，重点推进耗材连带与成套方案；',
      '安排专业销售与方案工程师协同回访，及时锁定采购排期。',
    ],
  };
});

const top5Customers = computed<RfmCustomer[]>(() => {
  return [...(report.value?.points ?? [])]
    .sort((a, b) => b.monetaryCents - a.monetaryCents || b.frequency - a.frequency)
    .slice(0, 5);
});

const tableHeading = computed(() => {
  if (selectedSegments.value.size === 0) return '全部客户';
  if (selectedSegments.value.size === 1) {
    const key = Array.from(selectedSegments.value)[0];
    if (key && labels[key]) {
      return labels[key];
    }
    return '已选分群';
  }
  return `已选 ${selectedSegments.value.size} 个分群`;
});

function getParentOrgName(path: string): string {
  const parts = path.split(' / ');
  if (parts.length > 1) {
    return parts[parts.length - 2] ?? '—';
  }
  return '—';
}

const roleLabel = computed(() => (partyRole.value === 'end_user' ? '最终用户' : '买方'));
const errorText = (error: unknown) => (error instanceof Error ? error.message : '读取失败，请重试');

function getClueTagClass(clue: string): string {
  if (clue.includes('静默')) return 'clue-silent';
  if (clue.includes('下降') || clue.includes('骤降')) return 'clue-decline';
  return 'clue-default';
}
</script>

<template>
  <section class="rfm-page">
    <!-- Top Header -->
    <header class="rfm-header-panel">
      <div class="header-main">
        <div class="brand-avatar-badge">
          <el-icon><Money /></el-icon>
        </div>
        <div class="header-text">
          <h1 class="page-title">RFM 客户分析</h1>
          <p class="page-subtitle">
            从最近成交、频次与购买金额三维识别客户价值，结合经营异动线索，支持精准运营与分群施策。
          </p>
        </div>
      </div>
      <div class="header-actions">
        <el-button
          :disabled="!canRead || !report || analysis.isFetching.value || analysis.isError.value"
          class="btn-export"
          @click="exportCsv"
        >
          导出 CSV
        </el-button>
        <el-button :icon="Setting" class="btn-setting" @click="openSettings">阈值设置</el-button>
        <el-button
          :icon="Refresh"
          class="btn-refresh"
          :loading="analysis.isFetching.value"
          @click="analysis.refetch()"
        >
          刷新
        </el-button>
      </div>
    </header>

    <!-- Toolbar: 过滤与检索条 -->
    <section class="rfm-toolbar-bar" aria-label="RFM 分析筛选">
      <div class="toolbar-left">
        <el-radio-group v-model="partyRole" class="role-group" aria-label="客户归属视角">
          <el-radio-button value="end_user">最终用户</el-radio-button>
          <el-radio-button value="buyer" :disabled="!canReadBuyer">买方</el-radio-button>
        </el-radio-group>
        <el-date-picker
          v-model="range"
          type="daterange"
          value-format="YYYY-MM-DD"
          range-separator="至"
          start-placeholder="开始日期"
          end-placeholder="截止日期"
          :clearable="false"
          class="date-picker"
          aria-label="成交观察期"
          :disabled-date="(date: Date) => date.getTime() > Date.now()"
          @change="onRangeChange"
        />
        <el-input
          v-model="search"
          placeholder="搜索客户或上级机构"
          clearable
          class="search-input"
          aria-label="搜索客户"
          @keyup.enter="applySearch"
          @clear="applySearch"
        />
      </div>
      <div class="toolbar-right">
        <span class="threshold-pill-summary" title="点击调整当前阈值" @click="openSettings">
          近期 ≤ {{ thresholds.recentDays }}天 · 高频 ≥ {{ thresholds.frequentCount }}份 · 高额 ≥ ¥{{ money(thresholds.highAmountCents) }}
        </span>
      </div>
    </section>

    <el-alert
      v-if="!canRead"
      title="查看 RFM 需要合同查看及合同金额查看权限"
      type="warning"
      :closable="false"
    />

    <template v-else>
      <el-alert
        v-if="report && analysis.isError.value"
        type="error"
        :closable="false"
        :title="errorText(analysis.error.value)"
      >
        <el-button @click="analysis.refetch()">重新加载</el-button>
      </el-alert>
      <!-- Loading State -->
      <div v-if="analysis.isPending.value && !report" class="loading-surface" aria-busy="true">
        <el-skeleton :rows="9" animated />
      </div>

      <!-- Error State -->
      <div v-else-if="analysis.isError.value && !report" class="error-surface" role="alert">
        <p>{{ errorText(analysis.error.value) }}</p>
        <el-button type="primary" @click="analysis.refetch()">重新加载</el-button>
      </div>

      <template v-else-if="report">
        <!-- 概览看板 Bento Grid -->
        <div class="rfm-summary-bento" aria-label="RFM 概览分析">
          <!-- 1. 观察期购买金额（主核心指标卡） -->
          <div class="bento-metric-card hero-metric">
            <div class="metric-top">
              <span class="metric-label">观察期购买金额</span>
              <span class="metric-chip primary">成交总额</span>
            </div>
            <div class="metric-value amount">
              <span class="currency">¥</span> {{ money(report.summary.monetaryCents) }}
            </div>
            <div class="metric-footnote">
              共覆盖 {{ report.summary.contractCount }} 份已录入有效签约合同
            </div>
          </div>

          <!-- 2. 观察期成交合同 -->
          <div class="bento-metric-card">
            <div class="metric-top">
              <span class="metric-label">观察期成交合同</span>
              <div class="metric-icon-box contract">
                <el-icon><Document /></el-icon>
              </div>
            </div>
            <div class="metric-value">
              {{ report.summary.contractCount }} <span class="unit">份</span>
            </div>
            <div class="metric-footnote">
              笔均合同额约 {{ report.summary.contractCount ? money(Math.round(report.summary.monetaryCents / report.summary.contractCount)) : '0' }} 元
            </div>
          </div>

          <!-- 3. 当前筛选客户 -->
          <div class="bento-metric-card">
            <div class="metric-top">
              <span class="metric-label">当前筛选客户</span>
              <div class="metric-icon-box user">
                <el-icon><User /></el-icon>
              </div>
            </div>
            <div class="metric-value">
              {{ report.summary.customerCount }} <span class="unit">家</span>
            </div>
            <div class="metric-footnote">
              总客户池共计 {{ totalScopeCustomers }} 家
            </div>
          </div>

          <!-- 4. 近期成交客户 -->
          <div class="bento-metric-card">
            <div class="metric-top">
              <span class="metric-label">近期成交客户</span>
              <div class="metric-icon-box office">
                <el-icon><OfficeBuilding /></el-icon>
              </div>
            </div>
            <div class="metric-value">
              {{ report.summary.recentCustomerCount }} <span class="unit">家</span>
            </div>
            <div class="metric-footnote">
              最近 {{ thresholds.recentDays }} 天活跃率 {{ report.summary.customerCount ? ((report.summary.recentCustomerCount / report.summary.customerCount) * 100).toFixed(0) : '0' }}%
            </div>
          </div>

          <!-- 5. 客户集中度看板 -->
          <div class="bento-metric-card concentration-card">
            <div class="metric-top">
              <div class="title-with-tip">
                <span class="metric-label">客户集中度 · 截至截止日历史累计贡献（不随搜索变化）</span>
                <el-tooltip
                  content="客户按 RFM 分层；静默与重点跟进线索中的高额客户，沿用当前观察期的 M 金额阈值。"
                  placement="top"
                >
                  <el-icon class="info-help-icon"><QuestionFilled /></el-icon>
                </el-tooltip>
              </div>
              <span class="metric-chip accent">Pareto</span>
            </div>
            <div class="concentration-headline">
              Top 20% 客户（{{ report.concentration.topCustomerCount }} 家）贡献了
              <span class="highlight-stat">
                {{
                  report.concentration.salesSharePercent === null
                    ? '待核实'
                    : report.concentration.salesSharePercent.toFixed(1) + '%'
                }}
              </span>
              销售额
            </div>
            <!-- 微进度条展示集中度对比 -->
            <div class="concentration-progress-wrap">
              <div class="progress-track" title="销售额集中度">
                <div
                  class="progress-fill"
                  :style="{ width: `${Math.min(100, Math.max(0, report.concentration.salesSharePercent ?? 0))}%` }"
                />
                <div class="pareto-line" style="left: 80%" title="经典 80% 基准线" />
              </div>
              <span class="pareto-text">二八法则 80% 基线</span>
            </div>
            <div class="concentration-sub-notice">
              <span
                v-if="!report.clueCoverage.annualComparisonReady"
                class="coverage-badge warning"
                title="需覆盖完整两年历史，且客户归属明确"
              >
                <span class="badge-dot" />采购金额同比线索暂未启用：需覆盖完整两年历史，且客户归属明确。
              </span>
              <span
                v-else
                class="coverage-badge success"
                :title="`同比比较最近完整 12 个月：${report.clueCoverage.annualStart} 至 ${report.clueCoverage.annualEnd}，与上年同期比较；当前未结束月不参与同比。`"
              >
                <span class="badge-dot" />同比已启用：{{ report.clueCoverage.annualStart }} 至 {{ report.clueCoverage.annualEnd }}
              </span>
            </div>
          </div>
        </div>

        <!-- Middle 3-Column Dashboard -->
        <div class="dashboard-main" :class="{ 'left-collapsed': isLeftCollapsed }">
          <!-- Left Column: Segments Matrix & Donut -->
          <aside class="col-segments" :class="{ collapsed: isLeftCollapsed }">
            <div v-if="!isLeftCollapsed" class="segments-card">
              <div class="card-head">
                <span class="card-title">
                  RFM 客户分群（{{
                    activeTab === 'recent'
                      ? `最近 ${thresholds.recentDays} 天`
                      : `超过 ${thresholds.recentDays} 天`
                  }}）
                </span>
                <div class="card-head-btns">
                  <el-button
                    v-if="selectedSegments.size > 0"
                    size="small"
                    link
                    type="primary"
                    class="reset-btn"
                    @click="resetSegments"
                  >
                    重置
                  </el-button>
                  <button
                    class="icon-action-btn"
                    title="收起客户分群模块"
                    @click="isLeftCollapsed = true"
                  >
                    <el-icon><DArrowLeft /></el-icon>
                  </button>
                </div>
              </div>

              <!-- Tab Switcher -->
              <div class="period-tabs">
                <button
                  type="button"
                  class="period-tab-btn"
                  :class="{ active: activeTab === 'recent' }"
                  @click="activeTab = 'recent'"
                >
                  近期 (最近 {{ thresholds.recentDays }} 天)
                </button>
                <button
                  type="button"
                  class="period-tab-btn"
                  :class="{ active: activeTab === 'long' }"
                  @click="activeTab = 'long'"
                >
                  长期 (超过 {{ thresholds.recentDays }} 天)
                </button>
              </div>

              <!-- 2x2 Quadrant Matrix -->
              <div class="matrix-container">
                <div class="matrix-y-axis">
                  <span class="axis-tag top">高</span>
                  <span class="axis-name">金 额 M</span>
                  <span class="axis-tag btm">低</span>
                </div>
                <div class="matrix-body">
                  <div class="matrix-grid">
                    <button
                      v-for="item in currentTabSegments"
                      :key="item.key"
                      type="button"
                      class="quadrant-card"
                      :class="[item.theme, { selected: selectedSegments.has(item.key) }]"
                      @click="toggleSegment(item.key)"
                    >
                      <span class="q-name">{{ item.shortName }}</span>
                      <span class="q-count">
                        {{ segmentCounts[item.key] ?? 0 }}
                        <small>家</small>
                      </span>
                      <span class="q-pct">
                        {{
                          totalScopeCustomers > 0
                            ? (
                                ((segmentCounts[item.key] ?? 0) / totalScopeCustomers) *
                                100
                              ).toFixed(1)
                            : '0.0'
                        }}%
                      </span>
                    </button>
                  </div>
                  <div class="matrix-x-axis">
                    <span class="axis-tag left">低</span>
                    <span class="axis-name">频次 F</span>
                    <span class="axis-tag right">高</span>
                  </div>
                </div>
              </div>

              <!-- Supplemental: 观察期无成交 (长期 Tab 下独有) -->
              <div
                v-if="activeTab === 'long'"
                class="supplemental-segment"
                :class="{ selected: selectedSegments.has('no_period_orders') }"
                @click="toggleSegment('no_period_orders')"
              >
                <div class="supp-info">
                  <span class="supp-title">观察期无成交</span>
                  <span class="supp-desc">历史有成交，但观察期内合同为 0</span>
                </div>
                <div class="supp-data">
                  <span class="supp-count"
                    >{{ segmentCounts['no_period_orders'] ?? 0 }} <small>家</small></span
                  >
                  <span class="supp-pct">
                    {{
                      totalScopeCustomers > 0
                        ? (
                            ((segmentCounts['no_period_orders'] ?? 0) / totalScopeCustomers) *
                            100
                          ).toFixed(1)
                        : '0.0'
                    }}%
                  </span>
                </div>
              </div>

              <!-- Bottom: RFM 分布 Donut Chart -->
              <div class="donut-section">
                <div class="donut-title">
                  客户 RFM 分布（{{
                    activeTab === 'recent'
                      ? `最近 ${thresholds.recentDays} 天`
                      : `超过 ${thresholds.recentDays} 天`
                  }}）
                </div>
                <div class="donut-content">
                  <div class="donut-chart-box">
                    <svg viewBox="0 0 120 120" class="donut-svg">
                      <circle
                        cx="60"
                        cy="60"
                        r="45"
                        fill="none"
                        stroke="#F1F5F9"
                        stroke-width="16"
                      />
                      <circle
                        v-for="slice in donutData.slices"
                        :key="slice.key"
                        cx="60"
                        cy="60"
                        r="45"
                        fill="none"
                        :stroke="slice.color"
                        stroke-width="16"
                        :stroke-dasharray="slice.strokeDasharray"
                        :stroke-dashoffset="slice.strokeDashoffset"
                        transform="rotate(-90 60 60)"
                        class="donut-slice"
                      />
                    </svg>
                    <div class="donut-center">
                      <span class="center-count">{{ donutData.tabTotal }}</span>
                      <span class="center-label">客户</span>
                    </div>
                  </div>
                  <div class="donut-legend">
                    <div
                      v-for="item in donutData.items"
                      :key="item.key"
                      class="legend-row"
                      :class="{ active: selectedSegments.has(item.key) }"
                      @click="toggleSegment(item.key)"
                    >
                      <span class="legend-dot" :style="{ backgroundColor: item.color }" />
                      <span class="legend-label">{{ item.label }}</span>
                      <span class="legend-count">{{ item.count }}</span>
                      <span class="legend-pct">({{ item.pctFormatted }}%)</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Left Collapsed Bar -->
            <div
              v-else
              class="collapsed-bar"
              title="点击展开客户分群模块"
              @click="isLeftCollapsed = false"
            >
              <el-icon class="expand-icon"><DArrowRight /></el-icon>
              <span class="vertical-title">客户分群与分布</span>
            </div>
          </aside>

          <!-- Middle Column: Bubble Chart -->
          <section class="col-chart">
            <div class="chart-card">
              <div class="chart-header">
                <div class="chart-title-area">
                  <h2 class="chart-title">客户成交分布</h2>
                  <div class="chart-legend-box">
                    <div class="legend-chip">
                      <span class="legend-circle gray" />
                      <span>全部客户</span>
                    </div>
                    <div class="legend-chip">
                      <span class="legend-circle blue" />
                      <span>
                        {{
                          selectedSegments.size === 0 ? '当前筛选客群' : `当前分群：${tableHeading}`
                        }}
                      </span>
                    </div>
                  </div>
                </div>
                <div class="chart-subtitle">气泡越大，观察期购买金额越高，点击气泡查看客户。</div>
              </div>

              <!-- SVG Bubble Canvas -->
              <div class="svg-container">
                <svg
                  viewBox="0 0 680 300"
                  class="rfm-bubble-svg"
                  role="group"
                  aria-label="客户 RFM 气泡图"
                >
                  <!-- Axes -->
                  <line x1="55" y1="270" x2="655" y2="270" class="axis-line" />
                  <line x1="55" y1="20" x2="55" y2="270" class="axis-line" />

                  <!-- Threshold Dashed Lines -->
                  <line
                    :x1="chart.rLine"
                    y1="20"
                    :x2="chart.rLine"
                    y2="270"
                    class="threshold-dash"
                  />
                  <line
                    x1="55"
                    :y1="chart.fLine"
                    x2="655"
                    :y2="chart.fLine"
                    class="threshold-dash"
                  />

                  <!-- Axis Ticks & Labels -->
                  <text x="55" y="288" text-anchor="middle" class="axis-tick">0</text>
                  <text x="645" y="288" text-anchor="middle" class="axis-tick">
                    {{ chart.maxR }}
                  </text>
                  <text x="44" y="274" text-anchor="end" class="axis-tick">0</text>
                  <text x="44" y="28" text-anchor="end" class="axis-tick">{{ chart.maxF }}</text>

                  <text x="355" y="295" text-anchor="middle" class="axis-label-text">
                    距离最近成交天数 R（越靠左，成交越近）
                  </text>
                  <text
                    x="14"
                    y="145"
                    transform="rotate(-90 14 145)"
                    text-anchor="middle"
                    class="axis-label-text"
                  >
                    观察期成交合同数 F
                  </text>

                  <!-- Bubbles -->
                  <g v-for="point in chart.points" :key="point.customerId">
                    <!-- Outer Ring for selected point -->
                    <circle
                      v-if="selectedSegments.size > 0 && point.isSelected"
                      :cx="point.x"
                      :cy="point.y"
                      :r="point.radius + 3"
                      fill="none"
                      stroke="#2563EB"
                      stroke-width="1.5"
                      stroke-opacity="0.8"
                    />
                    <!-- Main Bubble -->
                    <circle
                      :cx="point.x"
                      :cy="point.y"
                      :r="point.radius"
                      :class="[
                        'bubble-dot',
                        {
                          'is-selected': point.isSelected,
                          'is-dimmed': selectedSegments.size > 0 && !point.isSelected,
                        },
                      ]"
                      role="button"
                      tabindex="0"
                      @click="selectCustomer(point)"
                      @keydown.enter="selectCustomer(point)"
                      @keydown.space.prevent="selectCustomer(point)"
                    >
                      <title>
                        {{ point.name }} ({{ point.organizationPath }})&#10;R
                        {{ point.recencyDays }} 天 · F {{ point.frequency }} 份 · M
                        {{ money(point.monetaryCents) }}&#10;{{ labels[point.segment] }}
                      </title>
                    </circle>
                  </g>
                </svg>
              </div>

              <div class="threshold-caption-box">
                虚线为当前阈值：近期 ≤ {{ thresholds.recentDays }} 天，高频 ≥
                {{ thresholds.frequentCount }} 份，高额 ≥ {{ money(thresholds.highAmountCents) }}。
              </div>
            </div>
          </section>

          <!-- Right Column: Strategy & TOP 5 -->
          <aside class="col-strategy">
            <div class="strategy-card">
              <!-- Header -->
              <div class="strategy-head">
                <div class="head-left">
                  <div class="strategy-icon-box">
                    <span class="icon-puzzle" />
                  </div>
                  <h3 class="strategy-title">{{ activeStrategy.name }}</h3>
                  <span class="strategy-tag">RFM</span>
                </div>
                <button
                  v-if="selectedSegments.size > 0"
                  class="close-strategy-btn"
                  title="清空选中分群，回到概览"
                  @click="resetSegments"
                >
                  <el-icon><Close /></el-icon>
                </button>
              </div>

              <!-- Description -->
              <p class="strategy-desc">{{ activeStrategy.description }}</p>

              <!-- 3 Metrics in Strategy Card -->
              <div class="strategy-stats-row">
                <div class="stat-mini-item">
                  <div class="stat-mini-label">
                    <el-icon><User /></el-icon> 客户数
                  </div>
                  <div class="stat-mini-val">
                    {{ report.summary.customerCount }} <small>家</small>
                  </div>
                </div>
                <div class="stat-mini-item">
                  <div class="stat-mini-label">
                    <el-icon><Document /></el-icon> 合同数
                  </div>
                  <div class="stat-mini-val">
                    {{ report.summary.contractCount }} <small>份</small>
                  </div>
                </div>
                <div class="stat-mini-item">
                  <div class="stat-mini-label">
                    <el-icon><Money /></el-icon> 购买金额
                  </div>
                  <div class="stat-mini-val amount">
                    <small>¥</small>{{ money(report.summary.monetaryCents) }}
                  </div>
                </div>
              </div>

              <!-- Section: 建议动作 -->
              <div class="strategy-section">
                <div class="section-title"><span class="bulb-icon">💡</span> 建议动作</div>
                <ol class="action-list">
                  <li v-for="(act, idx) in activeStrategy.actions" :key="idx">
                    {{ act }}
                  </li>
                </ol>
              </div>

              <!-- Section: 该分群下 TOP 5 客户 -->
              <div class="strategy-section top-cust-section">
                <div class="section-title-row">
                  <span class="section-title-text">
                    {{ selectedSegments.size === 0 ? '全部客户 TOP 5' : '该分群下 TOP 5 客户' }}
                  </span>
                  <el-button
                    type="primary"
                    link
                    size="small"
                    class="view-all-customers-btn"
                    :disabled="!report || report.total === 0"
                    title="滚动查看下方客户明细完整列表"
                    @click="scrollToCustomerTable"
                  >
                    查看所有客户
                    <el-icon class="el-icon--right"><ArrowDown /></el-icon>
                  </el-button>
                </div>
                <div v-if="top5Customers.length === 0" class="top-empty">暂无客户数据</div>
                <div v-else class="top5-table">
                  <div class="top5-thead">
                    <span class="col-name">客户名称</span>
                    <span class="col-date">最近成交日</span>
                    <span class="col-amt">购买金额</span>
                  </div>
                  <div
                    v-for="row in top5Customers"
                    :key="row.customerId"
                    class="top5-row"
                    @click="selectCustomer(row)"
                  >
                    <span class="col-name link-text" :title="row.name">{{ row.name }}</span>
                    <span class="col-date">{{ row.lastSignDate }}</span>
                    <span class="col-amt">{{ money(row.monetaryCents) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>

        <!-- Bottom Table: Customer Detail List -->
        <div class="rfm-table-card" :class="{ 'is-highlighted': isTableHighlighted }">
          <div class="table-card-head">
            <div class="table-title-group">
              <h2 class="table-card-title">客户明细（{{ tableHeading }}）</h2>
              <span class="table-count-badge">共 {{ report.total }} 家客户</span>
            </div>
          </div>

          <el-table
            v-loading="analysis.isFetching.value"
            :data="report.items"
            row-key="customerId"
            class="rfm-table"
            :default-sort="{ prop: 'monetaryCents', order: 'descending' }"
            @row-click="selectCustomer"
            @sort-change="handleSortChange"
          >
            <template #empty>
              <el-empty description="当前条件下没有已登记成交的客户" :image-size="72" />
            </template>
            <el-table-column label="客户名称" min-width="240">
              <template #default="{ row }">
                <button type="button" class="cust-link-btn" @click.stop="selectCustomer(row)">
                  {{ row.name }}
                </button>
                <div class="cust-path">{{ row.organizationPath }}</div>
              </template>
            </el-table-column>
            <el-table-column label="上级机构" min-width="160">
              <template #default="{ row }">
                {{ getParentOrgName(row.organizationPath) }}
              </template>
            </el-table-column>
            <el-table-column label="线索提示" min-width="210">
              <template #default="{ row }">
                <div v-if="row.clues.length" class="clue-tag-group">
                  <span
                    v-for="clue in row.clues"
                    :key="clue"
                    class="clue-badge"
                    :class="getClueTagClass(clue)"
                  >
                    <span class="clue-indicator" />
                    {{ clue }}
                  </span>
                </div>
                <span v-else class="clue-empty-dash">—</span>
              </template>
            </el-table-column>
            <el-table-column prop="lastSignDate" label="最近成交日" width="130" sortable="custom" />
            <el-table-column
              prop="recencyDays"
              label="R / 天"
              width="110"
              align="right"
              sortable="custom"
            >
              <template #default="{ row }">{{ row.recencyDays }}</template>
            </el-table-column>
            <el-table-column
              prop="frequency"
              label="F / 合同数"
              width="125"
              align="right"
              sortable="custom"
            >
              <template #default="{ row }">{{ row.frequency }}</template>
            </el-table-column>
            <el-table-column
              prop="monetaryCents"
              label="M / 购买金额"
              min-width="160"
              align="right"
              sortable="custom"
            >
              <template #default="{ row }">{{ money(row.monetaryCents) }}</template>
            </el-table-column>
            <el-table-column prop="segment" label="当前分群" min-width="180" sortable="custom">
              <template #default="{ row }">
                <span class="segment-tag-text">{{ labels[row.segment as RfmSegment] }}</span>
              </template>
            </el-table-column>
          </el-table>

          <div class="table-pagination-row">
            <el-pagination
              v-if="report.total > pageSize"
              v-model:current-page="page"
              :page-size="pageSize"
              :total="report.total"
              layout="total, prev, pager, next"
            />
          </div>
        </div>
      </template>
    </template>

    <!-- Settings Dialog -->
    <el-dialog
      v-model="settingsOpen"
      title="RFM 阈值设置"
      width="min(820px, 94vw)"
      class="rfm-settings-dialog"
    >
      <p class="settings-desc">
        调整客户分群与跟进提醒的标准。保存后立即应用于当前分析，并保留在本浏览器的当前账号下。
      </p>
      <el-form label-position="top" class="rfm-settings-form">
        <!-- 左列：基础分界 -->
        <div class="settings-group-card">
          <div class="group-card-header">
            <div class="header-left-title">
              <span class="group-badge primary">基础划分</span>
              <span class="group-title">RFM 价值分群界限</span>
            </div>
          </div>
          <p class="group-desc-text">定义哪些客户算“大客户”、“常客”或“近期活跃”</p>

          <el-form-item label="近单界限：最近成交在多少天以内？">
            <el-input-number
              v-model="draft.recentDays"
              :min="1"
              :max="36500"
              :precision="0"
              aria-label="近期成交天数"
            />
            <div class="item-sub-hint">不超过此天数的计入“近期”，超过则为“长期”</div>
          </el-form-item>

          <el-form-item label="高频界限：至少签过多少份合同？">
            <el-input-number
              v-model="draft.frequentCount"
              :min="1"
              :max="1000000"
              :precision="0"
              aria-label="高频成交合同数"
            />
            <div class="item-sub-hint">观察期内签约合同数达标即认定为“高频”</div>
          </el-form-item>

          <el-form-item label="大额界限：购买金额至少达到多少元？">
            <el-input-number
              v-model="draft.highAmountYuan"
              :min="0.01"
              :max="100000000000"
              :precision="2"
              :step="10000"
              aria-label="高额成交金额"
            />
            <div class="item-sub-hint">观察期成交金额达到此界限即认定为“高额”大客户</div>
          </el-form-item>
        </div>

        <!-- 右列：异动与异常线索 -->
        <div class="settings-group-card">
          <div class="group-card-header">
            <div class="header-left-title">
              <span class="group-badge warning">主动提醒</span>
              <span class="group-title">重点跟进与异动线索</span>
            </div>
          </div>
          <p class="group-desc-text">大客户太久没下单、采购骤降或有新动向时主动提醒</p>

          <el-form-item label="大客户沉睡：多久没成交提醒我主动拜访？">
            <el-input-number
              v-model="draft.silentDays"
              :min="1"
              :max="36500"
              :precision="0"
              aria-label="静默天数"
            />
            <div class="item-sub-hint">高额客户超出此天数无新单，提示“高价值客户静默”</div>
          </el-form-item>

          <el-form-item label="采购断崖报警：近一年金额同比下降超过多少？">
            <el-input-number
              v-model="draft.declinePercent"
              :min="0"
              :max="100"
              aria-label="采购金额下降比例"
            />
            <div class="item-sub-hint">近 12 个月采购额与上年同期相比跌幅达标即提示“采购金额骤降”</div>
          </el-form-item>
        </div>
      </el-form>

      <!-- Data Coverage & Audit Section inside Dialog -->
      <div v-if="report?.coverage" class="dialog-audit-box">
        <div class="audit-title">数据覆盖与异常合同说明</div>
        <p class="audit-item">
          截至 {{ report.endDate }}：系统共记录
          {{ report.coverage.historicalContractCount }} 份有效历史合同； 缺少{{ roleLabel }}
          {{ report.coverage.missingRoleContractCount }} 份， 多个{{ roleLabel }}
          {{ report.coverage.ambiguousRoleContractCount }} 份， 涉及金额
          {{ money(report.coverage.excludedPeriodAmountCents) }} 单列未分摊。
        </p>
        <p v-if="report.coverage.firstSignDate" class="audit-item">
          系统最早签约记录至 {{ report.coverage.firstSignDate }}。{{
            report.coverage.firstSignDate > range[0] ? '观察期早于系统最早记录，历史覆盖有限。' : ''
          }}
        </p>
      </div>

      <p class="settings-hint">
        平台默认 {{ platformThresholds.recentDays }} 天 / {{ platformThresholds.frequentCount }} 份
        / {{ money(platformThresholds.highAmountCents) }}，供初次观察使用，不作为行业流失标准。
      </p>
      <template #footer>
        <div class="settings-footer">
          <span>{{ personalOverride ? '个人覆盖' : '使用平台默认' }}</span
          ><el-button @click="resetSettings">清除个人覆盖，跟随平台</el-button>
          <div class="spacer" />
          <el-button @click="settingsOpen = false">取消</el-button>
          <el-button type="primary" @click="saveSettings">应用并保存</el-button>
        </div>
      </template>
    </el-dialog>

    <!-- Contract Details Drawer -->
    <el-drawer
      v-model="drawerOpen"
      :title="customer ? `${customer.name} · 观察期成交合同` : '成交合同'"
      size="780px"
    >
      <template v-if="customer">
        <p class="drawer-scope">
          {{ customer.organizationPath }}<br />
          {{ range[0] }} 至 {{ range[1] }} · {{ roleLabel }}视角
        </p>
        <el-skeleton v-if="details.isPending.value" :rows="5" animated />
        <div v-else-if="details.isError.value" role="alert">
          <p>{{ errorText(details.error.value) }}</p>
          <el-button @click="details.refetch()">重试</el-button>
        </div>
        <template v-else-if="details.data.value">
          <el-table :data="details.data.value.items">
            <el-table-column label="合同编号" min-width="170">
              <template #default="{ row }">
                <router-link :to="`/contracts/${row.id}`">{{ row.contractNo }}</router-link>
              </template>
            </el-table-column>
            <el-table-column prop="signDate" label="签约日期" width="130" />
            <el-table-column label="合同金额" min-width="150" align="right">
              <template #default="{ row }">{{ money(row.amountCents) }}</template>
            </el-table-column>
          </el-table>
          <el-pagination
            v-if="details.data.value.total > pageSize"
            v-model:current-page="detailPage"
            :page-size="pageSize"
            :total="details.data.value.total"
            layout="total, prev, pager, next"
          />
        </template>
      </template>
    </el-drawer>
  </section>
</template>

<style scoped>
.rfm-page {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  color: var(--rd-ink);
}

/* Header Panel */
.rfm-header-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  padding: 4px 0 2px;
}

.header-main {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand-avatar-badge {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  border-radius: var(--rd-radius);
  background: var(--rd-surface-subtle);
  color: var(--rd-ink-soft);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
}

.page-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
  letter-spacing: -0.01em;
}

.page-subtitle {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--rd-muted);
  line-height: 1.4;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.btn-export {
  font-weight: 500;
}

/* Toolbar Bar */
.rfm-toolbar-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  box-shadow: none;
  flex-wrap: wrap;
}

.toolbar-left {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  flex: 1;
}

.role-group :deep(.el-radio-button__inner) {
  padding: 8px 16px;
  font-weight: 500;
}

.date-picker {
  width: 250px;
  max-width: 100%;
  box-sizing: border-box;
}

.search-input {
  width: 210px;
}

.toolbar-right {
  display: flex;
  align-items: center;
}

.threshold-pill-summary {
  display: inline-flex;
  align-items: center;
  padding: 5px 11px;
  background: var(--rd-void);
  border: 1px solid var(--rd-line);
  border-radius: 16px;
  font-size: 12px;
  color: var(--rd-ink-soft);
  cursor: pointer;
  transition: all 0.2s ease;
}

.threshold-pill-summary:hover {
  background: var(--rd-line);
  color: var(--rd-ink);
  border-color: #cbd5e1;
}

/* Summary Bento Grid */
.rfm-summary-bento {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr)) minmax(0, 1.35fr);
  gap: 0;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  overflow: hidden;
}

@media (max-width: 1400px) {
  .rfm-summary-bento {
    grid-template-columns: repeat(5, minmax(190px, 1fr));
    overflow-x: auto;
  }
}

@media (max-width: 900px) {
  .rfm-summary-bento {
    display: flex;
    overflow-x: auto;
  }
  .bento-metric-card {
    flex: 0 0 210px;
  }
}

.bento-metric-card {
  position: relative;
  background: var(--rd-paper-raised);
  min-width: 0;
  border: 0;
  border-right: 1px solid var(--rd-line);
  border-radius: 0;
  padding: 14px 16px;
  box-shadow: none;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;

}

.bento-metric-card:last-child {
  border-right: 0;
}

.bento-metric-card.hero-metric {
  background: var(--rd-paper-raised);
}

.metric-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.metric-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--rd-muted);
  line-height: 1.3;
}

.metric-chip {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 10px;
}

.metric-chip.primary {
  background: #eff6ff;
  color: var(--rd-accent);
}

.metric-chip.accent {
  background: #fef3c7;
  color: #b45309;
}

.metric-icon-box {
  width: 32px;
  height: 32px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  flex-shrink: 0;
}

.metric-icon-box.user {
  background: #eff6ff;
  color: var(--rd-accent);
}

.metric-icon-box.office {
  background: #f0fdf4;
  color: #16a34a;
}

.metric-icon-box.contract {
  background: #faf5ff;
  color: #9333ea;
}

.metric-value {
  font-size: 22px;
  font-weight: 700;
  color: var(--rd-ink);
  line-height: 1.1;
  font-family: var(--rd-mono), monospace;
  font-variant-numeric: tabular-nums;
}

.metric-value.amount {
  font-size: 22px;
  color: #1e3a8a;
}

.metric-value .unit {
  font-size: 13px;
  font-weight: 400;
  color: var(--rd-muted);
  font-family: var(--el-font-family);
  margin-left: 2px;
}

.metric-value .currency {
  font-size: 16px;
  font-weight: 600;
  margin-right: 2px;
}

.metric-footnote {
  font-size: 11.5px;
  color: var(--rd-muted);
  line-height: 1.3;
}

/* Concentration Card */
.concentration-card {
  background: var(--rd-paper-raised);
}

.title-with-tip {
  display: flex;
  align-items: center;
  gap: 5px;
}

.info-help-icon {
  font-size: 14px;
  color: var(--rd-muted);
  cursor: pointer;
  transition: color 0.15s;
}

.info-help-icon:hover {
  color: #6366f1;
}

.concentration-headline {
  font-size: 13.5px;
  font-weight: 600;
  color: #1e1b4b;
  line-height: 1.4;
}

.highlight-stat {
  color: #7c3aed;
  font-size: 18px;
  font-weight: 800;
  font-family: var(--rd-mono), monospace;
  font-variant-numeric: tabular-nums;
  margin: 0 2px;
}

.concentration-progress-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 2px 0;
}

.progress-track {
  position: relative;
  flex: 1;
  height: 6px;
  background: #ede9fe;
  border-radius: 3px;
  overflow: visible;
}

.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #818cf8 0%, #6366f1 100%);
  border-radius: 3px;
  transition: width 0.4s ease;
}

.pareto-line {
  position: absolute;
  top: -3px;
  bottom: -3px;
  width: 2px;
  background: #f59e0b;
  border-radius: 1px;
}

.pareto-text {
  font-size: 10px;
  color: #6b7280;
  white-space: nowrap;
}

.concentration-sub-notice {
  font-size: 11px;
  line-height: 1.3;
}

.coverage-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 7px;
  border-radius: 4px;
  font-size: 11px;
}

.coverage-badge.warning {
  background: #fffbeb;
  color: #b45309;
}

.coverage-badge.success {
  background: #f0fdf4;
  color: #15803d;
}

.badge-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

/* 3-Column Dashboard Main */
.dashboard-main {
  display: flex;
  gap: 14px;
  align-items: stretch;
}

/* Left Column */
.col-segments {
  width: 310px;
  box-sizing: border-box;
  flex-shrink: 0;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  transition: width 0.22s cubic-bezier(0.4, 0, 0.2, 1);
}

.col-segments.collapsed {
  width: 44px;
}

.segments-card {
  width: 308px;
  min-width: 308px;
  box-sizing: border-box;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.card-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--rd-ink);
}

.card-head-btns {
  display: flex;
  align-items: center;
  gap: 6px;
}

.icon-action-btn {
  background: transparent;
  border: none;
  cursor: pointer;
  color: var(--rd-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  border-radius: 4px;
  font-size: 14px;
  transition: all 0.15s;
}

.icon-action-btn:hover {
  color: var(--rd-ink);
  background: var(--rd-void);
}

.period-tabs {
  display: flex;
  background: var(--rd-void);
  padding: 3px;
  border-radius: 6px;
  gap: 3px;
}

.period-tab-btn {
  flex: 1;
  background: transparent;
  border: none;
  border-radius: 4px;
  padding: 6px 4px;
  font-size: 12px;
  color: var(--rd-muted);
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
  text-align: center;
}

.period-tab-btn.active {
  background: var(--rd-accent-strong);
  color: var(--rd-paper-raised);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(37, 99, 235, 0.2);
}

/* 2x2 Matrix Layout */
.matrix-container {
  display: flex;
  gap: 6px;
  align-items: stretch;
}

.matrix-y-axis {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: center;
  padding: 10px 0 20px;
  font-size: 11px;
  color: var(--rd-muted);
  width: 14px;
}

.axis-name {
  writing-mode: vertical-lr;
  letter-spacing: 2px;
  font-size: 11px;
  color: var(--rd-muted);
}

.axis-tag {
  font-size: 10px;
}

.matrix-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.matrix-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.quadrant-card {
  border: 1px solid transparent;
  border-radius: 6px;
  padding: 10px 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  cursor: pointer;
  transition: all 0.15s;
  text-align: center;
  position: relative;
}

.quadrant-card:hover {
  transform: translateY(-1px);
}

.quadrant-card.orange {
  background: #fff7ed;
  border-color: #fed7aa;
}
.quadrant-card.orange .q-name {
  color: #c2410c;
}

.quadrant-card.red {
  background: #fef2f2;
  border-color: #fecaca;
}
.quadrant-card.red .q-name {
  color: #b91c1c;
}

.quadrant-card.blue {
  background: #eff6ff;
  border-color: #bfdbfe;
}
.quadrant-card.blue .q-name {
  color: var(--rd-accent-strong);
}

.quadrant-card.green {
  background: #ecfdf5;
  border-color: #a7f3d0;
}
.quadrant-card.green .q-name {
  color: #047857;
}

.quadrant-card.selected {
  outline: 2px solid var(--rd-accent-strong);
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.2);
}

.q-name {
  font-size: 12px;
  font-weight: 700;
}

.q-count {
  font-size: 16px;
  font-weight: 700;
  color: var(--rd-ink);
}

.q-count small {
  font-size: 11px;
  font-weight: 400;
  color: var(--rd-muted);
}

.q-pct {
  font-size: 11px;
  color: var(--rd-muted);
}

.matrix-x-axis {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: var(--rd-muted);
  padding: 0 8px;
}

.matrix-x-axis .axis-name {
  writing-mode: horizontal-tb;
  letter-spacing: 1px;
}

/* Supplemental Segment */
.supplemental-segment {
  border: 1px dashed #cbd5e1;
  border-radius: 6px;
  padding: 8px 10px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: var(--rd-surface-subtle);
  cursor: pointer;
  transition: all 0.15s;
}

.supplemental-segment:hover {
  background: var(--rd-void);
}

.supplemental-segment.selected {
  outline: 2px solid var(--rd-accent-strong);
  border-color: var(--rd-accent-strong);
}

.supp-info {
  display: flex;
  flex-direction: column;
}

.supp-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--rd-ink-soft);
}

.supp-desc {
  font-size: 10px;
  color: var(--rd-muted);
}

.supp-data {
  text-align: right;
}

.supp-count {
  font-size: 13px;
  font-weight: 700;
  color: var(--rd-ink);
}

.supp-pct {
  display: block;
  font-size: 10px;
  color: var(--rd-muted);
}

/* Donut Section */
.donut-section {
  border-top: 1px solid var(--rd-void);
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.donut-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--rd-ink);
}

.donut-content {
  display: flex;
  align-items: center;
  gap: 12px;
}

.donut-chart-box {
  width: 90px;
  height: 90px;
  position: relative;
  flex-shrink: 0;
}

.donut-svg {
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.donut-center {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1;
}

.center-count {
  font-size: 14px;
  font-weight: 700;
  color: var(--rd-ink);
}

.center-label {
  font-size: 10px;
  color: var(--rd-muted);
  margin-top: 2px;
}

.donut-legend {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.legend-row {
  display: flex;
  align-items: center;
  font-size: 11px;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
  transition: all 0.15s;
}

.legend-row:hover {
  background: var(--rd-surface-subtle);
}

.legend-row.active {
  font-weight: 600;
  background: #eff6ff;
}

.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-right: 6px;
  flex-shrink: 0;
}

.legend-label {
  color: var(--rd-ink-soft);
  margin-right: 4px;
}

.legend-count {
  color: var(--rd-ink);
  margin-left: auto;
  margin-right: 2px;
  font-weight: 600;
}

.legend-pct {
  color: var(--rd-muted);
  font-size: 10px;
}

/* Collapsed Left Bar */
.collapsed-bar {
  width: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 16px 4px;
  gap: 12px;
  cursor: pointer;
  height: 100%;
  background: var(--rd-surface-subtle);
  color: var(--rd-muted);
  transition: all 0.2s;
}

.collapsed-bar:hover {
  background: #eff6ff;
  color: var(--rd-accent-strong);
}

.vertical-title {
  writing-mode: vertical-lr;
  letter-spacing: 3px;
  font-size: 12px;
  font-weight: 600;
}

/* Middle Column: Chart Card */
.col-chart {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.chart-card {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 16px 18px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  display: flex;
  flex-direction: column;
  height: 100%;
}

.chart-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
}

.chart-title-area {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.chart-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--rd-ink);
}

.chart-legend-box {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 12px;
  color: var(--rd-muted);
}

.legend-chip {
  display: flex;
  align-items: center;
  gap: 6px;
}

.legend-circle {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
}

.legend-circle.gray {
  background: #9ca3af;
}

.legend-circle.blue {
  background: var(--rd-accent-strong);
}

.chart-subtitle {
  font-size: 12px;
  color: var(--rd-muted);
  text-align: right;
}

.svg-container {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}

.rfm-bubble-svg {
  width: 100%;
  height: 100%;
  max-height: 310px;
}

.axis-line {
  stroke: var(--rd-line);
  stroke-width: 1.5;
}

.threshold-dash {
  stroke: #cbd5e1;
  stroke-width: 1.5;
  stroke-dasharray: 4 4;
}

.axis-tick {
  font-size: 11px;
  fill: var(--rd-muted);
}

.axis-label-text {
  font-size: 11px;
  fill: var(--rd-muted);
}

.bubble-dot {
  cursor: pointer;
  transition: all 0.2s;
  fill: var(--rd-accent-strong);
  fill-opacity: 0.65;
  stroke: var(--rd-paper-raised);
  stroke-width: 1.5;
}

.bubble-dot:hover {
  fill-opacity: 0.95;
  stroke-width: 2.5;
}

.bubble-dot.is-selected {
  fill: var(--rd-accent-strong);
  fill-opacity: 0.9;
  stroke: var(--rd-paper-raised);
  stroke-width: 2;
}

.bubble-dot.is-dimmed {
  fill: #9ca3af;
  fill-opacity: 0.35;
  stroke: var(--rd-line);
  stroke-width: 1;
}

.threshold-caption-box {
  font-size: 11px;
  color: var(--rd-muted);
  margin-top: 6px;
}

/* Right Column: Strategy Card */
.col-strategy {
  width: 340px;
  min-width: 340px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
}

.strategy-card {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 16px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
}

.strategy-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.head-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.strategy-icon-box {
  width: 22px;
  height: 22px;
  background: #eff6ff;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.icon-puzzle {
  width: 12px;
  height: 12px;
  background: var(--rd-accent-strong);
  mask: radial-gradient(circle at center, transparent 3px, black 3.5px);
  border-radius: 2px;
}

.strategy-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--rd-ink);
}

.strategy-tag {
  background: #eff6ff;
  color: var(--rd-accent-strong);
  font-size: 10px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
}

.close-strategy-btn {
  background: transparent;
  border: none;
  cursor: pointer;
  color: var(--rd-muted);
  padding: 4px;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.close-strategy-btn:hover {
  color: var(--rd-ink);
  background: var(--rd-void);
}

.strategy-desc {
  margin: 0;
  font-size: 12px;
  color: var(--rd-muted);
  line-height: 1.5;
}

.strategy-stats-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  background: var(--rd-surface-subtle);
  padding: 10px;
  border-radius: 6px;
}

.stat-mini-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stat-mini-label {
  font-size: 11px;
  color: var(--rd-muted);
  display: flex;
  align-items: center;
  gap: 4px;
}

.stat-mini-val {
  font-size: 15px;
  font-weight: 700;
  color: var(--rd-ink);
}

.stat-mini-val small {
  font-size: 11px;
  font-weight: 400;
  color: var(--rd-muted);
  margin-left: 2px;
}

.stat-mini-val.amount {
  font-size: 14px;
}

.strategy-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--rd-ink);
  display: flex;
  align-items: center;
  gap: 4px;
}

.bulb-icon {
  font-size: 14px;
}

.action-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--rd-ink-soft);
  line-height: 1.45;
}

.top-cust-section {
  border-top: 1px solid var(--rd-void);
  padding-top: 10px;
  flex: 1;
}

.section-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.section-title-text {
  font-size: 13px;
  font-weight: 700;
  color: var(--rd-ink);
}

.view-all-customers-btn {
  font-size: 12px;
  font-weight: 500;
  padding: 0;
  height: auto;
  color: var(--rd-accent-strong);
}

.view-all-customers-btn:hover {
  color: var(--rd-accent-strong);
}

.top-empty {
  font-size: 12px;
  color: var(--rd-muted);
  padding: 12px 0;
  text-align: center;
}

.top5-table {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 6px;
}

.top5-thead {
  display: grid;
  grid-template-columns: 1fr 85px 85px;
  font-size: 11px;
  color: var(--rd-muted);
  padding-bottom: 2px;
}

.top5-row {
  display: grid;
  grid-template-columns: 1fr 85px 85px;
  font-size: 11px;
  color: var(--rd-ink-soft);
  padding: 4px 0;
  cursor: pointer;
  border-radius: 4px;
  transition: all 0.15s;
}

.top5-row:hover {
  background: var(--rd-void);
}

.col-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 6px;
}

.link-text {
  color: var(--rd-accent-strong);
}

.col-date {
  color: var(--rd-muted);
}

.col-amt {
  text-align: right;
  font-weight: 600;
  color: var(--rd-ink);
}

/* Bottom Table Card */
.rfm-table-card {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 16px;
  box-shadow: none;
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition:
    box-shadow 0.3s ease,
    border-color 0.3s ease;
}

.rfm-table-card.is-highlighted {
  border-color: var(--rd-accent);
}

.table-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.table-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
}

.table-card-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--rd-ink);
}

.table-count-badge {
  background: var(--rd-void);
  color: var(--rd-ink-soft);
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 12px;
  font-weight: 500;
}

.cust-link-btn {
  background: transparent;
  border: none;
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-accent);
  cursor: pointer;
  text-align: left;
}

.cust-link-btn:hover {
  text-decoration: underline;
}

.cust-path {
  font-size: 11px;
  color: var(--rd-muted);
  margin-top: 2px;
}

/* Clue Tags in Table */
.clue-tag-group {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.clue-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 12px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
}

.clue-badge.clue-silent {
  background: #fff7ed;
  color: #c2410c;
  border: 1px solid #fed7aa;
}

.clue-badge.clue-decline {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
}

.clue-badge.clue-default {
  background: var(--rd-surface-subtle);
  color: var(--rd-ink-soft);
  border: 1px solid var(--rd-line);
}

.clue-indicator {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.clue-empty-dash {
  color: #cbd5e1;
}

.segment-tag-text {
  font-size: 12px;
  color: var(--rd-ink-soft);
  font-weight: 500;
}

.table-pagination-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}

/* Settings Form Two-Column Grid */
.rfm-settings-dialog :deep(.el-dialog__body) {
  padding: 10px 20px 16px;
}

.rfm-settings-form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  align-items: stretch;
}

@media (max-width: 700px) {
  .rfm-settings-form {
    grid-template-columns: 1fr;
  }
}

.settings-group-card {
  background: var(--rd-surface-subtle);
  min-width: 0;
  border: 0;
  border-right: 1px solid var(--rd-line);
  border-radius: 0;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.group-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0;
}

.header-left-title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.group-desc-text {
  font-size: 11.5px;
  color: var(--rd-muted);
  margin: -6px 0 2px;
  line-height: 1.4;
}

.item-sub-hint {
  font-size: 11px;
  color: var(--rd-muted);
  margin-top: 4px;
  line-height: 1.35;
}

.group-badge {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
}

.group-badge.warning {
  background: #fef3c7;
  color: #b45309;
}

.group-badge.primary {
  background: #eff6ff;
  color: var(--rd-accent-strong);
}

.group-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--rd-ink);
}

.settings-group-card :deep(.el-form-item) {
  margin-bottom: 12px;
}

.settings-group-card :deep(.el-form-item:last-child) {
  margin-bottom: 0;
}

.settings-group-card :deep(.el-form-item__label) {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--rd-ink);
  line-height: 1.4;
  margin-bottom: 4px;
}

.settings-group-card :deep(.el-input-number) {
  width: 100%;
}

/* Dialog Audit Box */
.dialog-audit-box {
  background: var(--rd-surface-subtle);
  border: 1px solid var(--rd-line);
  border-radius: 6px;
  padding: 12px;
  margin-top: 14px;
  font-size: 12px;
  color: var(--rd-ink-soft);
}

.audit-title {
  font-weight: 700;
  color: var(--rd-ink);
  margin-bottom: 4px;
}

.audit-item {
  margin: 4px 0 0;
  line-height: 1.5;
}

.settings-desc,
.settings-hint {
  font-size: 12px;
  color: var(--rd-muted);
  margin: 0 0 12px;
}

.settings-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.spacer {
  flex: 1;
}

.drawer-scope {
  font-size: 12px;
  color: var(--rd-muted);
  margin-bottom: 12px;
}
@media (max-width: 1200px) {
  .dashboard-main {
    flex-direction: column;
  }
  .col-segments:not(.collapsed),
  .col-strategy,
  .segments-card {
    width: 100%;
    min-width: 0;
  }
  .col-segments.collapsed {
    width: 100%;
    height: 44px;
  }
  .collapsed-bar {
    padding: 8px 12px;
    flex-direction: row;
  }
  .vertical-title {
    writing-mode: horizontal-tb;
    letter-spacing: normal;
  }
}

@media (max-width: 700px) {
  .header-actions,
  .table-card-head,
  .table-title-group {
    flex-wrap: wrap;
    gap: 8px;
  }
  .toolbar-left,
  .toolbar-right {
    flex: 1 1 100%;
  }
  .toolbar-left,
  .toolbar-right,
  .search-input,
  .date-picker {
    width: 100%;
    min-width: 0;
  }
  .settings-footer .spacer {
    display: none;
  }
  .settings-footer > span {
    width: 100%;
    text-align: left;
  }
  .settings-footer > .el-button {
    margin-left: 0;
  }
  .page-title {
    overflow-wrap: anywhere;
  }
}
</style>
