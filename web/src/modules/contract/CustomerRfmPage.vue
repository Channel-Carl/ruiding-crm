<script setup lang="ts">
import { effectiveParameters } from '../../stores/business-parameters';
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
  Refresh,
  Setting,
  User,
} from '@element-plus/icons-vue';
import {
  beijingToday,
  RFM_SEGMENTS,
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
start.setUTCMonth(start.getUTCMonth() - Number(effectiveParameters['analysis.rfm_period_months']));
start.setUTCDate(start.getUTCDate() + 1);
const defaultStart = start.toISOString().slice(0, 10);
const range = ref<[string, string]>([defaultStart, today]);
const partyRole = ref<'end_user' | 'buyer'>(
  effectiveParameters['analysis.rfm_party_role'] as 'end_user' | 'buyer',
);
const search = ref('');
const keyword = ref('');
const page = ref(1);
const pageSize = Number(effectiveParameters['display.page_size']);
const settingsOpen = ref(false);

const activeTab = ref<'recent' | 'long'>('recent');
const selectedSegments = ref<Set<RfmSegment>>(new Set());
const isLeftCollapsed = ref(false);

const platformThresholds = computed<RfmThresholds>(() => ({
  recentDays: Number(effectiveParameters['analysis.rfm_recent_days']),
  frequentCount: Number(effectiveParameters['analysis.rfm_frequent_count']),
  highAmountCents: Number(effectiveParameters['analysis.rfm_high_amount_cents']),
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
  recentDays: thresholds.value.recentDays,
  frequentCount: thresholds.value.frequentCount,
  highAmountYuan: thresholds.value.highAmountCents / 100,
});

function openSettings() {
  Object.assign(draft, {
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
    recentDays: platformThresholds.value.recentDays,
    frequentCount: platformThresholds.value.frequentCount,
    highAmountYuan: platformThresholds.value.highAmountCents / 100,
  });
}

function saveSettings() {
  const parsed = rfmThresholdsSchema.safeParse({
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
const sortOrder = ref<RfmSortOrder | undefined>(
  effectiveParameters['display.sort_order'] as RfmSortOrder,
);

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
</script>

<template>
  <section class="rfm-page">
    <!-- Top Header -->
    <header class="rfm-header-panel">
      <div class="header-text">
        <h1 class="page-title">RFM 客户分析</h1>
        <p class="page-subtitle">
          从最近的成交、成交频次、购买金额三个维度，识别客户价值，支持分群查看与精准运营。
        </p>
      </div>
      <div class="header-controls">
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

    <el-alert
      v-if="!canRead"
      title="查看 RFM 需要合同查看及合同金额查看权限"
      type="warning"
      :closable="false"
    />

    <template v-else>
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
        <!-- Top Metrics Cards -->
        <div class="metrics-row">
          <div class="metric-card">
            <div class="metric-icon-box user">
              <el-icon><User /></el-icon>
            </div>
            <div class="metric-info">
              <div class="metric-label">当前筛选客户</div>
              <div class="metric-value">
                {{ report.summary.customerCount }} <span class="unit">家</span>
              </div>
            </div>
          </div>
          <div class="metric-card">
            <div class="metric-icon-box office">
              <el-icon><OfficeBuilding /></el-icon>
            </div>
            <div class="metric-info">
              <div class="metric-label">近期成交客户</div>
              <div class="metric-value">
                {{ report.summary.recentCustomerCount }} <span class="unit">家</span>
              </div>
            </div>
          </div>
          <div class="metric-card">
            <div class="metric-icon-box contract">
              <el-icon><Document /></el-icon>
            </div>
            <div class="metric-info">
              <div class="metric-label">观察期成交合同</div>
              <div class="metric-value">
                {{ report.summary.contractCount }} <span class="unit">份</span>
              </div>
            </div>
          </div>
          <div class="metric-card">
            <div class="metric-icon-box amount">
              <el-icon><Money /></el-icon>
            </div>
            <div class="metric-info">
              <div class="metric-label">观察期购买金额</div>
              <div class="metric-value amount">
                <span class="currency">¥</span> {{ money(report.summary.monetaryCents) }}
              </div>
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
            <el-table-column label="操作" width="90" fixed="right" align="center">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click.stop="selectCustomer(row)">
                  查看
                </el-button>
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
      width="520px"
      class="rfm-settings-dialog"
    >
      <p class="settings-desc">
        手动调整客户分群边界。保存后应用于当前分析，并保留在本浏览器的当前账号下。
      </p>
      <el-form label-position="top">
        <el-form-item label="近期成交：距最近成交不超过多少天">
          <el-input-number
            v-model="draft.recentDays"
            :min="1"
            :max="36500"
            :precision="0"
            aria-label="近期成交天数"
          />
        </el-form-item>
        <el-form-item label="高频成交：观察期至少多少份合同">
          <el-input-number
            v-model="draft.frequentCount"
            :min="1"
            :max="1000000"
            :precision="0"
            aria-label="高频成交合同数"
          />
        </el-form-item>
        <el-form-item label="高额成交：观察期购买金额至少多少元">
          <el-input-number
            v-model="draft.highAmountYuan"
            :min="0.01"
            :max="100000000000"
            :precision="2"
            :step="10000"
            aria-label="高额成交金额"
          />
        </el-form-item>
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
  display: flex;
  flex-direction: column;
  gap: 16px;
  color: #172033;
}

/* Header Panel */
.rfm-header-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}

.page-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: #0f172a;
}

.page-subtitle {
  margin: 4px 0 0;
  font-size: 13px;
  color: #64748b;
}

.header-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.role-group :deep(.el-radio-button__inner) {
  padding: 8px 16px;
}

.date-picker {
  width: 240px;
}

.search-input {
  width: 190px;
}

/* Metrics Row */
.metrics-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
}

.metric-card {
  display: flex;
  align-items: center;
  gap: 14px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 16px 18px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

.metric-icon-box {
  width: 44px;
  height: 44px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  flex-shrink: 0;
}

.metric-icon-box.user {
  background: #eff6ff;
  color: #2563eb;
}

.metric-icon-box.office {
  background: #eff6ff;
  color: #2563eb;
}

.metric-icon-box.contract {
  background: #eff6ff;
  color: #2563eb;
}

.metric-icon-box.amount {
  background: #eff6ff;
  color: #2563eb;
}

.metric-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.metric-label {
  font-size: 13px;
  color: #64748b;
}

.metric-value {
  font-size: 22px;
  font-weight: 700;
  color: #0f172a;
  line-height: 1.1;
}

.metric-value.amount {
  font-size: 20px;
}

.metric-value .unit {
  font-size: 13px;
  font-weight: 400;
  color: #64748b;
  margin-left: 2px;
}

.metric-value .currency {
  font-size: 16px;
  font-weight: 600;
  margin-right: 2px;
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
  background: #ffffff;
  border: 1px solid #e2e8f0;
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
  color: #0f172a;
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
  color: #94a3b8;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  border-radius: 4px;
  font-size: 14px;
  transition: all 0.15s;
}

.icon-action-btn:hover {
  color: #1e293b;
  background: #f1f5f9;
}

.period-tabs {
  display: flex;
  background: #f1f5f9;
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
  color: #64748b;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
  text-align: center;
}

.period-tab-btn.active {
  background: #2563eb;
  color: #ffffff;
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
  color: #94a3b8;
  width: 14px;
}

.axis-name {
  writing-mode: vertical-lr;
  letter-spacing: 2px;
  font-size: 11px;
  color: #64748b;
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
  color: #1d4ed8;
}

.quadrant-card.green {
  background: #ecfdf5;
  border-color: #a7f3d0;
}
.quadrant-card.green .q-name {
  color: #047857;
}

.quadrant-card.selected {
  outline: 2px solid #2563eb;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.2);
}

.q-name {
  font-size: 12px;
  font-weight: 700;
}

.q-count {
  font-size: 16px;
  font-weight: 700;
  color: #0f172a;
}

.q-count small {
  font-size: 11px;
  font-weight: 400;
  color: #64748b;
}

.q-pct {
  font-size: 11px;
  color: #64748b;
}

.matrix-x-axis {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: #94a3b8;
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
  background: #f8fafc;
  cursor: pointer;
  transition: all 0.15s;
}

.supplemental-segment:hover {
  background: #f1f5f9;
}

.supplemental-segment.selected {
  outline: 2px solid #2563eb;
  border-color: #2563eb;
}

.supp-info {
  display: flex;
  flex-direction: column;
}

.supp-title {
  font-size: 12px;
  font-weight: 600;
  color: #334155;
}

.supp-desc {
  font-size: 10px;
  color: #94a3b8;
}

.supp-data {
  text-align: right;
}

.supp-count {
  font-size: 13px;
  font-weight: 700;
  color: #0f172a;
}

.supp-pct {
  display: block;
  font-size: 10px;
  color: #64748b;
}

/* Donut Section */
.donut-section {
  border-top: 1px solid #f1f5f9;
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.donut-title {
  font-size: 13px;
  font-weight: 700;
  color: #0f172a;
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
  color: #0f172a;
}

.center-label {
  font-size: 10px;
  color: #64748b;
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
  background: #f8fafc;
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
  color: #334155;
  margin-right: 4px;
}

.legend-count {
  color: #0f172a;
  margin-left: auto;
  margin-right: 2px;
  font-weight: 600;
}

.legend-pct {
  color: #94a3b8;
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
  background: #f8fafc;
  color: #64748b;
  transition: all 0.2s;
}

.collapsed-bar:hover {
  background: #eff6ff;
  color: #2563eb;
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
  background: #ffffff;
  border: 1px solid #e2e8f0;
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
  color: #0f172a;
}

.chart-legend-box {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 12px;
  color: #64748b;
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
  background: #2563eb;
}

.chart-subtitle {
  font-size: 12px;
  color: #94a3b8;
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
  stroke: #e2e8f0;
  stroke-width: 1.5;
}

.threshold-dash {
  stroke: #cbd5e1;
  stroke-width: 1.5;
  stroke-dasharray: 4 4;
}

.axis-tick {
  font-size: 11px;
  fill: #94a3b8;
}

.axis-label-text {
  font-size: 11px;
  fill: #64748b;
}

.bubble-dot {
  cursor: pointer;
  transition: all 0.2s;
  fill: #2563eb;
  fill-opacity: 0.65;
  stroke: #ffffff;
  stroke-width: 1.5;
}

.bubble-dot:hover {
  fill-opacity: 0.95;
  stroke-width: 2.5;
}

.bubble-dot.is-selected {
  fill: #1d4ed8;
  fill-opacity: 0.9;
  stroke: #ffffff;
  stroke-width: 2;
}

.bubble-dot.is-dimmed {
  fill: #9ca3af;
  fill-opacity: 0.35;
  stroke: #e2e8f0;
  stroke-width: 1;
}

.threshold-caption-box {
  font-size: 11px;
  color: #94a3b8;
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
  background: #ffffff;
  border: 1px solid #e2e8f0;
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
  background: #2563eb;
  mask: radial-gradient(circle at center, transparent 3px, black 3.5px);
  border-radius: 2px;
}

.strategy-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
}

.strategy-tag {
  background: #eff6ff;
  color: #2563eb;
  font-size: 10px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
}

.close-strategy-btn {
  background: transparent;
  border: none;
  cursor: pointer;
  color: #94a3b8;
  padding: 4px;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.close-strategy-btn:hover {
  color: #1e293b;
  background: #f1f5f9;
}

.strategy-desc {
  margin: 0;
  font-size: 12px;
  color: #64748b;
  line-height: 1.5;
}

.strategy-stats-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  background: #f8fafc;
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
  color: #64748b;
  display: flex;
  align-items: center;
  gap: 4px;
}

.stat-mini-val {
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
}

.stat-mini-val small {
  font-size: 11px;
  font-weight: 400;
  color: #64748b;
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
  color: #0f172a;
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
  color: #475569;
  line-height: 1.45;
}

.top-cust-section {
  border-top: 1px solid #f1f5f9;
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
  color: #0f172a;
}

.view-all-customers-btn {
  font-size: 12px;
  font-weight: 500;
  padding: 0;
  height: auto;
  color: #2563eb;
}

.view-all-customers-btn:hover {
  color: #1d4ed8;
}

.top-empty {
  font-size: 12px;
  color: #94a3b8;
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
  color: #94a3b8;
  padding-bottom: 2px;
}

.top5-row {
  display: grid;
  grid-template-columns: 1fr 85px 85px;
  font-size: 11px;
  color: #334155;
  padding: 4px 0;
  cursor: pointer;
  border-radius: 4px;
  transition: all 0.15s;
}

.top5-row:hover {
  background: #f1f5f9;
}

.col-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 6px;
}

.link-text {
  color: #2563eb;
}

.col-date {
  color: #64748b;
}

.col-amt {
  text-align: right;
  font-weight: 600;
  color: #0f172a;
}

/* Bottom Table Card */
.rfm-table-card {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 16px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition:
    box-shadow 0.3s ease,
    border-color 0.3s ease;
}

.rfm-table-card.is-highlighted {
  border-color: #93c5fd;
  box-shadow:
    0 0 0 3px rgba(37, 99, 235, 0.25),
    0 4px 12px rgba(37, 99, 235, 0.1);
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
  color: #0f172a;
}

.table-count-badge {
  background: #f1f5f9;
  color: #475569;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 12px;
}

.cust-link-btn {
  background: transparent;
  border: none;
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  color: #2563eb;
  cursor: pointer;
  text-align: left;
}

.cust-link-btn:hover {
  text-decoration: underline;
}

.cust-path {
  font-size: 11px;
  color: #94a3b8;
  margin-top: 2px;
}

.segment-tag-text {
  font-size: 12px;
  color: #334155;
}

.table-pagination-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}

/* Dialog Audit Box */
.dialog-audit-box {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 12px;
  margin-top: 14px;
  font-size: 12px;
  color: #475569;
}

.audit-title {
  font-weight: 700;
  color: #1e293b;
  margin-bottom: 4px;
}

.audit-item {
  margin: 4px 0 0;
  line-height: 1.5;
}

.settings-desc,
.settings-hint {
  font-size: 12px;
  color: #64748b;
  margin: 0 0 12px;
}

.settings-footer {
  display: flex;
  align-items: center;
}

.spacer {
  flex: 1;
}

.drawer-scope {
  font-size: 12px;
  color: #64748b;
  margin-bottom: 12px;
}
</style>
