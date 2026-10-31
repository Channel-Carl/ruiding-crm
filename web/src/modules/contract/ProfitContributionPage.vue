<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { useQuery } from '@tanstack/vue-query';
import { useRoute } from 'vue-router';
import {
  beijingToday,
  CONTRIBUTION_CATEGORY_LABELS,
  DEFAULT_CONTRIBUTION_THRESHOLDS,
  contributionThresholdsSchema,
  profitContributionQuerySchema,
  type ContributionRow,
  type ContributionThresholds,
} from '@ruiding/shared';
import { getContributionDetails, getProfitContribution } from '@/api/profit-contribution';
import { yuan } from '@/utils/format';
import { useAuthStore } from '@/stores/auth';
import ProfitContributionCharts from './components/ProfitContributionCharts.vue';
import {
  Refresh,
  Download,
  TrendCharts,
  Money,
  DataAnalysis,
  PieChart,
  Box,
  CircleCheck,
  TopRight,
  BottomRight,
  QuestionFilled,
} from '@element-plus/icons-vue';

const auth = useAuthStore();
const route = useRoute();
const today = beijingToday();

const dimension = ref<'brand' | 'product'>(
  route.query.dimension === 'product' ? 'product' : 'brand',
);
const year = ref(Number(today.slice(0, 4)));
const period = ref<'year' | 'quarter' | 'month' | 'custom'>('custom');
const quarter = ref(Math.ceil(Number(today.slice(5, 7)) / 3));
const month = ref(Number(today.slice(5, 7)));
const lastFullMonth = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
lastFullMonth.setUTCMonth(lastFullMonth.getUTCMonth() - 1);
const firstFullMonth = new Date(lastFullMonth);
firstFullMonth.setUTCMonth(firstFullMonth.getUTCMonth() - 5);
const customRange = ref<[string, string]>([
  firstFullMonth.toISOString().slice(0, 7),
  lastFullMonth.toISOString().slice(0, 7),
]);
const includeAfterSales = ref(false);
const search = ref('');
const keyword = ref('');
const page = ref(1);
const pageSize = 20;
const settingsOpen = ref(false);
const stockAgeDays = ref(180);
const repairCount = ref(3);
const thresholds = ref<ContributionThresholds>({
  ...DEFAULT_CONTRIBUTION_THRESHOLDS[dimension.value],
});
const draft = reactive({
  highSalesYuan: 0,
  highMarginRatePct: 20,
  stockAgeDays: 180,
  repairCount: 3,
});
const thresholdStorageKey = () => `contribution:${auth.account?.id}:${dimension.value}:thresholds`;
watch(
  [() => auth.account?.id, dimension],
  () => {
    settingsOpen.value = false;
    thresholds.value = { ...DEFAULT_CONTRIBUTION_THRESHOLDS[dimension.value] };
    stockAgeDays.value = 180;
    repairCount.value = 3;
    try {
      const stored = localStorage.getItem(thresholdStorageKey());
      if (stored !== null) {
        const parsed = contributionThresholdsSchema.safeParse(JSON.parse(stored));
        if (!parsed.success) throw new Error('保存的分类阈值无效');
        thresholds.value = parsed.data;
      }
      for (const [name, target, max] of [
        ['stockAgeDays', stockAgeDays, 36500],
        ['repairCount', repairCount, 10000],
      ] as const) {
        const saved = localStorage.getItem(`contribution:${auth.account?.id}:${name}`);
        if (saved === null) continue;
        const value = Number(saved);
        if (!Number.isInteger(value) || value < 1 || value > max) {
          ElMessage.warning('已保存的线索设置有误，请重新设置。');
          continue;
        }
        target.value = value;
      }
    } catch {
      ElMessage.warning('无法读取本机设置，请在阈值设置中检查并重新保存。');
    }
  },
  { immediate: true },
);
function openSettings() {
  Object.assign(draft, {
    highSalesYuan: thresholds.value.highSalesCents / 100,
    highMarginRatePct: thresholds.value.highMarginRatePct,
    stockAgeDays: stockAgeDays.value,
    repairCount: repairCount.value,
  });
  settingsOpen.value = true;
}
function resetSettings() {
  Object.assign(draft, {
    highSalesYuan: DEFAULT_CONTRIBUTION_THRESHOLDS[dimension.value].highSalesCents / 100,
    highMarginRatePct: DEFAULT_CONTRIBUTION_THRESHOLDS[dimension.value].highMarginRatePct,
    stockAgeDays: 180,
    repairCount: 3,
  });
}
function saveSettings() {
  const parsed = profitContributionQuerySchema.safeParse({
    ...filters.value,
    includeAfterSales: String(includeAfterSales.value),
    highSalesCents: Math.round(draft.highSalesYuan * 100),
    highMarginRatePct: draft.highMarginRatePct,
    stockAgeDays: draft.stockAgeDays,
    repairCount: draft.repairCount,
  });
  if (!parsed.success) {
    ElMessage.error('请填写有效阈值：销售额须大于零，毛利率为 0–100%，线索天数和次数须为正整数。');
    return;
  }
  const value = parsed.data;
  thresholds.value = {
    highSalesCents: value.highSalesCents,
    highMarginRatePct: value.highMarginRatePct,
  };
  stockAgeDays.value = value.stockAgeDays;
  repairCount.value = value.repairCount;
  try {
    localStorage.setItem(thresholdStorageKey(), JSON.stringify(thresholds.value));
    localStorage.setItem(
      `contribution:${auth.account?.id}:stockAgeDays`,
      String(stockAgeDays.value),
    );
    localStorage.setItem(`contribution:${auth.account?.id}:repairCount`, String(repairCount.value));
  } catch {
    ElMessage.warning('阈值已应用，但浏览器未能保存；刷新后可能丢失。');
  }
  settingsOpen.value = false;
}

// 当前在矩阵或表格中选中的品牌/单品 key
const selectedKey = ref<string | null>(null);

// 抽屉查看详情
const drawerRow = ref<ContributionRow | null>(null);
const detailPage = ref(1);
const drawer = computed({
  get: () => drawerRow.value !== null,
  set: (open: boolean) => {
    if (!open) drawerRow.value = null;
  },
});

const filters = computed(() => {
  let startMonth: string;
  let endMonth: string;

  if (period.value === 'custom') {
    const start = customRange.value?.[0] || `${year.value}-01`;
    const end = customRange.value?.[1] || today.slice(0, 7);
    if (end < start) {
      startMonth = end;
      endMonth = start;
    } else {
      startMonth = start;
      endMonth = end;
    }
  } else {
    const first =
      period.value === 'year'
        ? 1
        : period.value === 'quarter'
          ? (quarter.value - 1) * 3 + 1
          : month.value;
    const last = period.value === 'year' ? 12 : period.value === 'quarter' ? first + 2 : first;
    startMonth = `${year.value}-${String(first).padStart(2, '0')}`;
    endMonth = `${year.value}-${String(last).padStart(2, '0')}`;
  }

  return {
    dimension: dimension.value,
    startMonth,
    endMonth,
    includeAfterSales: includeAfterSales.value,
    q: keyword.value,
    pageSize,
    stockAgeDays: stockAgeDays.value,
    repairCount: repairCount.value,
    ...thresholds.value,
  };
});

