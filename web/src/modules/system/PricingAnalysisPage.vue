<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage, inYuan } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Box,
  Document,
  Refresh,
  Search,
} from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import type {
  PricingAnalysisResult,
  PricingCustomerRole,
  ProductPublic,
} from '@ruiding/shared';
import {
  labelOf,
  ORGANIZATION_TYPES,
  ORGANIZATION_TYPE_LABELS,
} from '@ruiding/shared';
import { listProducts } from '../../api/catalog';
import { fetchPricingAnalysis } from '../../api/pricing-analysis';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import { yuan } from '../../utils/format';
import MotionReveal from '../../components/MotionReveal.vue';
import ProcurementCostAnalysisTab from './pricing/ProcurementCostAnalysisTab.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const pricingAccess = computed(() => auth.pricingAnalysisAccess);

const activeTab = computed<'sales' | 'procurement' | null>({
  get: () => {
    if (route.query.tab === 'procurement' && pricingAccess.value.procurement) return 'procurement';
    if (pricingAccess.value.sales) return 'sales';
    return pricingAccess.value.procurement ? 'procurement' : null;
  },
  set: (val) => {
    setQuery({ tab: val === 'sales' ? undefined : 'procurement', page: '1' });
  },
});

function switchTab(tab: 'sales' | 'procurement') {
  activeTab.value = tab;
}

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
const productsLoading = ref(false);
const productErrorMessage = ref('');
const errorMessage = ref('');
const result = ref<PricingAnalysisResult | null>(null);
const hoveredScatter = ref<{
  x: number;
  y: number;
  signDate: string;
  customerName: string;
  contractNo: string;
  contractId: number;
  unitPriceCents: number;
  quantity: number;
} | null>(null);

const { setQuery } = useListRouteQuery();

const page = computed(() => Number(route.query.page ?? '1') || 1);
const pageSize = computed(() => Number(route.query.pageSize ?? '10') || 10);

const PROVINCE_OPTIONS = [
  '北京', '上海', '江苏', '浙江', '广东', '山东', '湖北', '陕西', '四川', '安徽',
  '天津', '重庆', '河北', '山西', '辽宁', '吉林', '黑龙江', '福建', '江西', '河南',
  '湖南', '广西', '海南', '贵州', '云南', '西藏', '甘肃', '青海', '宁夏', '新疆', '内蒙古',
];

const CUSTOMER_TYPE_OPTIONS = ORGANIZATION_TYPES.map((value) => ({
  value,
  label: labelOf(ORGANIZATION_TYPE_LABELS, value),
}));

function customerTypeLabel(customerType: string | null, partyCount: number): string {
  if (!customerType && partyCount > 1) return '多方';
  return labelOf(ORGANIZATION_TYPE_LABELS, customerType);
}

function customerTypeTag(customerType: string | null): 'primary' | 'success' | 'info' {
  if (customerType === 'university') return 'primary';
  if (customerType === 'research_institute') return 'success';
  return 'info';
}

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
  productsLoading.value = true;
  productErrorMessage.value = '';
  try {
    const products: ProductPublic[] = [];
    let productPage = 1;
    let total = 0;
    do {
      const res = await listProducts({ page: productPage, pageSize: 100, includeInactive: true });
      products.push(...res.items);
      total = res.total;
      productPage += 1;
    } while (products.length < total);
    productsList.value = products;
  } catch (err) {
    productErrorMessage.value = formatApiError(err, '加载仪器型号失败');
    ElMessage.error(productErrorMessage.value);
  } finally {
    productsLoading.value = false;
  }
}

let latestRequestId = 0;

async function loadData() {
  const requestId = ++latestRequestId;
  if (!pricingAccess.value.sales) {
    errorMessage.value = '您暂无合同金额查看权限，无法查看价格分析';
    loading.value = false;
    return;
  }
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await requestTableRows(page.value, pageSize.value);
    if (requestId !== latestRequestId) return;
    result.value = res;
    if (res.page !== page.value) {
      setQuery({ page: String(res.page) });
    }
  } catch (error) {
    if (requestId !== latestRequestId) return;
    const failure = parseContentLoadFailure(error, '加载价格分析失败');
    errorMessage.value = failure.errorMessage;
    ElMessage.error(formatApiError(error, '加载价格分析失败'));
  } finally {
    if (requestId === latestRequestId) {
      loading.value = false;
    }
  }
}

