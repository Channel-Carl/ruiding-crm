<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Box,
  Document,
  InfoFilled,
  Refresh,
  Search,
} from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import type {
  PricingAnalysisResult,
  PricingCustomerRole,
  ProductPublic,
} from '@ruiding/shared';
import { listProducts } from '../../api/catalog';
import { fetchPricingAnalysis } from '../../api/pricing-analysis';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import { yuan } from '../../utils/format';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const canViewContractAmount = computed(
  () => auth.canView('contract') && auth.canViewContractField('canViewAmount'),
);

// Filters
const productsList = ref<ProductPublic[]>([]);
const selectedProductId = ref<number | undefined>(undefined);
const selectedCustomerRole = ref<PricingCustomerRole>('end_user');
const selectedCustomerType = ref<string>('');
const selectedProvince = ref<string>('');
const keyword = ref<string>('');
const dateRange = ref<[string, string] | null>(null);
const activeQuickDate = ref<'1y' | '3y' | '5y' | 'all' | 'custom'>('1y');

// Data
const loading = ref(false);
const errorMessage = ref('');
const result = ref<PricingAnalysisResult | null>(null);
const hoveredScatter = ref<{
  x: number;
  y: number;
  signDate: string;
  customerName: string;
  contractNo: string;
  unitPriceCents: number;
  quantity: number;
} | null>(null);

const infoDialogVisible = ref(false);

const { setQuery } = useListRouteQuery();

const page = computed(() => Number(route.query.page ?? '1') || 1);
const pageSize = computed(() => Number(route.query.pageSize ?? '10') || 10);

const PROVINCE_OPTIONS = [
  '北京', '上海', '江苏', '浙江', '广东', '山东', '湖北', '陕西', '四川', '安徽',
  '天津', '重庆', '河北', '山西', '辽宁', '吉林', '黑龙江', '福建', '江西', '河南',
  '湖南', '广西', '海南', '贵州', '云南', '西藏', '甘肃', '青海', '宁夏', '新疆', '内蒙古',
];

const CUSTOMER_TYPE_OPTIONS = [
  { value: 'university', label: '高校' },
  { value: 'research_institute', label: '科研院所' },
  { value: 'academy', label: '研究院' },
  { value: 'college', label: '学院' },
  { value: 'laboratory', label: '实验室' },
  { value: 'enterprise', label: '企业' },
  { value: 'government', label: '政府/事业单位' },
  { value: 'other', label: '其他' },
];

function formatIntYuan(cents: number): string {
  return Math.round(cents / 100).toLocaleString('zh-CN');
}