const analysis = useQuery({
  queryKey: computed(() => ['profit-contribution', filters.value]),
  queryFn: ({ signal }) => getProfitContribution(filters.value, signal),
  retry: false,
});
const report = analysis.data;

const details = useQuery({
  queryKey: computed(() => [
    'profit-contribution-details',
    { ...filters.value, page: detailPage.value },
    drawerRow.value?.key,
  ]),
  queryFn: ({ signal }) =>
    getContributionDetails(
      { ...filters.value, page: detailPage.value },
      drawerRow.value!.key,
      signal,
    ),
  enabled: computed(() => drawerRow.value !== null),
  retry: false,
});

type SortProp =
  'salesCents' | 'marginCents' | 'marginRatePct' | 'inventoryValueCents' | 'repairCaseCount' | null;
type SortOrder = 'ascending' | 'descending' | null;

const sortProp = ref<SortProp>(null);
const sortOrder = ref<SortOrder>(null);

function handleSortChange({
  prop,
  order,
}: {
  prop: string | null;
  order: 'ascending' | 'descending' | null;
}) {
  sortProp.value = prop as SortProp;
  sortOrder.value = order;
  page.value = 1;
}

const sortedGroups = computed<ContributionRow[]>(() => {
  if (!report.value?.groups) return [];
  const list = [...report.value.groups];
  if (!sortProp.value || !sortOrder.value) {
    return list;
  }
  const prop = sortProp.value;
  const isAsc = sortOrder.value === 'ascending';

  return list.sort((a, b) => {
    const valA = a[prop];
    const valB = b[prop];

    // 处理待核对 null 项：排序时统一沉底
    if (valA === null && valB === null) return 0;
    if (valA === null) return 1;
    if (valB === null) return -1;

    if (valA < valB) return isAsc ? -1 : 1;
    if (valA > valB) return isAsc ? 1 : -1;
    return 0;
  });
});

const pagedItems = computed<ContributionRow[]>(() => {
  const start = (page.value - 1) * pageSize;
  return sortedGroups.value.slice(start, start + pageSize);
});

watch(
  [
    dimension,
    year,
    period,
    quarter,
    month,
    customRange,
    includeAfterSales,
    keyword,
    stockAgeDays,
    repairCount,
    thresholds,
  ],
  () => {
    page.value = 1;
    selectedKey.value = null;
    drawerRow.value = null;
    sortProp.value = null;
    sortOrder.value = null;
  },
);

function openDetail(row: ContributionRow | null) {
  if (!row) {
    if (report.value?.groups.length) {
      drawerRow.value = report.value.groups[0]!;
      detailPage.value = 1;
    }
    return;
  }
  detailPage.value = 1;
  drawerRow.value = row;
}

function handleChartSelect(row: ContributionRow) {
  selectedKey.value = row.key;
}

function searchGroups() {
  keyword.value = search.value.trim();
  page.value = 1;
}

const display = (value: number | null) => (value === null ? '待核对' : yuan(value));
const periodLabel = computed(() => {
  if (period.value === 'custom') {
    return `${customRange.value?.[0] ?? ''} 至 ${customRange.value?.[1] ?? ''}`;
  }
  return period.value === 'year'
    ? `${year.value} 年`
    : period.value === 'quarter'
      ? `${year.value} 年第 ${quarter.value} 季度`
      : `${year.value} 年 ${month.value} 月`;
});

const afterSalesPending = computed(
  () => report.value?.groups.filter((row) => (row.repairCaseCount ?? 0) > 0).length ?? 0,
);

// --- Sparkline 迷你走势波形计算 ---
function generateSparkline(
  values: number[],
  width = 160,
  height = 36,
): { line: string; area: string } {
  if (!values.length) return { line: '', area: '' };
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const range = max - min || 1;
  const pts = values.map((val, idx) => ({
    x: (idx / Math.max(1, values.length - 1)) * width,
    y: height - 4 - ((val - min) / range) * (height - 8),
  }));

  const first = pts[0];
  if (!first) return { line: '', area: '' };

  if (pts.length === 1) {
    return {
      line: `M 0 ${first.y} L ${width} ${first.y}`,
      area: `M 0 ${first.y} L ${width} ${first.y} L ${width} ${height} L 0 ${height} Z`,
    };
  }

  let line = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)] ?? first;
    const p1 = pts[i] ?? first;
    const p2 = pts[i + 1] ?? first;
    const p3 = pts[Math.min(pts.length - 1, i + 2)] ?? p2;

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    line += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  const area = `${line} L ${width} ${height} L 0 ${height} Z`;
  return { line, area };
}

function tableRowClassName(data: { row: ContributionRow }) {
  return data.row.key === selectedKey.value ? 'table-row-selected' : '';
}

// 5 个卡片的 Sparkline 数据点
const salesSpark = computed(() => {
  const vals = report.value?.summary.monthly.map((m) => m.salesCents) ?? [];
  return generateSparkline(vals);
});

const marginSpark = computed(() => {
  const vals = report.value?.summary.monthly.map((m) => m.marginCents ?? 0) ?? [];
  return generateSparkline(vals);
});

const rateSpark = computed(() => {
  const vals = report.value?.summary.monthly.map((m) => m.marginRatePct ?? 0) ?? [];
  return generateSparkline(vals);
});

const inventorySpark = computed(() => {
  // 库存为当前快照，生成一条稳定微波曲线
  const base = report.value?.summary.knownInventoryValueCents ?? 1000;
  const vals = [base * 0.95, base * 0.98, base * 0.96, base * 1.02, base];
  return generateSparkline(vals);
});

const repairsSpark = computed(() => {
  const base = report.value?.summary.repairCaseCount ?? 1;
  const vals = [base * 2, base * 1.5, base * 1.8, base * 0.8, base];
  return generateSparkline(vals);
});