function onSearch() {
  const navigated = setQuery({
    tab: activeTab.value === 'procurement' ? 'procurement' : undefined,
    productId: selectedProductId.value ? String(selectedProductId.value) : undefined,
    customerRole: selectedCustomerRole.value,
    customerType: selectedCustomerType.value || undefined,
    province: selectedProvince.value || undefined,
    q: keyword.value.trim() || undefined,
    startDate: dateRange.value?.[0] || undefined,
    endDate: dateRange.value?.[1] || undefined,
    page: '1',
  });
  if (!navigated && activeTab.value === 'sales') void loadData();
}

function onReset() {
  selectedProductId.value = undefined;
  selectedCustomerRole.value = 'end_user';
  selectedCustomerType.value = '';
  selectedProvince.value = '';
  keyword.value = '';
  activeQuickDate.value = 'all';
  dateRange.value = null;
  const navigated = setQuery({
    tab: activeTab.value === 'procurement' ? 'procurement' : undefined,
    productId: undefined,
    customerRole: 'end_user',
    customerType: undefined,
    province: undefined,
    q: undefined,
    startDate: undefined,
    endDate: undefined,
    page: '1',
  });
  if (!navigated && activeTab.value === 'sales') void loadData();
}

function handlePageChange(newPage: number) {
  if (!setQuery({ page: String(newPage) })) void loadData();
}

function handleSizeChange(newSize: number) {
  if (!setQuery({ pageSize: String(newSize), page: '1' })) void loadData();
}

function viewContract(contractId: number) {
  void router.push(`/contracts/${contractId}`);
}

function scatterTooltipStyle(point: { x: number; y: number }) {
  return {
    left: `${(point.x / chartWidth) * 100}%`,
    top: `${(point.y / chartHeight) * 100}%`,
  };
}

// Price Band Markers & Alternating Layout Computations
interface PriceBandMarker {
  key: 'latest' | 'avg' | 'median';
  label: string;
  priceCents: number;
  pct: number;
  contractId?: number;
  subText?: string;
  side: 'top' | 'bottom';
  tier: 1 | 2;
  className: string;
  dotClass: string;
  priceClass: string;
  labelClass: string;
}

const priceBandMarkers = computed<PriceBandMarker[]>(() => {
  if (!result.value || result.value.summary.totalUnits === 0) {
    return [];
  }
  const s = result.value.summary;
  const min = s.minPriceCents;
  const max = Math.max(s.maxPriceCents, min + 1);
  const range = max - min;
  const toPct = (val: number) => {
    if (s.minPriceCents === s.maxPriceCents) return 50;
    return Math.max(0, Math.min(100, ((val - min) / range) * 100));
  };

  // Handle single unit or exact same prices gracefully
  if (s.minPriceCents === s.maxPriceCents && s.totalUnits === 1) {
    return [
      {
        key: 'latest',
        label: '成交单价',
        priceCents: s.latestPriceCents || s.weightedAvgPriceCents,
        pct: 50,
        contractId: s.latestContractId ?? undefined,
        subText: s.latestSignDate || undefined,
        side: 'top',
        tier: 1,
        className: 'pin-latest',
        dotClass: 'latest-dot',
        priceClass: 'latest-price',
        labelClass: 'latest-label',
      },
    ];
  }

  const rawList: Array<{
    key: 'latest' | 'avg' | 'median';
    label: string;
    priceCents: number;
    pct: number;
    contractId?: number;
    subText?: string;
    className: string;
    dotClass: string;
    priceClass: string;
    labelClass: string;
    priority: number;
  }> = [];

  if (s.latestPriceCents > 0) {
    rawList.push({
      key: 'latest',
      label: '最近成交价',
      priceCents: s.latestPriceCents,
      pct: toPct(s.latestPriceCents),
      contractId: s.latestContractId ?? undefined,
      subText: s.latestSignDate || undefined,
      className: 'pin-latest',
      dotClass: 'latest-dot',
      priceClass: 'latest-price',
      labelClass: 'latest-label',
      priority: 1,
    });
  }

  if (s.totalUnits > 0) {
    rawList.push({
      key: 'avg',
      label: '平均成交价',
      priceCents: s.weightedAvgPriceCents,
      pct: toPct(s.weightedAvgPriceCents),
      className: 'pin-avg',
      dotClass: 'avg-dot',
      priceClass: 'avg-price highlight-price',
      labelClass: 'avg-label highlight-label',
      priority: 2,
    });
  }

  if (s.totalUnits > 0) {
    rawList.push({
      key: 'median',
      label: '中位价',
      priceCents: s.medianPriceCents,
      pct: toPct(s.medianPriceCents),
      className: 'pin-median',
      dotClass: 'median-dot',
      priceClass: 'median-price',
      labelClass: 'median-label',
      priority: 3,
    });
  }

  // Sort by pct ascending
  rawList.sort((a, b) => a.pct - b.pct || a.priority - b.priority);

  // Alternating assignment
  const markers: PriceBandMarker[] = [];
  let lastSide: 'top' | 'bottom' | null = null;
  let lastBottomPct = -100;
  let lastTopPct = -100;

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i]!;
    let side: 'top' | 'bottom';

    if (item.pct < 10 && lastSide !== 'top') {
      side = 'top';
    } else if (item.pct > 90 && lastSide !== 'top') {
      side = 'top';
    } else if (lastSide === null) {
      side = 'bottom';
    } else {
      side = lastSide === 'bottom' ? 'top' : 'bottom';
    }

    let tier: 1 | 2 = 1;
    if (side === 'bottom') {
      if (item.pct - lastBottomPct < 12) {
        tier = 2;
      }
      lastBottomPct = item.pct;
    } else {
      if (item.pct - lastTopPct < 12) {
        tier = 2;
      }
      lastTopPct = item.pct;
    }

    lastSide = side;
    markers.push({ ...item, side, tier });
  }

  return markers;
});