function computeQuickDateRange(type: '1y' | '3y' | '5y' | 'all'): [string, string] | null {
  if (type === 'all') return null;
  const now = new Date();
  const end = now.toISOString().slice(0, 10);
  const years = type === '1y' ? 1 : type === '3y' ? 3 : 5;
  const startYear = now.getFullYear() - years;
  const start = `${startYear}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return [start, end];
}

function applyQuickDate(type: '1y' | '3y' | '5y' | 'all') {
  activeQuickDate.value = type;
  dateRange.value = computeQuickDateRange(type);
  onSearch();
}

async function loadProducts() {
  try {
    const res = await listProducts({ pageSize: 100, includeInactive: false });
    productsList.value = res.items;
  } catch (err) {
    console.error('Failed to load products list:', err);
  }
}

async function loadData() {
  if (!canViewContractAmount.value) {
    errorMessage.value = '您暂无合同金额查看权限，无法查看价格分析';
    return;
  }
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await fetchPricingAnalysis({
      productId: selectedProductId.value || undefined,
      customerRole: selectedCustomerRole.value,
      customerTypes: selectedCustomerType.value || undefined,
      province: selectedProvince.value || undefined,
      q: keyword.value.trim() || undefined,
      startDate: dateRange.value?.[0] || undefined,
      endDate: dateRange.value?.[1] || undefined,
      page: page.value,
      pageSize: pageSize.value,
    });
    result.value = res;
  } catch (error) {
    const failure = parseContentLoadFailure(error, '加载价格分析失败');
    errorMessage.value = failure.errorMessage;
    ElMessage.error(formatApiError(error, '加载价格分析失败'));
  } finally {
    loading.value = false;
  }
}

function onSearch() {
  setQuery({
    productId: selectedProductId.value ? String(selectedProductId.value) : undefined,
    customerRole: selectedCustomerRole.value,
    customerType: selectedCustomerType.value || undefined,
    province: selectedProvince.value || undefined,
    q: keyword.value.trim() || undefined,
    startDate: dateRange.value?.[0] || undefined,
    endDate: dateRange.value?.[1] || undefined,
    page: '1',
  });
}

function onReset() {
  selectedProductId.value = undefined;
  selectedCustomerRole.value = 'end_user';
  selectedCustomerType.value = '';
  selectedProvince.value = '';
  keyword.value = '';
  activeQuickDate.value = 'all';
  dateRange.value = null;
  setQuery({
    productId: undefined,
    customerRole: 'end_user',
    customerType: undefined,
    province: undefined,
    q: undefined,
    startDate: undefined,
    endDate: undefined,
    page: '1',
  });
}

function handlePageChange(newPage: number) {
  setQuery({ page: String(newPage) });
}

function handleSizeChange(newSize: number) {
  setQuery({ pageSize: String(newSize), page: '1' });
}

function viewContract(contractId: number) {
  void router.push(`/contracts/${contractId}`);
}

// Coordinate calculations for Price Band
const bandPositions = computed(() => {
  if (!result.value || result.value.summary.totalUnits === 0) {
    return {
      minPct: 0,
      medianPct: 30,
      avgPct: 45,
      latestPct: 60,
      suggestedMinPct: 70,
      suggestedMaxPct: 80,
      maxPct: 100,
    };
  }
  const s = result.value.summary;
  const min = s.minPriceCents;
  const max = Math.max(s.maxPriceCents, min + 1);
  const range = max - min;

  const toPct = (val: number) => Math.max(0, Math.min(100, ((val - min) / range) * 100));

  return {
    minPct: 0,
    medianPct: toPct(s.medianPriceCents),
    avgPct: toPct(s.weightedAvgPriceCents),
    latestPct: toPct(s.latestPriceCents),
    suggestedMinPct: toPct(s.suggestedMinPriceCents),
    suggestedMaxPct: toPct(s.suggestedMaxPriceCents),
    maxPct: 100,
  };
});

// SVG Trend Chart Dimensions & Computations
const chartWidth = 600;
const chartHeight = 240;
const chartPadding = { top: 25, right: 30, bottom: 35, left: 65 };

const chartData = computed(() => {
  if (!result.value || result.value.trend.length === 0) {
    return { months: [], yTicks: [], linePath: '', dots: [], scatterDots: [] };
  }
  const trend = result.value.trend;
  const scatters = result.value.scatterPoints;
  const summary = result.value.summary;

  // Max Y price rounded up gracefully
  const maxY = Math.max(summary.maxPriceCents, 100000);
  const niceMax = Math.ceil((maxY / 100) * 1.15 / 5000) * 5000 * 100;

  const yTicks = [
    { value: niceMax, label: formatIntYuan(niceMax) },
    { value: niceMax * 0.75, label: formatIntYuan(niceMax * 0.75) },
    { value: niceMax * 0.5, label: formatIntYuan(niceMax * 0.5) },
    { value: niceMax * 0.25, label: formatIntYuan(niceMax * 0.25) },
    { value: 0, label: '0' },
  ];

  const usableWidth = chartWidth - chartPadding.left - chartPadding.right;
  const usableHeight = chartHeight - chartPadding.top - chartPadding.bottom;

  const months = trend.map((t, idx) => {
    const x =
      trend.length === 1
        ? chartPadding.left + usableWidth / 2
        : chartPadding.left + (idx / (trend.length - 1)) * usableWidth;
    return {
      period: t.period,
      x,
      medianPriceCents: t.medianPriceCents,
      avgPriceCents: t.weightedAvgPriceCents,
      units: t.totalUnits,
      contracts: t.contractCount,
    };
  });

  const monthXMap = new Map<string, number>();
  months.forEach((m) => monthXMap.set(m.period, m.x));

  const getY = (cents: number) =>
    chartPadding.top + usableHeight - (Math.min(cents, niceMax) / niceMax) * usableHeight;

  // Monthly Median Line
  const linePoints = months.map((m) => `${m.x},${getY(m.medianPriceCents)}`);
  const linePath = linePoints.length > 0 ? `M ${linePoints.join(' L ')}` : '';

  // Monthly Line Nodes
  const dots = months.map((m) => ({
    x: m.x,
    y: getY(m.medianPriceCents),
    period: m.period,
    median: m.medianPriceCents,
  }));

  // Scatter Dots
  const scatterDots = scatters
    .filter((s) => monthXMap.has(s.period))
    .map((s) => {
      const baseX = monthXMap.get(s.period)!;
      // Slight jitter on X if multiple dots in same month to prevent overlap
      const jitter = ((s.contractId % 7) - 3) * 3;
      return {
        x: baseX + jitter,
        y: getY(s.unitPriceCents),
        signDate: s.signDate,
        customerName: s.customerName,
        contractNo: s.contractNo,
        unitPriceCents: s.unitPriceCents,
        quantity: s.quantity,
      };
    });

  return { months, yTicks, linePath, dots, scatterDots };
});

// Max value helpers for horizontal bar charts in Factors Overview
const maxCustomerTypePrice = computed(() => {
  const items = result.value?.factors.byCustomerType ?? [];
  return Math.max(1, ...items.map((i) => i.avgPriceCents));
});

const maxRegionPrice = computed(() => {
  const items = result.value?.factors.byRegion ?? [];
  return Math.max(1, ...items.map((i) => i.avgPriceCents));
});

const maxTierPrice = computed(() => {
  const items = result.value?.factors.byQuantityTier ?? [];
  return Math.max(1, ...items.map((i) => i.avgPriceCents));
});

onMounted(() => {
  void loadProducts();
  // Read initial query from URL
  if (route.query.productId) selectedProductId.value = Number(route.query.productId);
  if (route.query.customerRole === 'buyer' || route.query.customerRole === 'end_user') {
    selectedCustomerRole.value = route.query.customerRole;
  }
  if (route.query.customerType) selectedCustomerType.value = String(route.query.customerType);
  if (route.query.province) selectedProvince.value = String(route.query.province);
  if (route.query.q) keyword.value = String(route.query.q);
  if (route.query.startDate && route.query.endDate) {
    dateRange.value = [String(route.query.startDate), String(route.query.endDate)];
    activeQuickDate.value = 'custom';
  } else {
    activeQuickDate.value = 'all';
    dateRange.value = null;
  }
  void loadData();
});

watch(
  () => [
    route.query.productId,
    route.query.customerRole,
    route.query.customerType,
    route.query.province,
    route.query.q,
    route.query.startDate,
    route.query.endDate,
    route.query.page,
    route.query.pageSize,
  ],
  () => {
    void loadData();
  },
);
</script>

<template>
  <div class="pricing-analysis-container">
    <!-- Header -->
    <header class="page-header">
      <div class="header-left">
        <h1 class="page-title">仪器价格分析</h1>
        <p class="page-desc">基于历史成交数据，提供价格趋势、参考区间与市场分析，辅助科学报价</p>
      </div>
      <div class="header-actions">
        <el-button class="subtle-btn" @click="infoDialogVisible = true">
          <el-icon><InfoFilled /></el-icon>数据说明
        </el-button>
      </div>
    </header>

    <!-- Filter Card -->
    <section class="filter-card">
      <div class="filter-row top-row">
        <div class="filter-item">
          <label class="filter-label">仪器型号</label>
          <el-select
            v-model="selectedProductId"
            placeholder="全部型号"
            clearable
            filterable
            class="filter-control"
            @change="onSearch"
          >
            <el-option :value="undefined" label="全部型号" />
            <el-option
              v-for="p in productsList"
              :key="p.id"
              :value="p.id"
              :label="`${p.brand} ${p.model} (${p.name})`"
            />
          </el-select>
        </div>

        <div class="filter-item">
          <label class="filter-label">客户类型</label>
          <el-select
            v-model="selectedCustomerType"
            placeholder="全部类型"
            clearable
            class="filter-control"
            @change="onSearch"
          >
            <el-option value="" label="全部类型" />
            <el-option
              v-for="t in CUSTOMER_TYPE_OPTIONS"
              :key="t.value"
              :value="t.value"
              :label="t.label"
            />
          </el-select>
        </div>

        <div class="filter-item">
          <label class="filter-label">销售地区</label>
          <el-select
            v-model="selectedProvince"
            placeholder="全部地区"
            clearable
            filterable
            class="filter-control"
            @change="onSearch"
          >
            <el-option value="" label="全部地区" />
            <el-option
              v-for="prov in PROVINCE_OPTIONS"
              :key="prov"
              :value="prov"
              :label="prov"
            />
          </el-select>
        </div>

        <div class="filter-item search-input-item">
          <label class="filter-label">关键词搜索</label>
          <el-input
            v-model="keyword"
            placeholder="型号 / 品牌 / 客户名称"
            clearable
            class="filter-control"
            @keyup.enter="onSearch"
          />
        </div>
      </div>

      <div class="filter-row bottom-row">
        <div class="filter-item role-item">
          <label class="filter-label">统计口径</label>
          <el-radio-group v-model="selectedCustomerRole" size="small" @change="onSearch">
            <el-radio-button value="end_user">实际使用单位</el-radio-button>
            <el-radio-button value="buyer">签约买方</el-radio-button>
          </el-radio-group>
        </div>

        <div class="filter-item date-item">
          <label class="filter-label">签约时间区间</label>
          <el-date-picker
            v-model="dateRange"
            type="daterange"
            range-separator="至"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            value-format="YYYY-MM-DD"
            class="date-picker-control"
            @change="activeQuickDate = 'custom'; onSearch()"
          />
        </div>

        <div class="quick-dates-group">
          <button
            type="button"
            class="quick-pill-btn"
            :class="{ active: activeQuickDate === '1y' }"
            @click="applyQuickDate('1y')"
          >
            近1年
          </button>
          <button
            type="button"
            class="quick-pill-btn"
            :class="{ active: activeQuickDate === '3y' }"
            @click="applyQuickDate('3y')"
          >
            近3年
          </button>
          <button
            type="button"
            class="quick-pill-btn"
            :class="{ active: activeQuickDate === '5y' }"
            @click="applyQuickDate('5y')"
          >
            近5年
          </button>
          <button
            type="button"
            class="quick-pill-btn"
            :class="{ active: activeQuickDate === 'all' }"
            @click="applyQuickDate('all')"
          >
            全部
          </button>
        </div>

        <div class="filter-btns">
          <el-button type="primary" class="primary-query-btn" @click="onSearch">
            <el-icon><Search /></el-icon>查询
          </el-button>
          <el-button class="reset-btn" @click="onReset">
            <el-icon><Refresh /></el-icon>重置
          </el-button>
        </div>
      </div>
    </section>

    <!-- Error State -->
    <el-alert
      v-if="errorMessage"
      :title="errorMessage"
      type="error"
      show-icon
      class="mb-4"
      :closable="false"
    />

    <!-- Main Content with MotionReveal -->
    <MotionReveal :content-key="loading ? 'loading' : `loaded-${page}-${pageSize}`">
      <el-skeleton v-if="loading && !result" :rows="10" animated class="my-4" />

      <div v-else-if="result" class="dashboard-content">
        <!-- 1. 价格成交带卡片 -->
        <section class="analysis-card price-band-card">
          <div class="card-header-bar">
            <div class="section-title">
              <span class="title-indicator" />
              <h2>价格成交带</h2>
              <span class="title-sub">基于历史成交数据的价格参考范围（单位：元）</span>
            </div>
          </div>

          <div class="price-band-body">
            <!-- Left: Gradient Spectrum Track -->
            <div class="spectrum-wrapper">
              <!-- Markers Track Area -->
              <div class="spectrum-container">
                <div class="spectrum-track" />

                <!-- Markers pinned along the spectrum -->
                <div class="marker-container">
                  <!-- 最低价 -->
                  <div class="marker-point pin-min">
                    <span class="marker-price">¥{{ formatIntYuan(result.summary.minPriceCents) }}</span>
                    <span class="marker-label">最低价</span>
                  </div>

                  <!-- 中位价 -->
                  <div
                    v-if="result.summary.totalUnits > 0"
                    class="marker-point pin-median"
                    :style="{ left: `${bandPositions.medianPct}%` }"
                  >
                    <span class="marker-dot median-dot" />
                    <span class="marker-price">¥{{ formatIntYuan(result.summary.medianPriceCents) }}</span>
                    <span class="marker-label">中位价</span>
                  </div>

                  <!-- 平均成交价 -->
                  <div
                    v-if="result.summary.totalUnits > 0"
                    class="marker-point pin-avg"
                    :style="{ left: `${bandPositions.avgPct}%` }"
                  >
                    <span class="marker-dot avg-dot" />
                    <span class="marker-price highlight-price">¥{{ formatIntYuan(result.summary.weightedAvgPriceCents) }}</span>
                    <span class="marker-label highlight-label">平均成交价</span>
                  </div>

                  <!-- 最近成交价 -->
                  <div
                    v-if="result.summary.latestPriceCents > 0"
                    class="marker-point pin-latest"
                    :style="{ left: `${bandPositions.latestPct}%` }"
                  >
                    <span class="marker-dot latest-dot" />
                    <span class="marker-price">¥{{ formatIntYuan(result.summary.latestPriceCents) }}</span>
                    <span class="marker-label">最近成交价</span>
                    <span v-if="result.summary.latestSignDate" class="marker-sub">
                      {{ result.summary.latestSignDate }}
                    </span>
                  </div>

                  <!-- 建议报价区间 Pill Badge -->
                  <div
                    v-if="result.summary.suggestedMinPriceCents > 0"
                    class="marker-point pin-suggested"
                    :style="{ left: `${(bandPositions.suggestedMinPct + bandPositions.suggestedMaxPct) / 2}%` }"
                  >
                    <div class="suggested-pill">
                      <span class="suggested-price">
                        ¥{{ formatIntYuan(result.summary.suggestedMinPriceCents) }} ~ {{ formatIntYuan(result.summary.suggestedMaxPriceCents) }}
                      </span>
                      <span class="suggested-label">建议报价区间</span>
                    </div>
                  </div>

                  <!-- 最高价 -->
                  <div class="marker-point pin-max">
                    <span class="marker-price">¥{{ formatIntYuan(result.summary.maxPriceCents) }}</span>
                    <span class="marker-label">最高价</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Right: Total Sales KPI Card -->
            <div class="sales-kpi-card">
              <div class="kpi-icon-wrapper">
                <el-icon class="kpi-box-icon"><Box /></el-icon>
              </div>
              <div class="kpi-text-wrapper">
                <span class="kpi-kicker">已出售</span>
                <div class="kpi-number">
                  <span class="kpi-val">{{ result.summary.totalUnits }}</span>
                  <span class="kpi-unit">台</span>
                </div>
                <span class="kpi-sub">累计成交数量 ({{ result.summary.contractCount }}笔合同)</span>
              </div>
            </div>
          </div>
        </section>

        <!-- 2. 中部左右两栏：价格走势图 & 影响因素概览 -->
        <div class="two-column-grid">
          <!-- Left: 价格走势图 -->
          <section class="analysis-card trend-section">
            <div class="card-header-bar">
              <div class="section-title">
                <span class="title-indicator" />
                <h2>价格走势图</h2>
              </div>
              <div class="chart-legend">
                <span class="legend-item"><i class="scatter-legend-icon" />成交价格</span>
                <span class="legend-item"><i class="line-legend-icon" />月度中位价</span>
              </div>
            </div>

            <div class="chart-container">
              <div class="y-axis-title">成交价格（元）</div>

              <div v-if="chartData.months.length === 0" class="empty-chart">
                <el-empty description="暂无符合时间条件的成交价格走势" :image-size="80" />
              </div>

              <div v-else class="svg-chart-wrapper">
                <svg
                  :viewBox="`0 0 ${chartWidth} ${chartHeight}`"
                  class="trend-svg"
                  preserveAspectRatio="xMidYMid meet"
                >
                  <!-- Horizontal Grid Lines & Y Labels -->
                  <g class="grid-lines">
                    <g v-for="tick in chartData.yTicks" :key="tick.value">
                      <line
                        :x1="chartPadding.left"
                        :y1="chartPadding.top + (chartHeight - chartPadding.top - chartPadding.bottom) * (1 - tick.value / (chartData.yTicks[0]?.value || 1))"
                        :x2="chartWidth - chartPadding.right"
                        :y2="chartPadding.top + (chartHeight - chartPadding.top - chartPadding.bottom) * (1 - tick.value / (chartData.yTicks[0]?.value || 1))"
                        stroke="#e2e8f0"
                        stroke-dasharray="3 3"
                      />
                      <text
                        :x="chartPadding.left - 8"
                        :y="chartPadding.top + (chartHeight - chartPadding.top - chartPadding.bottom) * (1 - tick.value / (chartData.yTicks[0]?.value || 1)) + 4"
                        text-anchor="end"
                        class="y-tick-label"
                      >
                        {{ tick.label }}
                      </text>
                    </g>
                  </g>

                  <!-- Monthly Median Trend Line -->
                  <path
                    :d="chartData.linePath"
                    fill="none"
                    stroke="#1d4ed8"
                    stroke-width="2.5"
                    stroke-linejoin="round"
                    class="trend-line-path"
                  />

                  <!-- Individual Scatter Dots -->
                  <g class="scatter-dots">
                    <circle
                      v-for="(pt, idx) in chartData.scatterDots"
                      :key="idx"
                      :cx="pt.x"
                      :cy="pt.y"
                      r="4"
                      fill="#93c5fd"
                      stroke="#3b82f6"
                      stroke-width="1.5"
                      class="scatter-dot"
                      @mouseenter="hoveredScatter = pt"
                      @mouseleave="hoveredScatter = null"
                    />
                  </g>

                  <!-- Monthly Median Line Nodes -->
                  <g class="trend-nodes">
                    <circle
                      v-for="(dot, idx) in chartData.dots"
                      :key="idx"
                      :cx="dot.x"
                      :cy="dot.y"
                      r="4.5"
                      fill="#1d4ed8"
                      stroke="#ffffff"
                      stroke-width="2"
                      class="trend-node"
                    />
                  </g>

                  <!-- X-Axis Labels -->
                  <g class="x-axis-labels">
                    <text
                      v-for="m in chartData.months"
                      :key="m.period"
                      :x="m.x"
                      :y="chartHeight - 10"
                      text-anchor="middle"
                      class="x-tick-label"
                    >
                      {{ m.period }}
                    </text>
                  </g>
                </svg>

                <!-- Floating Hover Tooltip -->
                <div
                  v-if="hoveredScatter"
                  class="scatter-tooltip"
                  :style="{ left: `${hoveredScatter.x}px`, top: `${hoveredScatter.y - 65}px` }"
                >
                  <strong>{{ hoveredScatter.customerName }}</strong>
                  <div class="tooltip-detail">
                    <span>单价: ¥{{ formatIntYuan(hoveredScatter.unitPriceCents) }}</span>
                    <span>数量: {{ hoveredScatter.quantity }}台</span>
                  </div>
                  <div class="tooltip-sub">
                    <span>{{ hoveredScatter.signDate }} · {{ hoveredScatter.contractNo }}</span>
                  </div>
                </div>

                <div class="x-axis-title">月份</div>
              </div>
            </div>
          </section>

          <!-- Right: 影响因素概览 -->
          <section class="analysis-card factors-section">
            <div class="card-header-bar">
              <div class="section-title">
                <span class="title-indicator" />
                <h2>影响因素概览</h2>
                <span class="title-sub">不同维度下的成交价格对比（柱状图为平均成交单价，单位：元）</span>
              </div>
            </div>

            <div class="factors-body">
              <div class="factor-subgroup">
                <h3 class="factor-group-title">按客户类型</h3>
                <div class="factor-bar-list">
                  <div
                    v-for="item in result.factors.byCustomerType"
                    :key="item.key"
                    class="factor-bar-row"
                  >
                    <span class="factor-name">{{ item.label }}</span>
                    <div class="bar-track">
                      <div
                        class="bar-fill"
                        :style="{ width: `${(item.avgPriceCents / maxCustomerTypePrice) * 100}%` }"
                      />
                    </div>
                    <span class="factor-price">¥{{ formatIntYuan(item.avgPriceCents) }}</span>
                  </div>
                  <div v-if="result.factors.byCustomerType.length === 0" class="empty-factor">
                    暂无客户类型数据
                  </div>
                </div>
              </div>

              <div class="factor-subgroup">
                <h3 class="factor-group-title">按区域</h3>
                <div class="factor-bar-list">
                  <div
                    v-for="item in result.factors.byRegion"
                    :key="item.key"
                    class="factor-bar-row"
                  >
                    <span class="factor-name">{{ item.label }}</span>
                    <div class="bar-track">
                      <div
                        class="bar-fill"
                        :style="{ width: `${(item.avgPriceCents / maxRegionPrice) * 100}%` }"
                      />
                    </div>
                    <span class="factor-price">¥{{ formatIntYuan(item.avgPriceCents) }}</span>
                  </div>
                  <div v-if="result.factors.byRegion.length === 0" class="empty-factor">
                    暂无区域数据
                  </div>
                </div>
              </div>

              <div class="factor-subgroup">
                <h3 class="factor-group-title">按数量区间</h3>
                <div class="factor-bar-grid">
                  <div
                    v-for="item in result.factors.byQuantityTier"
                    :key="item.key"
                    class="factor-bar-row"
                  >
                    <span class="factor-name">{{ item.label }}</span>
                    <div class="bar-track">
                      <div
                        class="bar-fill"
                        :style="{ width: `${(item.avgPriceCents / maxTierPrice) * 100}%` }"
                      />
                    </div>
                    <span class="factor-price">¥{{ formatIntYuan(item.avgPriceCents) }}</span>
                  </div>
                  <div v-if="result.factors.byQuantityTier.length === 0" class="empty-factor">
                    暂无台数梯度数据
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- 3. 成交价格样本表格 -->
        <section class="analysis-card samples-table-card">
          <div class="card-header-bar table-header-bar">
            <div class="section-title">
              <el-icon class="table-icon"><Document /></el-icon>
              <h2>成交价格样本</h2>
            </div>
            <div class="table-meta">
              <span class="count-badge">共 {{ result.total }} 条数据</span>
            </div>
          </div>

          <el-table
            :data="result.items"
            style="width: 100%"
            class="samples-table"
            empty-text="暂无匹配的成交明细记录"
          >
            <el-table-column prop="signDate" label="成交日期" width="120">
              <template #default="{ row }">
                <span class="cell-date">{{ row.signDate || '—' }}</span>
              </template>
            </el-table-column>

            <el-table-column prop="model" label="仪器型号" width="130">
              <template #default="{ row }">
                <span class="cell-model">{{ row.model }}</span>
              </template>
            </el-table-column>

            <el-table-column prop="customerName" label="客户名称" min-width="200">
              <template #default="{ row }">
                <span class="cell-customer" :title="row.customerName">{{ row.customerName }}</span>
              </template>
            </el-table-column>

            <el-table-column prop="customerType" label="客户类型" width="100">
              <template #default="{ row }">
                <el-tag
                  v-if="row.customerType"
                  size="small"
                  :type="row.customerType === 'university' ? 'primary' : row.customerType === 'research_institute' ? 'success' : 'info'"
                  effect="light"
                  class="type-tag"
                >
                  {{ row.customerType === 'university' ? '大学' : row.customerType === 'research_institute' ? '研究所' : row.customerType === 'enterprise' ? '企业' : '其他' }}
                </el-tag>
                <span v-else class="text-gray-400">—</span>
              </template>
            </el-table-column>

            <el-table-column prop="province" label="地区" width="90">
              <template #default="{ row }">
                <span>{{ row.province || '—' }}</span>
              </template>
            </el-table-column>

            <el-table-column prop="unitPriceCents" label="成交单价 (元)" width="140" align="right">
              <template #default="{ row }">
                <span class="cell-price">¥ {{ yuan(row.unitPriceCents) }}</span>
              </template>
            </el-table-column>

            <el-table-column prop="quantity" label="数量" width="80" align="center">
              <template #default="{ row }">
                <span>{{ row.quantity }} 台</span>
              </template>
            </el-table-column>

            <el-table-column prop="relativeMedianPercent" label="相对中位价" width="120" align="center">
              <template #default="{ row }">
                <span
                  v-if="row.relativeMedianPercent !== null"
                  class="relative-percent"
                  :class="{
                    'percent-up': row.relativeMedianPercent > 0,
                    'percent-down': row.relativeMedianPercent < 0,
                    'percent-zero': row.relativeMedianPercent === 0,
                  }"
                >
                  {{ row.relativeMedianPercent > 0 ? `+${row.relativeMedianPercent}%` : `${row.relativeMedianPercent}%` }}
                </span>
                <span v-else class="text-gray-400">—</span>
              </template>
            </el-table-column>

            <el-table-column prop="ownerAccountName" label="销售负责人" width="110">
              <template #default="{ row }">
                <span>{{ row.ownerAccountName }}</span>
              </template>
            </el-table-column>

            <el-table-column prop="contractNo" label="来源合同" width="140">
              <template #default="{ row }">
                <el-link
                  type="primary"
                  :underline="false"
                  class="contract-link"
                  @click="viewContract(row.contractId)"
                >
                  {{ row.contractNo }}
                </el-link>
              </template>
            </el-table-column>

            <el-table-column label="操作" width="70" align="center">
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="viewContract(row.contractId)"
                >
                  详情
                </el-button>
              </template>
            </el-table-column>
          </el-table>

          <!-- Table Pagination -->
          <div class="table-pagination-bar">
            <el-pagination
              :current-page="page"
              :page-size="pageSize"
              :total="result.total"
              :page-sizes="[10, 20, 50]"
              layout="total, sizes, prev, pager, next, jumper"
              background
              @current-change="handlePageChange"
              @size-change="handleSizeChange"
            />
          </div>
        </section>
      </div>
    </MotionReveal>

    <!-- Data Explanation Dialog -->
    <el-dialog
      v-model="infoDialogVisible"
      title="仪器价格分析数据说明"
      width="540px"
      destroy-on-close
    >
      <div class="info-dialog-content">
        <h4>1. 统计数据源</h4>
        <p>仅统计状态为「已签署」、「执行中」及「已完成」的有效正式合同，已取消或草稿合同不纳入计算；自动剔除单价为 0 元的赠机、耗材或赠送配件。</p>

        <h4>2. 加权平均成交价</h4>
        <p>按【总成交金额 ÷ 总成交台数】加权计算，相比简单算术平均更能反映批量优惠及单件实际成交水准。</p>

        <h4>3. 中位价</h4>
        <p>所有成交单价按升序排列后的正中值（50%分位），不易受个别极端特价或超豪华配置大单的影响。</p>

        <h4>4. 建议报价区间</h4>
        <p>根据历史四分位密集区间（55%~75%分位）测算，为销售在发起新商机报价谈判时提供兼具利润空间与客户接受度的参考基准。</p>

        <h4>5. 统计口径切换</h4>
        <p>【实际使用单位】：优先匹配合同最终用户（课题组/实验室），无最终用户时回退至买方；【签约买方】：严格匹配签约甲方（如招投标代理公司、外贸公司）。</p>
      </div>
      <template #footer>
        <el-button type="primary" @click="infoDialogVisible = false">了解并关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.pricing-analysis-container {
  padding: 16px 20px 32px;
  background-color: #f4f6fa;
  min-height: calc(100vh - 60px);
}

/* Page Header */
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
}

.page-title {
  font-size: 20px;
  font-weight: 700;
  color: #0f172a;
  margin: 0 0 4px;
}

.page-desc {
  font-size: 13px;
  color: #64748b;
  margin: 0;
}

.subtle-btn {
  background-color: #ffffff;
  border: 1px solid #e2e8f0;
  color: #475569;
  border-radius: 6px;
}

/* Filter Card */
.filter-card {
  background-color: #ffffff;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
  padding: 16px;
  margin-bottom: 16px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
}

.top-row {
  margin-bottom: 12px;
}

.filter-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.filter-label {
  font-size: 13px;
  color: #475569;
  white-space: nowrap;
  font-weight: 500;
}

.filter-control {
  width: 180px;
}

.search-input-item .filter-control {
  width: 220px;
}

.date-picker-control {
  width: 260px;
}

.quick-dates-group {
  display: flex;
  background-color: #f1f5f9;
  border-radius: 6px;
  padding: 2px;
  gap: 2px;
}

.quick-pill-btn {
  border: none;
  background: transparent;
  padding: 4px 10px;
  font-size: 12px;
  border-radius: 4px;
  color: #64748b;
  cursor: pointer;
  transition: all 0.15s ease;
}

.quick-pill-btn:hover {
  color: #1e293b;
}

.quick-pill-btn.active {
  background-color: #1d4ed8;
  color: #ffffff;
  font-weight: 500;
}

.filter-btns {
  margin-left: auto;
  display: flex;
  gap: 8px;
}

.primary-query-btn {
  background-color: #1d4ed8;
  border-color: #1d4ed8;
}

.reset-btn {
  border-color: #cbd5e1;
}

/* Card Base */
.analysis-card {
  background-color: #ffffff;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
  padding: 18px 20px;
  margin-bottom: 16px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

.card-header-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}

.section-title {
  display: flex;
  align-items: center;
}

.title-indicator {
  width: 3px;
  height: 16px;
  background-color: #1d4ed8;
  border-radius: 2px;
  margin-right: 8px;
}

.section-title h2 {
  font-size: 16px;
  font-weight: 600;
  color: #0f172a;
  margin: 0;
}

.title-sub {
  font-size: 12px;
  color: #64748b;
  margin-left: 10px;
}

/* 1. Price Band Card */
.price-band-body {
  display: flex;
  gap: 24px;
  align-items: center;
}

.spectrum-wrapper {
  flex: 1;
  padding: 24px 10px 10px;
}

.spectrum-container {
  position: relative;
  width: 100%;
}

.spectrum-track {
  height: 12px;
  border-radius: 6px;
  background: linear-gradient(90deg, #bfdbfe 0%, #60a5fa 45%, #2563eb 100%);
  position: relative;
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.08);
}

.marker-container {
  position: relative;
  width: 100%;
  height: 60px;
}

.marker-point {
  position: absolute;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  white-space: nowrap;
}

.pin-min {
  left: 0;
  transform: translateX(0);
  align-items: flex-start;
  top: 10px;
}

.pin-max {
  right: 0;
  left: auto;
  transform: translateX(0);
  align-items: flex-end;
  top: 10px;
}

.pin-median,
.pin-avg,
.pin-latest {
  top: 8px;
}

.marker-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-bottom: 4px;
  border: 2px solid #ffffff;
}

.median-dot {
  background-color: #0284c7;
}

.avg-dot {
  background-color: #1d4ed8;
  width: 10px;
  height: 10px;
}

.latest-dot {
  background-color: #ea580c;
}

.marker-price {
  font-size: 14px;
  font-weight: 700;
  color: #0f172a;
}

.highlight-price {
  font-size: 15px;
  color: #1d4ed8;
  font-weight: 800;
}

.marker-label {
  font-size: 11px;
  color: #64748b;
  margin-top: 1px;
}

.highlight-label {
  color: #1d4ed8;
  font-weight: 600;
}

.marker-sub {
  font-size: 10px;
  color: #94a3b8;
}

/* Suggested Quote Pill */
.pin-suggested {
  top: -46px;
}

.suggested-pill {
  background: #ffffff;
  border: 1.5px solid #2563eb;
  padding: 4px 12px;
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  box-shadow: 0 4px 10px rgba(37, 99, 235, 0.15);
}

.suggested-price {
  font-size: 12px;
  font-weight: 700;
  color: #1d4ed8;
}

.suggested-label {
  font-size: 10px;
  color: #2563eb;
}

/* KPI Box on Right */
.sales-kpi-card {
  width: 220px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 14px 18px;
  display: flex;
  align-items: center;
  gap: 14px;
}

.kpi-icon-wrapper {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: #eff6ff;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #2563eb;
  font-size: 22px;
}

.kpi-kicker {
  font-size: 11px;
  color: #64748b;
}

.kpi-number {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.kpi-val {
  font-size: 26px;
  font-weight: 800;
  color: #0f172a;
}

.kpi-unit {
  font-size: 13px;
  font-weight: 600;
  color: #475569;
}

.kpi-sub {
  font-size: 11px;
  color: #94a3b8;
}

/* 2. Two-Column Grid */
.two-column-grid {
  display: grid;
  grid-template-columns: 1.35fr 1fr;
  gap: 16px;
  margin-bottom: 16px;
}

/* Trend Chart */
.chart-legend {
  display: flex;
  gap: 16px;
  font-size: 12px;
  color: #475569;
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 6px;
}

.scatter-legend-icon {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #93c5fd;
  border: 1.5px solid #3b82f6;
  display: inline-block;
}

.line-legend-icon {
  width: 14px;
  height: 2.5px;
  background: #1d4ed8;
  display: inline-block;
}

.chart-container {
  position: relative;
  width: 100%;
}

.y-axis-title {
  font-size: 11px;
  color: #64748b;
  margin-bottom: 4px;
}

.x-axis-title {
  font-size: 11px;
  color: #64748b;
  text-align: right;
  margin-top: -6px;
  padding-right: 20px;
}

.svg-chart-wrapper {
  position: relative;
  width: 100%;
}

.trend-svg {
  width: 100%;
  height: auto;
  overflow: visible;
}

.y-tick-label,
.x-tick-label {
  font-size: 10.5px;
  fill: #64748b;
  font-family: inherit;
}

.scatter-dot {
  cursor: pointer;
  transition: transform 0.1s ease;
}

.scatter-dot:hover {
  transform: scale(1.4);
}

.scatter-tooltip {
  position: absolute;
  background: #1e293b;
  color: #ffffff;
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 11px;
  pointer-events: none;
  transform: translateX(-50%);
  white-space: nowrap;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
  z-index: 10;
}

.tooltip-detail {
  display: flex;
  gap: 8px;
  margin: 2px 0;
  color: #93c5fd;
}

.tooltip-sub {
  font-size: 10px;
  color: #94a3b8;
}

.empty-chart {
  padding: 30px 0;
}

/* Factors Overview */
.factors-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.factor-subgroup {
  background: #f8fafc;
  border-radius: 6px;
  padding: 12px 14px;
}

.factor-group-title {
  font-size: 12.5px;
  font-weight: 600;
  color: #334155;
  margin: 0 0 10px;
}

.factor-bar-list,
.factor-bar-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.factor-bar-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 16px;
}

.factor-bar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.factor-name {
  width: 80px;
  color: #475569;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bar-track {
  flex: 1;
  height: 8px;
  background: #e2e8f0;
  border-radius: 4px;
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  background: #3b82f6;
  border-radius: 4px;
  transition: width 0.3s ease;
}

.factor-price {
  width: 65px;
  text-align: right;
  font-weight: 600;
  color: #1e293b;
}

.empty-factor {
  font-size: 11px;
  color: #94a3b8;
  padding: 4px 0;
}

/* 3. Samples Table Card */
.samples-table-card {
  padding: 16px 20px;
}

.table-header-bar {
  margin-bottom: 12px;
}

.table-icon {
  font-size: 18px;
  color: #2563eb;
  margin-right: 6px;
}

.count-badge {
  font-size: 12px;
  color: #64748b;
  background: #f1f5f9;
  padding: 3px 8px;
  border-radius: 4px;
}

.cell-date {
  font-family: monospace;
  color: #475569;
}

.cell-model {
  font-weight: 600;
  color: #0f172a;
}

.cell-customer {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-price {
  font-weight: 700;
  color: #0f172a;
  font-family: monospace;
}

.relative-percent {
  font-weight: 600;
  font-size: 12px;
}

.percent-up {
  color: #dc2626;
}

.percent-down {
  color: #16a34a;
}

.percent-zero {
  color: #64748b;
}

.contract-link {
  font-family: monospace;
  font-weight: 500;
}

.table-pagination-bar {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

/* Dialog content */
.info-dialog-content h4 {
  font-size: 14px;
  font-weight: 600;
  color: #1e293b;
  margin: 14px 0 4px;
}

.info-dialog-content h4:first-child {
  margin-top: 0;
}

.info-dialog-content p {
  font-size: 13px;
  color: #64748b;
  line-height: 1.6;
  margin: 0;
}

@media (max-width: 1024px) {
  .two-column-grid {
    grid-template-columns: 1fr;
  }
  .price-band-body {
    flex-direction: column;
    align-items: stretch;
  }
  .sales-kpi-card {
    width: 100%;
  }
}
</style>