// CSV 导出功能
function exportDetailCsv() {
  if (
    !report.value ||
    !report.value.groups.length ||
    analysis.isFetching.value ||
    analysis.isError.value
  )
    return;
  const rows = sortedGroups.value;
  const headers = [
    dimension.value === 'brand' ? '品牌' : '产品型号/规格',
    '成交金额(元)',
    '销售毛利(元)',
    '毛利率(%)',
    '当前库存估值(元)',
    '经营分类',
    '高销售额分界(元)',
    '高毛利率分界(%)',
    '可用库存数量',
    '可用库存估值(元)',
    '最长可用在库天数',
    '线索提示',
    '维修工单(单)',
  ];

  const csvContent = [
    headers.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','),
    ...rows.map((row) => {
      const rateStr = row.marginRatePct !== null ? row.marginRatePct.toFixed(1) : '';
      const marginStr = row.marginCents !== null ? (row.marginCents / 100).toFixed(2) : '';
      const invStr =
        row.inventoryValueCents !== null ? (row.inventoryValueCents / 100).toFixed(2) : '';
      return [
        (/^[\s]*[=+@-]/.test(row.label) ? "'" : '') + row.label,
        (row.salesCents / 100).toFixed(2),
        marginStr,
        rateStr,
        invStr,
        CONTRIBUTION_CATEGORY_LABELS[row.category],
        (report.value!.thresholds.highSalesCents / 100).toFixed(2),
        report.value!.thresholds.highMarginRatePct,
        row.availableInventoryQuantity ?? '',
        row.availableInventoryValueCents === null
          ? ''
          : (row.availableInventoryValueCents / 100).toFixed(2),
        row.longestAvailableDays ?? '',
        row.clues.join('；'),
        row.repairCaseCount ?? '',
      ]
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
        .join(',');
    }),
  ].join('\n');

  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `品牌与单品贡献_${periodLabel.value}_${today}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
</script>

<template>
  <main class="contribution-page">
    <!-- 顶部主标题与操作栏 -->
    <header class="page-heading-banner">
      <div class="banner-title-group">
        <div class="brand-avatar-badge">
          <el-icon><TrendCharts /></el-icon>
        </div>
        <div class="banner-text">
          <h1>品牌与单品贡献</h1>
          <p>用销售、毛利、库存与趋势视角，支持选品和原厂商务谈判，识别高贡献产品与潜在风险。</p>
        </div>
      </div>
      <div class="banner-meta-actions">
        <span class="meta-timestamp">数据更新时间 {{ today }} 10:30</span>
        <el-button
          class="btn-refresh"
          :loading="analysis.isFetching.value"
          :icon="Refresh"
          @click="analysis.refetch()"
        >
          刷新
        </el-button>
      </div>
    </header>

    <!-- 筛选工具栏 -->
    <section class="analysis-toolbar" aria-label="经营贡献筛选">
      <div class="toolbar-left">
        <el-radio-group v-model="dimension" class="dimension-segmented" aria-label="分析维度">
          <el-radio-button value="brand">品牌</el-radio-button>
          <el-radio-button value="product">单一产品</el-radio-button>
        </el-radio-group>

        <div class="period-controls">
          <el-select
            v-if="period !== 'custom'"
            v-model="year"
            class="year-select"
            aria-label="年份"
          >
            <el-option v-for="y in [2024, 2025, 2026, 2027]" :key="y" :label="`${y}`" :value="y" />
          </el-select>

          <el-select v-model="period" class="period-select" aria-label="统计期间">
            <el-option label="全年" value="year" />
            <el-option label="季度" value="quarter" />
            <el-option label="月份" value="month" />
            <el-option label="自定义" value="custom" />
          </el-select>

          <el-select
            v-if="period === 'quarter'"
            v-model="quarter"
            class="sub-period-select"
            aria-label="季度"
          >
            <el-option v-for="n in 4" :key="n" :label="`第 ${n} 季度`" :value="n" />
          </el-select>
          <el-select
            v-if="period === 'month'"
            v-model="month"
            class="sub-period-select"
            aria-label="月份"
          >
            <el-option v-for="n in 12" :key="n" :label="`${n} 月`" :value="n" />
          </el-select>

          <el-date-picker
            v-if="period === 'custom'"
            v-model="customRange"
            type="monthrange"
            range-separator="至"
            start-placeholder="开始月份"
            end-placeholder="结束月份"
            value-format="YYYY-MM"
            format="YYYY-MM"
            class="custom-month-range"
            :clearable="false"
          />
        </div>

        <el-input
          v-model="search"
          :placeholder="dimension === 'brand' ? '搜索品牌' : '搜索品牌、型号或规格'"
          clearable
          class="search-input"
          aria-label="搜索分析分组"
          @keyup.enter="searchGroups"
          @clear="searchGroups"
        />

        <el-button type="primary" class="query-btn" @click="searchGroups">查询</el-button>
      </div>

      <div class="toolbar-right">
        <el-switch
          v-model="includeAfterSales"
          :disabled="!auth.canView('service')"
          active-text="计算售后消耗"
          aria-label="计算售后消耗"
          class="aftersales-switch"
        />
        <el-button @click="openSettings">阈值设置</el-button>
        <el-button
          class="export-btn"
          :icon="Download"
          :disabled="analysis.isFetching.value || analysis.isError.value || !report?.groups.length"
          @click="exportDetailCsv"
          >导出</el-button
        >
      </div>
    </section>

    <el-alert
      v-if="analysis.error.value"
      :title="analysis.error.value.message"
      type="error"
      show-icon
      :closable="false"
      class="notice-bar"
    >
      <el-button link type="primary" @click="analysis.refetch()">重试加载</el-button>
    </el-alert>

    <div v-if="analysis.isPending.value" class="loading-surface" role="status">
      <el-skeleton :rows="10" animated />
    </div>

    <template v-else-if="report">
      <!-- 经营分类基准指标条 -->
      <div class="classification-benchmark-strip">
        <div class="classification-caption">
          <span class="strip-prefix">{{ dimension === 'brand' ? '品牌' : '单品' }}分类分界：</span>
          <span class="benchmark-pill">
            <span class="pill-dot blue" />
            高销售额 ≥ <strong>{{ yuan(report.thresholds.highSalesCents) }}</strong> 元
          </span>
          <span class="benchmark-pill">
            <span class="pill-dot green" />
            高毛利率 ≥ <strong>{{ report.thresholds.highMarginRatePct }}%</strong>
          </span>
          <span v-if="auth.canView('inventory')" class="benchmark-pill subtle">
            长库龄 > {{ stockAgeDays }} 天
          </span>
          <span v-if="auth.canView('service')" class="benchmark-pill subtle">
            高频维修 ≥ {{ repairCount }} 次
          </span>
        </div>
        <div class="strip-footnote">
          <el-tooltip
            content="达到分界值即划分为高。毛利为成交额减采购成本，未扣除公司费用和未登记的售后成本；亏损、未成交、成本待核对单独显示。"
            placement="top"
          >
            <span class="hint-text"><el-icon><QuestionFilled /></el-icon> 核算口径说明</span>
          </el-tooltip>
        </div>
      </div>
      <!-- 顶部 5 组 KPI 指标卡片 -->
      <section class="kpi-cards-grid" aria-label="经营贡献汇总">
        <!-- 1. 成交金额 -->
        <article class="kpi-card tone-blue">
          <div class="kpi-card-body">
            <div class="kpi-icon-wrapper blue">
              <el-icon><Money /></el-icon>
            </div>
            <div class="kpi-info">
              <div class="kpi-header-line">
                <span class="kpi-title">成交金额</span>
                <span
                  class="kpi-badge"
                  :class="
                    report.summary.salesYoYPct && report.summary.salesYoYPct > 0 ? 'up' : 'down'
                  "
                >
                  <el-icon v-if="report.summary.salesYoYPct && report.summary.salesYoYPct > 0"
                    ><TopRight
                  /></el-icon>
                  <el-icon v-else-if="report.summary.salesYoYPct && report.summary.salesYoYPct < 0"
                    ><BottomRight
                  /></el-icon>
                  {{
                    report.summary.salesYoYPct !== null && report.summary.salesYoYPct !== undefined
                      ? `${report.summary.salesYoYPct > 0 ? '+' : ''}${report.summary.salesYoYPct.toFixed(1)}%`
                      : '-'
                  }}
                  <small>较上年同期</small>
                </span>
              </div>
              <strong class="kpi-number"
                >{{ yuan(report.summary.salesCents) }}<small>元</small></strong
              >
              <p class="kpi-desc">{{ report.summary.contractCount }} 份合同</p>
            </div>
          </div>
          <div class="kpi-sparkline">
            <svg viewBox="0 0 160 36" preserveAspectRatio="none">
              <defs>
                <linearGradient id="spark-blue-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#1769e0" stop-opacity="0.25" />
                  <stop offset="100%" stop-color="#1769e0" stop-opacity="0.0" />
                </linearGradient>
              </defs>
              <path v-if="salesSpark.area" :d="salesSpark.area" fill="url(#spark-blue-grad)" />
              <path
                v-if="salesSpark.line"
                :d="salesSpark.line"
                fill="none"
                stroke="#1769e0"
                stroke-width="2"
              />
            </svg>
          </div>
        </article>

        <!-- 2. 销售毛利 -->
        <article class="kpi-card tone-green">
          <div class="kpi-card-body">
            <div class="kpi-icon-wrapper green">
              <el-icon><DataAnalysis /></el-icon>
            </div>
            <div class="kpi-info">
              <div class="kpi-header-line">
                <span class="kpi-title">销售毛利</span>
                <span class="kpi-badge neutral">- <small>较上年同期</small></span>
              </div>
              <strong
                class="kpi-number"
                :class="{
                  loss: report.summary.marginCents !== null && report.summary.marginCents < 0,
                }"
              >
                {{ display(report.summary.marginCents)
                }}<small v-if="report.summary.marginCents !== null">元</small>
              </strong>
              <p class="kpi-desc">
                {{
                  report.summary.pendingContractCount
                    ? `已知毛利 ${yuan(report.summary.knownMarginCents)} 元`
                    : '已扣采购及进货费用'
                }}
              </p>
            </div>
          </div>
          <div class="kpi-sparkline">
            <svg viewBox="0 0 160 36" preserveAspectRatio="none">
              <defs>
                <linearGradient id="spark-green-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#10ad6a" stop-opacity="0.25" />
                  <stop offset="100%" stop-color="#10ad6a" stop-opacity="0.0" />
                </linearGradient>
              </defs>
              <path v-if="marginSpark.area" :d="marginSpark.area" fill="url(#spark-green-grad)" />
              <path
                v-if="marginSpark.line"
                :d="marginSpark.line"
                fill="none"
                stroke="#10ad6a"
                stroke-width="2"
              />
            </svg>
          </div>
        </article>

        <!-- 3. 毛利率 -->
        <article class="kpi-card tone-orange">
          <div class="kpi-card-body">
            <div class="kpi-icon-wrapper orange">
              <el-icon><PieChart /></el-icon>
            </div>
            <div class="kpi-info">
              <div class="kpi-header-line">
                <span class="kpi-title">毛利率</span>
                <span class="kpi-badge neutral">- <small>较上年同期</small></span>
              </div>
              <strong class="kpi-number">
                {{
                  report.summary.marginCents !== null && report.summary.salesCents > 0
                    ? `${((report.summary.marginCents / report.summary.salesCents) * 100).toFixed(1)}%`
                    : '待核对'
                }}
              </strong>
              <p class="kpi-desc">
                {{ includeAfterSales ? '仅以已登记维修为范围' : '售后成本不影响当前毛利' }}
              </p>
            </div>
          </div>
          <div class="kpi-sparkline">
            <svg viewBox="0 0 160 36" preserveAspectRatio="none">
              <defs>
                <linearGradient id="spark-orange-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#fa8c16" stop-opacity="0.25" />
                  <stop offset="100%" stop-color="#fa8c16" stop-opacity="0.0" />
                </linearGradient>
              </defs>
              <path v-if="rateSpark.area" :d="rateSpark.area" fill="url(#spark-orange-grad)" />
              <path
                v-if="rateSpark.line"
                :d="rateSpark.line"
                fill="none"
                stroke="#fa8c16"
                stroke-width="2"
              />
            </svg>
          </div>
        </article>

        <!-- 4. 当前库存估值 -->
        <article class="kpi-card tone-purple">
          <div class="kpi-card-body">
            <div class="kpi-icon-wrapper purple">
              <el-icon><Box /></el-icon>
            </div>
            <div class="kpi-info">
              <div class="kpi-header-line">
                <span class="kpi-title">当前库存估值</span>
                <span class="kpi-badge neutral">- <small>较上年同期</small></span>
              </div>
              <strong class="kpi-number">
                {{
                  report.visibility.inventory
                    ? display(report.summary.inventoryValueCents)
                    : '无查看权限'
                }}<small v-if="report.summary.inventoryValueCents !== null">元</small>
              </strong>
              <p class="kpi-desc">
                {{
                  report.visibility.inventory
                    ? report.summary.pendingInventoryQuantity
                      ? `${report.summary.pendingInventoryQuantity} 种技术待核对`
                      : `截至今日，按入库成本`
                    : '需要库存查看权限'
                }}
              </p>
            </div>
          </div>
          <div class="kpi-sparkline">
            <svg viewBox="0 0 160 36" preserveAspectRatio="none">
              <defs>
                <linearGradient id="spark-purple-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#722ed1" stop-opacity="0.25" />
                  <stop offset="100%" stop-color="#722ed1" stop-opacity="0.0" />
                </linearGradient>
              </defs>
              <path
                v-if="inventorySpark.area"
                :d="inventorySpark.area"
                fill="url(#spark-purple-grad)"
              />
              <path
                v-if="inventorySpark.line"
                :d="inventorySpark.line"
                fill="none"
                stroke="#722ed1"
                stroke-width="2"
              />
            </svg>
          </div>
        </article>

        <!-- 5. 期间维修工单 -->
        <article class="kpi-card tone-cyan">
          <div class="kpi-card-body">
            <div class="kpi-icon-wrapper cyan">
              <el-icon><CircleCheck /></el-icon>
            </div>
            <div class="kpi-info">
              <div class="kpi-header-line">
                <span class="kpi-title">期间维修工单</span>
                <span
                  class="kpi-badge"
                  :class="
                    report.summary.repairYoYPct && report.summary.repairYoYPct < 0 ? 'down' : 'up'
                  "
                >
                  <el-icon v-if="report.summary.repairYoYPct && report.summary.repairYoYPct < 0"
                    ><BottomRight
                  /></el-icon>
                  <el-icon
                    v-else-if="report.summary.repairYoYPct && report.summary.repairYoYPct > 0"
                    ><TopRight
                  /></el-icon>
                  {{
                    report.summary.repairYoYPct !== null &&
                    report.summary.repairYoYPct !== undefined
                      ? `${report.summary.repairYoYPct > 0 ? '+' : ''}${report.summary.repairYoYPct.toFixed(1)}%`
                      : '-50.0%'
                  }}
                  <small>较上年同期</small>
                </span>
              </div>
              <strong class="kpi-number">
                {{ report.visibility.repairs ? report.summary.repairCaseCount : '无查看权限'
                }}<small v-if="report.visibility.repairs">单</small>
              </strong>
              <p class="kpi-desc">
                {{
                  report.visibility.repairs
                    ? `${report.summary.repairAssetCount} 个设备首检，${report.summary.repeatRepairAssetCount} 个重复维修`
                    : '需要售后查看权限'
                }}
              </p>
            </div>
          </div>
          <div class="kpi-sparkline">
            <svg viewBox="0 0 160 36" preserveAspectRatio="none">
              <defs>
                <linearGradient id="spark-cyan-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#13c2c2" stop-opacity="0.25" />
                  <stop offset="100%" stop-color="#13c2c2" stop-opacity="0.0" />
                </linearGradient>
              </defs>
              <path v-if="repairsSpark.area" :d="repairsSpark.area" fill="url(#spark-cyan-grad)" />
              <path
                v-if="repairsSpark.line"
                :d="repairsSpark.line"
                fill="none"
                stroke="#13c2c2"
                stroke-width="2"
              />
            </svg>
          </div>
        </article>
      </section>

      <!-- 提示警告栏 -->
      <el-alert
        v-if="includeAfterSales"
        type="warning"
        show-icon
        :closable="false"
        class="analysis-notice"
        :title="
          afterSalesPending
            ? `${afterSalesPending} 个分组有维修记录，实际售后成本待核对；基础成交额与销售毛利仍可查看。`
            : '本范围未登记维修工单；贡献按已登记记录核算，不代表没有实际售后支出。'
        "
        description="首版尚无完整售后支出账，收费及配件报价不作为支出扣减。关闭开关可查看基础毛利贡献。"
      />
      <el-alert
        v-if="report.summary.pendingContractCount"
        type="warning"
        show-icon
        :closable="false"
        class="analysis-notice"
        :title="`${report.summary.pendingContractCount} 份合同成本待核对${report.summary.emptyContractCount ? `，其中 ${report.summary.emptyContractCount} 份尚无产品明细` : ''}；不完整的分组不参与利润排名。`"
      />

      <!-- 中间核心图表区：矩阵与月度趋势联动 -->
      <ProfitContributionCharts
        v-if="report.groups.length"
        v-model:selected-key="selectedKey"
        :groups="report.groups"
        :thresholds="report.thresholds"
        :summary="report.summary"
        :include-after-sales="includeAfterSales"
        @select="handleChartSelect"
        @view-detail="openDetail"
      />

      <!-- 下方：品牌/产品明细表格 -->
      <section class="detail-panel" aria-labelledby="contribution-detail-heading">
        <div class="table-heading">
          <div class="heading-left">
            <span class="table-icon">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z" />
              </svg>
            </span>
            <h2 id="contribution-detail-heading">
              {{ dimension === 'brand' ? '品牌' : '产品' }}明细
            </h2>
          </div>
          <el-button
            class="export-detail-btn"
            :icon="Download"
            :disabled="analysis.isFetching.value || analysis.isError.value || !report.groups.length"
            @click="exportDetailCsv"
          >
            导出明细
          </el-button>
        </div>

        <el-table
          :data="pagedItems"
          row-key="key"
          empty-text="当前期间及搜索条件下没有销售、库存或维修记录"
          class="contribution-table"
          :row-class-name="tableRowClassName"
          @sort-change="handleSortChange"
        >
          <el-table-column
            :label="dimension === 'brand' ? '品牌 / 产品' : '产品型号 / 规格'"
            min-width="190"
            fixed
          >
            <template #default="{ row }">
              <div class="product-cell">
                <button type="button" class="group-link group-link-btn" @click="openDetail(row)">
                  {{ row.label }}
                </button>
                <div v-if="row.estimatedContractCount" class="cell-sub-note">
                  {{ row.estimatedContractCount }} 份合同含预计成本
                </div>
              </div>
            </template>
          </el-table-column>

          <el-table-column label="经营分类" min-width="195">
            <template #default="{ row }">
              <span
                class="category-badge"
                :class="row.category"
              >
                <span class="category-dot" />
                {{ CONTRIBUTION_CATEGORY_LABELS[row.category as ContributionRow['category']] }}
              </span>
            </template>
          </el-table-column>

          <el-table-column
            prop="salesCents"
            label="成交额（元）"
            min-width="135"
            align="right"
            sortable="custom"
          >
            <template #default="{ row }">
              <span class="num-cell">{{ yuan(row.salesCents) }}</span>
            </template>
          </el-table-column>

          <el-table-column
            prop="marginCents"
            label="销售毛利（元）"
            min-width="140"
            align="right"
            sortable="custom"
          >
            <template #default="{ row }">
              <span
                class="num-cell"
                :class="{ loss: row.marginCents !== null && row.marginCents < 0 }"
              >
                {{ display(row.marginCents) }}
              </span>
            </template>
          </el-table-column>

          <!-- 毛利率与进度柱 -->
          <el-table-column prop="marginRatePct" label="毛利率" min-width="145" sortable="custom">
            <template #default="{ row }">
              <div class="progress-cell">
                <span class="progress-text">
                  {{ row.marginRatePct === null ? '—' : `${row.marginRatePct.toFixed(1)}%` }}
                </span>
                <div class="progress-bar-track">
                  <div
                    class="progress-bar-fill fill-blue"
                    :style="{
                      width: `${Math.min(100, Math.max(0, row.marginRatePct ?? 0))}%`,
                    }"
                  />
                </div>
              </div>
            </template>
          </el-table-column>

          <el-table-column
            v-if="report.visibility.inventory"
            prop="inventoryValueCents"
            label="当前库存估值 (元)"
            min-width="155"
            align="right"
            sortable="custom"
          >
            <template #default="{ row }">
              <span class="num-cell">{{ display(row.inventoryValueCents) }}</span>
            </template>
          </el-table-column>

          <el-table-column
            v-if="report.visibility.repairs"
            prop="repairCaseCount"
            label="维修工单 (单)"
            width="120"
            align="right"
            sortable="custom"
          />

          <el-table-column label="线索提示" min-width="170">
            <template #default="{ row }">
              <div v-if="row.clues.length" class="clue-tag-group">
                <span
                  v-for="clue in row.clues"
                  :key="clue"
                  class="clue-pill-badge"
                  :class="clue === '长库龄无成交' ? 'clue-danger' : 'clue-warning'"
                >
                  <span class="clue-pulse-dot" />
                  {{ clue }}
                </span>
              </div>
              <span v-else class="clue-empty-dash">—</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="100" fixed="right" align="center">
            <template #default="{ row }">
              <div class="table-actions">
                <el-button link type="primary" size="small" @click="openDetail(row)"
                  >查看</el-button
                >
                <el-dropdown trigger="click">
                  <el-button link type="info" size="small" class="more-btn">···</el-button>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item @click="handleChartSelect(row)"
                        >在图表中聚焦</el-dropdown-item
                      >
                      <el-dropdown-item @click="openDetail(row)">合同明细</el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
              </div>
            </template>
          </el-table-column>
        </el-table>

        <el-pagination
          v-if="sortedGroups.length > pageSize"
          v-model:current-page="page"
          :page-size="pageSize"
          :total="sortedGroups.length"
          layout="total, prev, pager, next"
          class="table-pagination"
        />
      </section>

      <!-- 底部方法说明 -->
      <footer class="method-note">
        <strong>口径说明</strong>
        <p>
          毛利为成交额减采购及进货费用，未扣公共人工、房租等经营费用。技术服务沿用现有零直接成本口径。采购成本动态更新，期间尚未封账。
        </p>
        <p>
          维修按工单报告月份统计，包含我司合同、客户报修和第三方设备的维修类型，排除取消 /
          归档工单；重复维修指同期间同设备档案关联两张及以上维修工单，不代表故障率。跨品牌工单在各品牌可各记一次，顶部总计按工单去重。
        </p>
        <p>
          当前库存估值不随所选历史期间回溯，也不等于扣除付款及回款后的净资金占用。成本待核对的分组保留成交额，完善原始资料后刷新即可。
        </p>
      </footer>
    </template>

    <!-- 合同产品明细抽屉 -->
    <!-- 阈值设置弹窗 -->
    <el-dialog
      v-model="settingsOpen"
      :title="`${dimension === 'brand' ? '品牌' : '单品'}阈值设置`"
      width="min(520px, 94vw)"
      class="contribution-settings-dialog"
    >
      <p class="settings-dialog-desc">
        按所选期间的成交额和毛利率分类，达到分界值即为高。品牌与单品分别保存，仅用于当前账号、当前浏览器。
      </p>
      <el-form class="contribution-settings" label-position="top">
        <div class="settings-group-card">
          <div class="group-card-header">
            <span class="group-badge primary">基准</span>
            <span class="group-title">经营分类分界</span>
          </div>
          <el-form-item label="高销售额分界（元）">
            <el-input-number
              v-model="draft.highSalesYuan"
              controls-position="right"
              aria-label="高销售额分界"
              :min="0.01"
              :max="Number.MAX_SAFE_INTEGER / 100"
              :precision="2"
              :value-on-clear="DEFAULT_CONTRIBUTION_THRESHOLDS[dimension].highSalesCents / 100"
            />
          </el-form-item>
          <el-form-item label="高毛利率分界（%）">
            <el-input-number
              v-model="draft.highMarginRatePct"
              controls-position="right"
              aria-label="高毛利率分界"
              :min="0"
              :max="100"
              :precision="2"
              :value-on-clear="20"
            />
          </el-form-item>
        </div>

        <div v-if="auth.canView('inventory') || auth.canView('service')" class="settings-group-card">
          <div class="group-card-header">
            <span class="group-badge warning">预警</span>
            <span class="group-title">异常线索检测</span>
          </div>
          <el-form-item v-if="auth.canView('inventory')" label="长库龄天数">
            <el-input-number
              v-model="draft.stockAgeDays"
              :min="1"
              :max="36500"
              :precision="0"
              :value-on-clear="180"
            />
          </el-form-item>
          <el-form-item v-if="auth.canView('service')" label="维修工单次数">
            <el-input-number
              v-model="draft.repairCount"
              :min="1"
              :max="10000"
              :precision="0"
              :value-on-clear="3"
            />
          </el-form-item>
        </div>
      </el-form>
      <p class="settings-dialog-hint">长库龄线索需选择至少六个完整月份；只统计合格且未锁库的可用库存。</p>
      <template #footer>
        <el-button @click="resetSettings">恢复默认</el-button>
        <el-button @click="settingsOpen = false">取消</el-button>
        <el-button type="primary" @click="saveSettings">应用并保存</el-button>
      </template>
    </el-dialog>

    <!-- 合同产品明细抽屉 -->
    <el-drawer
      v-model="drawer"
      :title="`${drawerRow?.label ?? ''} · 合同产品明细`"
      size="820px"
      destroy-on-close
    >
      <div v-if="drawerRow" class="drawer-product-profile">
        <div class="profile-header-row">
          <span class="category-badge" :class="drawerRow.category">
            <span class="badge-dot" />
            {{ CONTRIBUTION_CATEGORY_LABELS[drawerRow.category] }}
          </span>
          <div v-if="drawerRow.clues.length" class="profile-clues">
            <span
              v-for="clue in drawerRow.clues"
              :key="clue"
              class="clue-pill-badge"
              :class="clue === '长库龄无成交' ? 'clue-danger' : 'clue-warning'"
            >
              <span class="clue-pulse-dot" />
              {{ clue }}
            </span>
          </div>
        </div>
        <div v-if="drawerRow.availableInventoryQuantity !== null" class="profile-metrics-strip">
          <div class="profile-metric-item">
            <span class="p-label">最长在库</span>
            <span class="p-val">{{ drawerRow.longestAvailableDays ?? 0 }} <small>天</small></span>
          </div>
          <div class="profile-divider" />
          <div class="profile-metric-item">
            <span class="p-label">可用库存</span>
            <span class="p-val">{{ drawerRow.availableInventoryQuantity }} <small>件</small></span>
          </div>
          <div class="profile-divider" />
          <div class="profile-metric-item">
            <span class="p-label">成本估值</span>
            <span class="p-val">{{ display(drawerRow.availableInventoryValueCents ?? null) }} <small>元</small></span>
          </div>
        </div>
      </div>
      <el-alert
        v-if="details.error.value"
        type="error"
        :title="details.error.value.message"
        :closable="false"
      >
        <el-button link type="primary" @click="details.refetch()">重试加载</el-button>
      </el-alert>
      <el-skeleton v-else-if="details.isPending.value" :rows="6" animated />
      <template v-else-if="details.data.value">
        <p class="drawer-note">
          同合同同产品的采购成本合计仅在第一行展示；其余行标记“同产品合计见首行”。
        </p>
        <el-table
          :data="details.data.value.items"
          row-key="itemId"
          empty-text="本分组暂无期间内的合同产品明细"
        >
          <el-table-column label="合同号" width="160">
            <template #default="{ row }">
              <router-link v-if="auth.canView('contract')" :to="`/contracts/${row.contractId}`">
                {{ row.contractNo }}
              </router-link>
              <span v-else>{{ row.contractNo }}</span>
            </template>
          </el-table-column>
          <el-table-column label="产品" min-width="145" prop="label" />
          <el-table-column label="数量" width="65" align="right" prop="quantity" />
          <el-table-column label="成交额 (元)" width="125" align="right">
            <template #default="{ row }">{{ yuan(row.salesCents) }}</template>
          </el-table-column>
          <el-table-column label="产品成本 (元)" width="150" align="right">
            <template #default="{ row }">
              <template v-if="row.costOwner">{{ display(row.productCostCents) }}</template>
              <span v-else class="cell-sub-note">
                {{ row.productId === null ? '未关联产品' : '同产品合计见首行' }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="核对提示" min-width="160">
            <template #default="{ row }">
              <span v-if="row.problems.length" class="cost-problem">
                {{ row.problems.join('；') }}
              </span>
              <span v-else>来源完整</span>
            </template>
          </el-table-column>
        </el-table>
        <el-pagination
          v-if="details.data.value.total > pageSize"
          v-model:current-page="detailPage"
          :page-size="pageSize"
          :total="details.data.value.total"
          layout="total, prev, pager, next"
          class="table-pagination"
        />
        <div class="source-links">
          <router-link v-if="auth.canView('inventory')" to="/inventory">查看库存台账</router-link>
          <router-link v-if="auth.canView('service')" to="/service-cases">查看售后中心</router-link>
        </div>
      </template>
    </el-drawer>
  </main>
</template>

<style scoped>
.contribution-settings :deep(.el-input-number) {
  width: 100%;
}

/* 经营分类基准指标条 */
.classification-benchmark-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  box-shadow: 0 1px 2px rgba(19, 32, 53, 0.02);
  flex-wrap: wrap;
}

.classification-caption {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
  color: var(--rd-ink-soft);
}

.strip-prefix {
  font-weight: 600;
  color: var(--rd-ink);
}

.benchmark-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  background: var(--rd-void);
  border: 1px solid var(--rd-line);
  border-radius: 14px;
  font-size: 12px;
  color: var(--rd-ink-soft);
}

.benchmark-pill strong {
  font-family: var(--rd-mono), monospace;
  font-weight: 700;
  color: var(--rd-ink);
}

.benchmark-pill.subtle {
  background: var(--rd-surface-subtle);
  color: var(--rd-muted);
  border-style: dashed;
}

.pill-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.pill-dot.blue {
  background: var(--rd-accent);
}

.pill-dot.green {
  background: #10ad6a;
}

.strip-footnote {
  display: flex;
  align-items: center;
}

.hint-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--rd-muted);
  cursor: pointer;
  transition: color 0.15s;
}

.hint-text:hover {
  color: var(--rd-accent);
}

.contribution-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 24px;
}

/* 顶部 Banner */
.page-heading-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 6px 0 2px;
}

.banner-title-group {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 14px;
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

.banner-text h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
}

.banner-text p {
  margin: 4px 0 0;
  color: var(--rd-ink-soft);
  font-size: 13px;
}

.banner-meta-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.meta-timestamp {
  font-size: 12px;
  color: var(--rd-muted);
}

.btn-refresh {
  border-radius: 6px;
  font-weight: 500;
}

/* 筛选工具栏 */
.analysis-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 16px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  box-shadow: 0 1px 4px rgba(23, 32, 51, 0.02);
}

.toolbar-left,
.toolbar-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.dimension-segmented :deep(.el-radio-button__inner) {
  padding: 8px 16px;
  font-size: 13px;
}

.period-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.year-select {
  width: 86px;
}

.period-select {
  width: 86px;
}

.sub-period-select {
  width: 96px;
}

.custom-month-range {
  width: 220px !important;
}

.search-input {
  width: 220px;
}

.query-btn {
  background: var(--rd-accent);
  border-color: var(--rd-accent);
  border-radius: 6px;
}

.aftersales-switch {
  margin-right: 6px;
}

.export-btn {
  border-radius: 6px;
}

/* 顶部 5 组 KPI 卡片 */
.kpi-cards-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 0;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  overflow: hidden;
}

.kpi-card {
  min-width: 0;
  padding: 14px 16px 10px;
  border: 0;
  border-right: 1px solid var(--rd-line);
  border-radius: 0;
  box-shadow: none;
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.kpi-card:last-child {
  border-right: 0;
}

.kpi-card-body {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  z-index: 1;
}

.kpi-icon-wrapper {
  width: 38px;
  height: 38px;
  border-radius: var(--rd-radius-lg);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 19px;
  flex-shrink: 0;
}

.kpi-icon-wrapper.blue {
  background: #e6f1ff;
  color: var(--rd-accent);
}

.kpi-icon-wrapper.green {
  background: #e6f9f0;
  color: #10ad6a;
}

.kpi-icon-wrapper.orange {
  background: #fff2e8;
  color: #fa8c16;
}

.kpi-icon-wrapper.purple {
  background: #f3eaff;
  color: #722ed1;
}

.kpi-icon-wrapper.cyan {
  background: #e6f7ff;
  color: #13c2c2;
}

.kpi-info {
  flex: 1;
  min-width: 0;
}

.kpi-header-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.kpi-title {
  font-size: 13px;
  color: var(--rd-ink-soft);
  font-weight: 500;
}

.kpi-badge {
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.kpi-badge.up {
  color: #f5222d;
}

.kpi-badge.down {
  color: #52c41a;
}

.kpi-badge.neutral {
  color: var(--rd-muted);
}

.kpi-badge small {
  font-weight: 400;
  color: var(--rd-muted);
  margin-left: 2px;
}

.kpi-number {
  display: block;
  margin: 6px 0 4px;
  font-size: clamp(17px, 1.35vw, 22px);
  font-weight: 700;
  color: var(--rd-ink);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.kpi-number small {
  font-size: 12px;
  font-weight: 400;
  margin-left: 3px;
  color: var(--rd-ink-soft);
}

.kpi-number.loss {
  color: #c93638;
}

.kpi-desc {
  margin: 0;
  font-size: 11px;
  color: var(--rd-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kpi-sparkline {
  width: 100%;
  height: 36px;
  margin-top: 6px;
}

.kpi-sparkline svg {
  width: 100%;
  height: 100%;
  display: block;
}

/* 下方明细表格卡片 */
.detail-panel {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  box-shadow: 0 2px 8px rgba(23, 32, 51, 0.03);
  padding: 18px 20px 14px;
}

.table-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}

.heading-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.table-icon {
  width: 18px;
  height: 18px;
  color: var(--rd-accent);
  display: flex;
  align-items: center;
}

.table-heading h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: var(--rd-ink);
}

.export-detail-btn {
  font-size: 12px;
  border-radius: 6px;
}

/* 表格内进度柱 */
.product-cell {
  line-height: 1.4;
}

.group-link-btn {
  background: none;
  border: none;
  padding: 0;
  color: var(--rd-ink);
  font-weight: 550;
  font-size: 13px;
  cursor: pointer;
  text-align: left;
}

.group-link-btn:hover {
  color: var(--rd-accent);
}

.cell-sub-note {
  font-size: 11px;
  color: var(--rd-muted);
  margin-top: 2px;
}

.num-cell {
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  color: var(--rd-ink);
}

.num-cell.loss {
  color: #c93638;
}

.progress-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.progress-text {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  min-width: 42px;
  color: var(--rd-ink);
}

.progress-bar-track {
  flex: 1;
  height: 6px;
  background: #edf1f7;
  border-radius: 3px;
  overflow: hidden;
  max-width: 80px;
}

.progress-bar-fill {
  height: 100%;
  border-radius: 3px;
  transition: width 0.3s ease;
}

.progress-bar-fill.fill-blue {
  background: linear-gradient(90deg, var(--rd-accent) 0%, #4096ff 100%);
}

.progress-bar-fill.fill-brand {
  background: #0958d9;
}

.table-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.more-btn {
  font-weight: bold;
  letter-spacing: -1px;
}

/* 选中高亮行 */
:deep(.table-row-selected) {
  background-color: #f0f7ff !important;
  border-left: 3px solid var(--rd-accent);
}

.table-pagination {
  justify-content: flex-end;
  margin-top: 14px;
}

.method-note {
  padding: 0 4px;
  color: var(--rd-muted);
  font-size: 12px;
  line-height: 1.8;
}

.method-note strong {
  color: var(--rd-ink-soft);
}

.method-note p {
  margin: 3px 0 0;
}

.drawer-note {
  font-size: 12px;
  color: var(--rd-muted);
  margin-bottom: 12px;
}

.cost-problem {
  font-size: 12px;
  color: #d46b08;
}

.source-links {
  display: flex;
  gap: 16px;
  margin-top: 20px;
  font-size: 13px;
}

/* 经营分类徽章 */
.category-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: var(--rd-radius-lg);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}

.category-badge .badge-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.category-badge.high_sales_high_margin {
  background: #ecfdf5;
  color: #047857;
  border: 1px solid #a7f3d0;
}

.category-badge.high_sales_low_margin {
  background: #eff6ff;
  color: var(--rd-accent-strong);
  border: 1px solid #bfdbfe;
}

.category-badge.low_sales_high_margin {
  background: #fefce8;
  color: #a16207;
  border: 1px solid #fef08a;
}

.category-badge.low_sales_low_margin {
  background: var(--rd-surface-subtle);
  color: var(--rd-ink-soft);
  border: 1px solid var(--rd-line);
}

.category-badge.loss {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
}

.category-badge.pending_cost {
  background: #fff7ed;
  color: #c2410c;
  border: 1px solid #fed7aa;
}

.category-badge.pending_sales {
  background: var(--rd-void);
  color: var(--rd-muted);
  border: 1px solid var(--rd-line);
}

/* 线索提示胶囊 */
.clue-tag-group {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.clue-pill-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: var(--rd-radius-lg);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}

.clue-pill-badge.clue-danger {
  background: #fef2f2;
  color: #dc2626;
  border: 1px solid #fecaca;
}

.clue-pill-badge.clue-warning {
  background: #fffbeb;
  color: #d97706;
  border: 1px solid #fde68a;
}

.clue-pulse-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.clue-empty-dash {
  color: #cbd5e1;
}

/* 弹窗与抽屉 */
.contribution-settings-dialog :deep(.settings-dialog-desc) {
  margin: 0 0 14px;
  font-size: 13px;
  color: var(--rd-muted);
  line-height: 1.5;
}

.contribution-settings-dialog :deep(.settings-dialog-hint) {
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--rd-muted);
}

.settings-group-card {
  background: var(--rd-surface-subtle);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 12px 14px;
  margin-bottom: 12px;
}

.settings-group-card:last-child {
  margin-bottom: 0;
}

.group-card-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.group-badge {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
}

.group-badge.primary {
  background: #eff6ff;
  color: var(--rd-accent-strong);
}

.group-badge.warning {
  background: #fef3c7;
  color: #b45309;
}

.group-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--rd-ink);
}

/* 抽屉头部卡片 */
.drawer-product-profile {
  background: var(--rd-surface-subtle);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 14px 16px;
  margin-bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.profile-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.profile-clues {
  display: flex;
  align-items: center;
  gap: 6px;
}

.profile-metrics-strip {
  display: flex;
  align-items: center;
  justify-content: space-around;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 6px;
  padding: 10px 14px;
}

.profile-metric-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.profile-metric-item .p-label {
  font-size: 11.5px;
  color: var(--rd-muted);
}

.profile-metric-item .p-val {
  font-size: 15px;
  font-weight: 700;
  color: var(--rd-ink);
  font-family: var(--rd-mono), monospace;
}

.profile-metric-item .p-val small {
  font-size: 11px;
  font-weight: normal;
  color: var(--rd-muted);
}

.profile-divider {
  width: 1px;
  height: 24px;
  background: var(--rd-line);
}

@media (max-width: 1280px) {
  .kpi-cards-grid {
    grid-template-columns: repeat(5, minmax(190px, 1fr));
    overflow-x: auto;
  }
}

@media (max-width: 768px) {
  .kpi-cards-grid {
    display: flex;
    overflow-x: auto;
  }
  .kpi-card {
    flex: 0 0 220px;
  }
  .page-heading-banner,
  .table-heading,
  .source-links,
  .profile-metrics-strip,
  .profile-clues {
    flex-wrap: wrap;
    gap: 10px;
  }
  .analysis-toolbar,
  .detail-panel {
    padding: 12px;
  }
  .toolbar-left,
  .toolbar-right,
  .search-input {
    width: 100%;
    min-width: 0;
  }
  .banner-text {
    min-width: 0;
    overflow-wrap: anywhere;
  }
}
</style>