// SVG Trend Chart Dimensions & Computations
const chartWidth = 600;
const chartHeight = 240;
const chartPadding = { top: 25, right: 30, bottom: 35, left: 65 };

const chartData = computed(() => {
  if (!result.value || result.value.trend.length === 0) {
    return { months: [], xTicks: [], yTicks: [], linePath: '', dots: [], scatterDots: [] };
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

  const monthOrdinal = (period: string) => {
    const [year, month] = period.split('-').map(Number);
    return (year ?? 0) * 12 + (month ?? 1) - 1;
  };
  const firstOrdinal = monthOrdinal(trend[0]!.period);
  const lastOrdinal = monthOrdinal(trend[trend.length - 1]!.period);
  const ordinalSpan = Math.max(1, lastOrdinal - firstOrdinal);

  const months = trend.map((t) => {
    const ordinal = monthOrdinal(t.period);
    const x =
      trend.length === 1
        ? chartPadding.left + usableWidth / 2
        : chartPadding.left + ((ordinal - firstOrdinal) / ordinalSpan) * usableWidth;
    return {
      period: t.period,
      ordinal,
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
  const linePath = months
    .map((month, index) => {
      const previous = months[index - 1];
      const command = !previous || month.ordinal - previous.ordinal > 1 ? 'M' : 'L';
      return `${command} ${month.x},${getY(month.medianPriceCents)}`;
    })
    .join(' ');

  const maxXAxisLabels = 6;
  const xTicks = months.filter((_, index) => {
    if (months.length <= maxXAxisLabels) return true;
    if (index === 0 || index === months.length - 1) return true;
    const step = Math.ceil((months.length - 1) / (maxXAxisLabels - 1));
    return index % step === 0;
  });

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
        contractId: s.contractId,
        signDate: s.signDate,
        customerName: s.customerName,
        contractNo: s.contractNo,
        unitPriceCents: s.unitPriceCents,
        quantity: s.quantity,
      };
    });

  return { months, xTicks, yTicks, linePath, dots, scatterDots };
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

function syncFiltersFromRoute() {
  selectedProductId.value = undefined;
  selectedCustomerRole.value = 'end_user';
  selectedCustomerType.value = '';
  selectedProvince.value = '';
  keyword.value = '';
  if (route.query.productId) selectedProductId.value = Number(route.query.productId);
  if (
    route.query.customerRole === 'end_user' ||
    (route.query.customerRole === 'buyer' && pricingAccess.value.buyer)
  ) {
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
}

onMounted(() => {
  void loadProducts();
  if (activeTab.value === 'sales') {
    syncFiltersFromRoute();
    void loadData();
  }
});

watch(
  () => [
    route.query.tab,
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
    if (activeTab.value === 'sales') {
      syncFiltersFromRoute();
      void loadData();
    }
  },
);

const tableViewActive = ref(false);
function requestTableRows(requestedPage: number, requestedSize: number) {
  return fetchPricingAnalysis({
    productId: selectedProductId.value || undefined,
    customerRole: selectedCustomerRole.value,
    customerTypes: selectedCustomerType.value || undefined,
    province: selectedProvince.value || undefined,
    q: keyword.value.trim() || undefined,
    startDate: dateRange.value?.[0] || undefined,
    endDate: dateRange.value?.[1] || undefined,
    page: requestedPage,
    pageSize: requestedSize,
  });
}
async function loadTablePage(page: number) {
  return tablePage(await requestTableRows(page, TABLE_FETCH_SIZE));
}
</script>

<template>
  <div class="pricing-analysis-container">
    <!-- Header -->
    <header class="page-header">
      <div class="header-left">
        <h1 class="page-title">仪器价格分析</h1>
        <p class="page-desc">基于历史销售与采购事实，提供价格趋势、成本参考与结构分析，辅助科学报价与采购决策</p>
      </div>
      <div class="header-actions">
        <el-radio-group :model-value="activeTab" class="view-tabs" @update:model-value="switchTab">
          <el-radio-button v-if="pricingAccess.sales" value="sales">
            销售成交分析
          </el-radio-button>
          <el-radio-button v-if="pricingAccess.procurement" value="procurement">
            采购成本分析
          </el-radio-button>
        </el-radio-group>
      </div>
    </header>

    <template v-if="activeTab === 'sales'">
      <!-- Filter Card -->
      <section class="filter-card">
      <div class="filter-row top-row">
        <div class="filter-item">
          <label class="filter-label">仪器型号</label>
          <el-select
            v-model="selectedProductId"
            placeholder="全部型号"
            aria-label="仪器型号"
            clearable
            filterable
            :loading="productsLoading"
            class="filter-control"
            @change="onSearch"
          >
            <el-option :value="undefined" label="全部型号" />
            <el-option
              v-for="p in productsList"
              :key="p.id"
              :value="p.id"
              :label="`${p.brand} ${p.model}${p.specification ? ` · ${p.specification}` : ''} (${p.name})${p.isActive ? '' : ' · 已停用'}`"
            />
          </el-select>
        </div>

        <div class="filter-item">
          <label class="filter-label">客户类型</label>
          <el-select
            v-model="selectedCustomerType"
            placeholder="全部类型"
            aria-label="客户类型"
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
            aria-label="销售地区"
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
            aria-label="关键词搜索"
            clearable
            class="filter-control"
            @keyup.enter="onSearch"
          />
        </div>
      </div>

      <div class="filter-row bottom-row">
        <div class="filter-item role-item">
          <label class="filter-label">统计口径</label>
          <el-radio-group
            v-model="selectedCustomerRole"
            size="small"
            aria-label="统计口径"
            @change="onSearch"
          >
            <el-radio-button value="end_user">实际使用单位</el-radio-button>
            <el-radio-button v-if="pricingAccess.buyer" value="buyer">签约买方</el-radio-button>
          </el-radio-group>
        </div>

        <div class="filter-item date-item">
          <label class="filter-label">签约时间区间</label>
          <el-date-picker
            v-model="dateRange"
            type="daterange"
            aria-label="签约时间区间"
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
            :aria-pressed="activeQuickDate === '1y'"
            @click="applyQuickDate('1y')"
          >
            近1年
          </button>
          <button
            type="button"
            class="quick-pill-btn"
            :class="{ active: activeQuickDate === '3y' }"
            :aria-pressed="activeQuickDate === '3y'"
            @click="applyQuickDate('3y')"
          >
            近3年
          </button>
          <button
            type="button"
            class="quick-pill-btn"
            :class="{ active: activeQuickDate === '5y' }"
            :aria-pressed="activeQuickDate === '5y'"
            @click="applyQuickDate('5y')"
          >
            近5年
          </button>
          <button
            type="button"
            class="quick-pill-btn"
            :class="{ active: activeQuickDate === 'all' }"
            :aria-pressed="activeQuickDate === 'all'"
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

    <div v-if="productErrorMessage" class="inline-error-row">
      <el-alert
        :title="productErrorMessage"
        type="warning"
        show-icon
        :closable="false"
      />
      <el-button type="primary" link @click="loadProducts">重试加载型号</el-button>
    </div>

    <!-- Error State -->
    <div v-if="errorMessage" class="inline-error-row">
      <el-alert
        :title="errorMessage"
        type="error"
        show-icon
        :closable="false"
      />
      <el-button type="primary" link @click="loadData">重试</el-button>
    </div>

    <!-- Main Content with MotionReveal -->
    <MotionReveal :content-key="loading ? 'loading' : `loaded-${page}-${pageSize}`">
      <el-skeleton v-if="loading && !result" :rows="10" animated class="my-4" />

      <div
        v-else-if="result"
        v-loading="loading"
        class="dashboard-content"
        element-loading-text="正在更新分析结果…"
        :aria-busy="loading"
      >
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
                <div class="spectrum-track">
                  <div class="track-tick tick-min" />
                  <div class="track-tick tick-max" />
                </div>

                <!-- 端点刻度金额（仅金额数字，无最低最高小字；支持穿透关联合同） -->
                <div class="track-ends">
                  <div class="end-marker end-min">
                    <button
                      v-if="result.summary.minPriceContractId"
                      type="button"
                      class="end-price-link"
                      title="点击查看最低价对应合同"
                      @click="viewContract(result.summary.minPriceContractId)"
                    >
                      ¥{{ formatIntYuan(result.summary.minPriceCents) }}
                    </button>
                    <span v-else class="end-price">¥{{ formatIntYuan(result.summary.minPriceCents) }}</span>
                  </div>
                  <div class="end-marker end-max">
                    <button
                      v-if="result.summary.maxPriceContractId"
                      type="button"
                      class="end-price-link"
                      title="点击查看最高价对应合同"
                      @click="viewContract(result.summary.maxPriceContractId)"
                    >
                      ¥{{ formatIntYuan(result.summary.maxPriceCents) }}
                    </button>
                    <span v-else class="end-price">¥{{ formatIntYuan(result.summary.maxPriceCents) }}</span>
                  </div>
                </div>

                <!-- 动态价格标记（圆点嵌在横条上，垂直虚线引向价格） -->
                <div class="marker-container">
                  <div
                    v-for="marker in priceBandMarkers"
                    :key="marker.key"
                    class="marker-point"
                    :class="[
                      marker.className,
                      marker.side === 'top' ? 'is-top' : 'is-bottom',
                      marker.tier === 2 ? 'is-tier-2' : 'is-tier-1'
                    ]"
                    :style="{ left: `${marker.pct}%` }"
                  >
                    <!-- 嵌在横条中心上的实心圆点（若有对应合同支持点击） -->
                    <span
                      class="marker-dot-on-track"
                      :class="[marker.dotClass, { 'is-clickable': !!marker.contractId }]"
                      :title="marker.contractId ? '点击查看该笔成交合同' : undefined"
                      @click="marker.contractId ? viewContract(marker.contractId) : undefined"
                    />

                    <!-- 垂直引出的虚线 -->
                    <span class="marker-stem" :class="marker.dotClass" />

                    <!-- 对应价格信息块（上或下；若有对应合同支持点击穿透） -->
                    <div
                      class="marker-bubble"
                      :class="{ 'is-clickable': !!marker.contractId }"
                      :title="marker.contractId ? '点击查看该笔成交合同' : undefined"
                      @click="marker.contractId ? viewContract(marker.contractId) : undefined"
                    >
                      <span class="marker-price" :class="marker.priceClass">
                        ¥{{ formatIntYuan(marker.priceCents) }}
                      </span>
                      <span class="marker-label" :class="marker.labelClass">
                        {{ marker.label }}
                      </span>
                      <span v-if="marker.subText" class="marker-sub">
                        {{ marker.subText }}
                      </span>
                    </div>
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
                  role="img"
                  aria-label="成交价格趋势图；横轴为自然月份，断线表示中间月份没有成交样本"
                >
                  <title>成交价格趋势图</title>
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
                      role="button"
                      tabindex="0"
                      :aria-label="`${pt.signDate}，${pt.customerName}，成交单价 ${formatIntYuan(pt.unitPriceCents)} 元；打开合同 ${pt.contractNo}`"
                      @mouseenter="hoveredScatter = pt"
                      @mouseleave="hoveredScatter = null"
                      @focus="hoveredScatter = pt"
                      @blur="hoveredScatter = null"
                      @click="viewContract(pt.contractId)"
                      @keydown.enter="viewContract(pt.contractId)"
                      @keydown.space.prevent="viewContract(pt.contractId)"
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
                      v-for="m in chartData.xTicks"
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
                  :style="scatterTooltipStyle(hoveredScatter)"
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
                    <span class="factor-name" :title="`${item.label}，${item.count} 条样本`">
                      {{ item.label }} <small>{{ item.count }}条</small>
                    </span>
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
                    <span class="factor-name" :title="`${item.label}，${item.count} 条样本`">
                      {{ item.label }} <small>{{ item.count }}条</small>
                    </span>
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
                    <span class="factor-name" :title="`${item.label}，${item.count} 条样本`">
                      {{ item.label }} <small>{{ item.count }}条</small>
                    </span>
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

          <ListTable
            table-id="pricing-analysis"
            @update:active="tableViewActive = $event"
            :page-size="pageSize"
            :load-page="loadTablePage"
            :data="result.items"
            style="width: 100%"
            class="samples-table"
            empty-text="暂无匹配的成交明细记录"
          >
            <ListTableColumn column-type="date" prop="signDate" label="成交日期" width="120">
              <template #default="{ row }">
                <span class="cell-date">{{ row.signDate || '—' }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn :value="(row) => [row.model, row.description]" prop="model" label="仪器型号" width="130">
              <template #default="{ row }">
                <span class="cell-model">{{ row.model }}</span>
                <span v-if="row.description" class="cell-description" :title="row.description">
                  {{ row.description }}
                </span>
              </template>
            </ListTableColumn>

            <ListTableColumn prop="customerName" label="客户名称" min-width="200">
              <template #default="{ row }">
                <span class="cell-customer" :title="row.customerName">{{ row.customerName }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn :value="(row) => customerTypeLabel(row.customerType, row.customerPartyCount)" prop="customerType" label="客户类型" width="100">
              <template #default="{ row }">
                <el-tag
                  v-if="row.customerType || row.customerPartyCount > 1"
                  size="small"
                  :type="customerTypeTag(row.customerType)"
                  effect="light"
                  class="type-tag"
                >
                  {{ customerTypeLabel(row.customerType, row.customerPartyCount) }}
                </el-tag>
                <span v-else class="text-gray-400">—</span>
              </template>
            </ListTableColumn>

            <ListTableColumn prop="province" label="地区" width="90">
              <template #default="{ row }">
                <span>{{ row.province || '—' }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn :value="(row) => inYuan(row.unitPriceCents)" prop="unitPriceCents" label="成交单价 (元)" width="140" align="right">
              <template #default="{ row }">
                <span class="cell-price">¥ {{ yuan(row.unitPriceCents) }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn prop="quantity" label="数量" width="80" align="center">
              <template #default="{ row }">
                <span>{{ row.quantity }} 台</span>
              </template>
            </ListTableColumn>

            <ListTableColumn prop="relativeMedianPercent" label="相对中位价" width="120" align="center">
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
            </ListTableColumn>

            <ListTableColumn prop="ownerAccountName" label="销售负责人" width="110">
              <template #default="{ row }">
                <span>{{ row.ownerAccountName }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn prop="contractNo" label="来源合同" width="140">
              <template #default="{ row }">
                <el-link
                  type="primary"
                  underline="never"
                  class="contract-link"
                  @click="viewContract(row.contractId)"
                >
                  {{ row.contractNo }}
                </el-link>
              </template>
            </ListTableColumn>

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
          <RelatedQueryColumn entity-type="contract" id-field="contractId" />
          </ListTable>

          <!-- Table Pagination -->
          <div class="table-pagination-bar">
            <el-pagination
              v-if="!tableViewActive"
              :current-page="result.page"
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
    </template>

    <template v-else-if="activeTab === 'procurement'">
      <ProcurementCostAnalysisTab />
    </template>
  </div>
</template>

<style scoped>
.pricing-analysis-container {
  box-sizing: border-box;
  width: 100%;
  padding: 0;
  background-color: var(--rd-paper);
  min-width: 0;
}

/* Page Header */
.page-header {
  flex-wrap: wrap;
  gap: 12px;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
}

.page-title {
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
  margin: 0 0 4px;
}

.page-desc {
  font-size: 13px;
  color: var(--rd-muted);
  margin: 0;
}

.header-actions {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  gap: 12px;
}

.view-tabs :deep(.el-radio-button__inner) {
  font-weight: 500;
  padding: 8px 16px;
}

/* Filter Card */
.filter-card {
  background-color: var(--rd-paper-raised);
  border-radius: 8px;
  border: 1px solid var(--rd-line);
  padding: 16px;
  margin-bottom: 16px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

.inline-error-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
}

.inline-error-row .el-alert {
  flex: 1;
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
  color: var(--rd-ink-soft);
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
  background-color: var(--rd-surface-subtle);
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
  color: var(--rd-muted);
  cursor: pointer;
  transition: all 0.15s ease;
}

.quick-pill-btn:hover {
  color: var(--rd-ink);
}

.quick-pill-btn.active {
  background-color: var(--rd-accent);
  color: var(--rd-paper-raised);
  font-weight: 500;
}

.filter-btns {
  margin-left: auto;
  display: flex;
  gap: 8px;
}

.primary-query-btn {
  background-color: var(--rd-accent);
  border-color: var(--rd-accent);
}

.reset-btn {
  border-color: var(--rd-line-strong);
}

/* Card Base */
.analysis-card {
  background-color: var(--rd-paper-raised);
  border-radius: 8px;
  border: 1px solid var(--rd-line);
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
  background-color: var(--rd-accent);
  border-radius: 2px;
  margin-right: 8px;
}

.section-title h2 {
  font-size: 16px;
  font-weight: 600;
  color: var(--rd-ink);
  margin: 0;
}

.title-sub {
  font-size: 12px;
  color: var(--rd-muted);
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
  padding: 16px 14px;
}

.spectrum-container {
  position: relative;
  width: 100%;
  height: 154px;
  display: flex;
  align-items: center;
}

.spectrum-track {
  width: 100%;
  height: 10px;
  border-radius: 5px;
  background: linear-gradient(90deg, #93c5fd 0%, #3b82f6 50%, #1d4ed8 100%);
  position: relative;
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.08);
}

.track-tick {
  position: absolute;
  top: -3px;
  width: 2px;
  height: 16px;
  background-color: var(--rd-muted);
  border-radius: 1px;
}

.tick-min {
  left: 0;
}

.tick-max {
  right: 0;
}

.track-ends {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  pointer-events: none;
}

.end-marker {
  position: absolute;
  top: 14px;
  white-space: nowrap;
}

.end-min {
  left: 0;
  transform: translateX(0);
}

.end-max {
  right: 0;
  transform: translateX(0);
  text-align: right;
}

.end-price {
  font-size: 13px;
  font-weight: 700;
  color: #334155;
  letter-spacing: -0.2px;
}

.end-price-link {
  background: none;
  border: none;
  padding: 0;
  margin: 0;
  font-family: inherit;
  font-size: 13px;
  font-weight: 700;
  color: #1d4ed8;
  letter-spacing: -0.2px;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
  pointer-events: auto;
  transition: all 0.15s ease;
}

.end-price-link:hover,
.end-price-link:focus {
  color: #1e40af;
  outline: none;
  text-shadow: 0 0 1px rgba(29, 78, 216, 0.4);
}

.marker-container {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  pointer-events: none;
}

.marker-point {
  position: absolute;
  top: 0;
  bottom: 0;
  transform: translateX(-50%);
  pointer-events: auto;
}

/* 嵌在横条上的实心圆点 */
.marker-dot-on-track {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid var(--rd-paper-raised);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
  z-index: 4;
}

.median-dot {
  background-color: #0284c7;
}

.avg-dot {
  background-color: #1d4ed8;
}

.latest-dot {
  background-color: #ea580c;
}

/* 垂直虚线 */
.marker-stem {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  width: 0;
  border-left: 1.5px dashed #94a3b8;
  z-index: 2;
  transition: height 0.2s ease;
}

.marker-stem.latest-dot {
  border-left-color: #ea580c;
}

.marker-stem.avg-dot {
  border-left-color: #1d4ed8;
}

.marker-stem.median-dot {
  border-left-color: #0284c7;
}

/* 上方指示：从横条上缘往上拉 */
.marker-point.is-top .marker-stem {
  bottom: calc(50% + 5px);
  height: 24px;
}

.marker-point.is-top.is-tier-2 .marker-stem {
  height: 44px;
}

/* 下方指示：从横条下缘往下拉 */
.marker-point.is-bottom .marker-stem {
  top: calc(50% + 5px);
  height: 24px;
}

.marker-point.is-bottom.is-tier-2 .marker-stem {
  height: 44px;
}

/* 价格气泡/文本块 */
.marker-bubble {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  white-space: nowrap;
  transition: all 0.2s ease;
  z-index: 3;
}

.marker-dot-on-track.is-clickable {
  cursor: pointer;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.marker-dot-on-track.is-clickable:hover {
  transform: translate(-50%, -50%) scale(1.3);
  box-shadow: 0 0 0 3px rgba(234, 88, 12, 0.35), 0 2px 6px rgba(0, 0, 0, 0.35);
}

.marker-bubble.is-clickable {
  cursor: pointer;
  border-radius: 6px;
  padding: 3px 8px;
}

.marker-bubble.is-clickable:hover {
  background-color: rgba(234, 88, 12, 0.08);
  transform: translateX(-50%) scale(1.04);
}

.marker-bubble.is-clickable:hover .marker-price {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.marker-point.is-top .marker-bubble {
  bottom: calc(50% + 31px);
}

.marker-point.is-top.is-tier-2 .marker-bubble {
  bottom: calc(50% + 51px);
}

.marker-point.is-bottom .marker-bubble {
  top: calc(50% + 31px);
}

.marker-point.is-bottom.is-tier-2 .marker-bubble {
  top: calc(50% + 51px);
}

.marker-price {
  font-size: 13px;
  font-weight: 700;
  color: var(--rd-ink);
  line-height: 1.2;
}

.highlight-price,
.avg-price {
  font-size: 14px;
  color: #1d4ed8;
  font-weight: 800;
}

.latest-price {
  color: #c2410c;
}

.median-price {
  color: #0369a1;
}

.marker-label {
  font-size: 11px;
  color: var(--rd-muted);
  margin-top: 1px;
  line-height: 1.2;
}

.highlight-label,
.avg-label {
  color: #1d4ed8;
  font-weight: 600;
}

.latest-label {
  color: #ea580c;
  font-weight: 600;
}

.median-label {
  color: #0284c7;
}

.marker-sub {
  font-size: 10px;
  color: #94a3b8;
  margin-top: 1px;
  line-height: 1.1;
}

/* KPI Box on Right */
.sales-kpi-card {
  width: 220px;
  background: var(--rd-surface-subtle);
  border: 1px solid var(--rd-line);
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
  color: var(--rd-muted);
}

.kpi-number {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.kpi-val {
  font-size: 26px;
  font-weight: 800;
  color: var(--rd-ink);
}

.kpi-unit {
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink-soft);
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

.two-column-grid > * {
  min-width: 0;
}

/* Trend Chart */
.chart-legend {
  display: flex;
  gap: 16px;
  font-size: 12px;
  color: var(--rd-ink-soft);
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
  color: var(--rd-muted);
  margin-bottom: 4px;
}

.x-axis-title {
  font-size: 11px;
  color: var(--rd-muted);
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
  fill: var(--rd-muted);
  font-family: inherit;
}

.scatter-dot {
  cursor: pointer;
  transform-box: fill-box;
  transform-origin: center;
  transition: transform 0.12s ease, stroke-width 0.12s ease;
}

.scatter-dot:hover,
.scatter-dot:focus {
  transform: scale(1.6);
  stroke-width: 2.2;
  outline: none;
}

.scatter-tooltip {
  position: absolute;
  background: var(--rd-ink);
  color: var(--rd-paper-raised);
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 11px;
  pointer-events: none;
  transform: translate(-50%, calc(-100% - 8px));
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
  background: var(--rd-surface-subtle);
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
  color: var(--rd-ink-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.factor-name small {
  color: #94a3b8;
  font-size: 10px;
}

.bar-track {
  flex: 1;
  height: 8px;
  background: var(--rd-line);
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
  color: var(--rd-ink);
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
  color: var(--rd-muted);
  background: var(--rd-surface-subtle);
  padding: 3px 8px;
  border-radius: 4px;
}

.cell-date {
  font-family: monospace;
  color: var(--rd-ink-soft);
}

.cell-model {
  display: block;
  font-weight: 600;
  color: var(--rd-ink);
}

.cell-description {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  color: var(--rd-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-customer {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-price {
  font-weight: 700;
  color: var(--rd-ink);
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
  color: var(--rd-muted);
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
@media (max-width: 640px) {
  .filter-item { flex-wrap: wrap; min-width: 0; max-width: 100%; }
  .filter-control, .search-input-item .filter-control, .date-picker-control { max-width: 100%; }
  .quick-dates-group { flex-wrap: wrap; }
  .card-header-bar { flex-wrap: wrap; gap: 12px; }
  .analysis-card { padding: 16px; }
  .filter-btns { margin-left: 0; flex-wrap: wrap; }
  .table-pagination-bar { justify-content: flex-start; overflow-x: auto; }
}
</style>
