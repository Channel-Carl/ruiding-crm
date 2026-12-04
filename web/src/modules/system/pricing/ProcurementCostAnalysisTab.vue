<script setup lang="ts">
import ListTable from '../../../components/ListTable.vue';
import ListTableColumn from '../../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage, inYuan } from '../../../lib/table-view';
import RelatedQueryColumn from '../../../components/RelatedQueryColumn.vue';
import { useAuthStore } from '../../../stores/auth';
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
  ProcurementCostAnalysisResult,
  ProductPublic,
} from '@ruiding/shared';
import { listProducts } from '../../../api/catalog';
import { listSuppliers } from '../../../api/supplier';
import { fetchProcurementCostAnalysis } from '../../../api/procurement-pricing-analysis';
import { formatApiError, parseContentLoadFailure } from '../../../lib/api-error';
import { useListRouteQuery } from '../../../composables/useListRouteQuery';
import MotionReveal from '../../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

// Filters state
const productsList = ref<ProductPublic[]>([]);
const suppliersList = ref<Array<{ id: number; name: string }>>([]);
const selectedProductId = ref<number | undefined>(
  route.query.productId ? Number(route.query.productId) : undefined,
);
const selectedSupplierId = ref<number | undefined>(
  route.query.supplierId ? Number(route.query.supplierId) : undefined,
);
const selectedCostMode = ref<'landed' | 'bare'>('landed');
const keyword = ref<string>((route.query.q as string) || '');
const dateRange = ref<[string, string] | null>(
  route.query.startDate && route.query.endDate
    ? [route.query.startDate as string, route.query.endDate as string]
    : null,
);
const activeQuickDate = ref<'1y' | '3y' | '5y' | 'all' | 'custom'>('1y');

// Data state
const loading = ref(false);
const productsLoading = ref(false);
const suppliersLoading = ref(false);
const errorMessage = ref('');
const result = ref<ProcurementCostAnalysisResult | null>(null);

const hoveredScatter = ref<{
  x: number;
  y: number;
  orderDate: string;
  supplierName: string;
  orderNo: string;
  orderId: number;
  bareUnitPriceCents: number;
  landedUnitPriceCents: number;
  unitOtherCostCents: number;
  quantity: number;
} | null>(null);

const { setQuery } = useListRouteQuery();

const page = computed(() => Number(route.query.page ?? '1') || 1);
const pageSize = computed(() => Number(route.query.pageSize ?? '10') || 10);

function formatIntYuan(cents: number): string {
  return Math.round(cents / 100).toLocaleString('zh-CN');
}

const avgOtherCostPerUnitCents = computed(() => {
  if (!result.value || result.value.summary.totalUnits <= 0) return 0;
  return Math.max(
    0,
    result.value.summary.weightedAvgLandedPriceCents - result.value.summary.weightedAvgBarePriceCents,
  );
});

const avgOtherCostRatio = computed(() => {
  if (!result.value || result.value.summary.weightedAvgLandedPriceCents <= 0) return '0.0';
  const ratio = (avgOtherCostPerUnitCents.value / result.value.summary.weightedAvgLandedPriceCents) * 100;
  return ratio.toFixed(1);
});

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
    ElMessage.error(formatApiError(err, '加载仪器型号失败'));
  } finally {
    productsLoading.value = false;
  }
}

async function loadSuppliers() {
  suppliersLoading.value = true;
  try {
    const res = await listSuppliers({ page: 1, pageSize: 100 });
    suppliersList.value = res.items.map((s) => ({ id: s.id, name: s.name }));
  } catch (err) {
    ElMessage.error(formatApiError(err, '加载供应商列表失败'));
  } finally {
    suppliersLoading.value = false;
  }
}

let latestRequestId = 0;

async function loadData() {
  const requestId = ++latestRequestId;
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
    const failure = parseContentLoadFailure(error, '加载采购成本分析失败');
    errorMessage.value = failure.errorMessage;
    ElMessage.error(formatApiError(error, '加载采购成本分析失败'));
  } finally {
    if (requestId === latestRequestId) {
      loading.value = false;
    }
  }
}

function onSearch() {
  const navigated = setQuery({
    tab: 'procurement',
    productId: selectedProductId.value ? String(selectedProductId.value) : undefined,
    supplierId: selectedSupplierId.value ? String(selectedSupplierId.value) : undefined,
    q: keyword.value.trim() || undefined,
    startDate: dateRange.value?.[0] || undefined,
    endDate: dateRange.value?.[1] || undefined,
    page: '1',
  });
  if (!navigated) void loadData();
}

function onReset() {
  selectedProductId.value = undefined;
  selectedSupplierId.value = undefined;
  keyword.value = '';
  activeQuickDate.value = 'all';
  dateRange.value = null;
  const navigated = setQuery({
    tab: 'procurement',
    productId: undefined,
    supplierId: undefined,
    q: undefined,
    startDate: undefined,
    endDate: undefined,
    page: '1',
  });
  if (!navigated) void loadData();
}

function handlePageChange(newPage: number) {
  if (!setQuery({ page: String(newPage) })) void loadData();
}

function handleSizeChange(newSize: number) {
  if (!setQuery({ pageSize: String(newSize), page: '1' })) void loadData();
}

function viewPurchaseOrder(orderId: number) {
  void router.push(`/purchase-orders/${orderId}`);
}

function scatterTooltipStyle(point: { x: number; y: number }) {
  return {
    left: `${(point.x / chartWidth) * 100}%`,
    top: `${(point.y / chartHeight) * 100}%`,
  };
}

// Price Band Markers & Alternating Layout Computations (Matching Sales Analysis)
interface PriceBandMarker {
  key: 'latest' | 'avg' | 'median';
  label: string;
  priceCents: number;
  pct: number;
  orderId?: number;
  subText?: string;
  side: 'top' | 'bottom';
  tier: 1 | 2;
  className: string;
  dotClass: string;
  priceClass: string;
  labelClass: string;
}

const activeMinPrice = computed(() => {
  if (!result.value) return 0;
  return selectedCostMode.value === 'landed'
    ? result.value.summary.minLandedPriceCents
    : result.value.summary.minBarePriceCents;
});

const activeMaxPrice = computed(() => {
  if (!result.value) return 0;
  return selectedCostMode.value === 'landed'
    ? result.value.summary.maxLandedPriceCents
    : result.value.summary.maxBarePriceCents;
});

const activeMinOrderId = computed(() => {
  if (!result.value) return undefined;
  return selectedCostMode.value === 'landed'
    ? result.value.summary.minLandedPriceOrderId ?? undefined
    : result.value.summary.minBarePriceOrderId ?? undefined;
});

const activeMaxOrderId = computed(() => {
  if (!result.value) return undefined;
  return selectedCostMode.value === 'landed'
    ? result.value.summary.maxLandedPriceOrderId ?? undefined
    : result.value.summary.maxBarePriceOrderId ?? undefined;
});

const priceBandMarkers = computed<PriceBandMarker[]>(() => {
  if (!result.value || result.value.summary.totalUnits === 0) {
    return [];
  }
  const s = result.value.summary;
  const isLanded = selectedCostMode.value === 'landed';

  const min = isLanded ? s.minLandedPriceCents : s.minBarePriceCents;
  const max = Math.max(isLanded ? s.maxLandedPriceCents : s.maxBarePriceCents, min + 1);
  const range = max - min;
  const toPct = (val: number) => {
    if (min === max) return 50;
    return Math.max(0, Math.min(100, ((val - min) / range) * 100));
  };

  const latestPrice = isLanded ? s.latestLandedPriceCents : s.latestBarePriceCents;
  const avgPrice = isLanded ? s.weightedAvgLandedPriceCents : s.weightedAvgBarePriceCents;
  const medianPrice = isLanded ? s.medianLandedPriceCents : s.medianBarePriceCents;

  if (min === max && s.totalUnits === 1) {
    return [
      {
        key: 'latest',
        label: isLanded ? '到岸单价' : '采购裸价',
        priceCents: latestPrice || avgPrice,
        pct: 50,
        orderId: s.latestOrderId ?? undefined,
        subText: s.latestOrderDate || undefined,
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
    orderId?: number;
    subText?: string;
    className: string;
    dotClass: string;
    priceClass: string;
    labelClass: string;
    priority: number;
  }> = [];

  if (latestPrice > 0) {
    rawList.push({
      key: 'latest',
      label: isLanded ? '最新到岸价' : '最新裸价',
      priceCents: latestPrice,
      pct: toPct(latestPrice),
      orderId: s.latestOrderId ?? undefined,
      subText: s.latestOrderDate || undefined,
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
      label: isLanded ? '平均到岸价' : '平均采购裸价',
      priceCents: avgPrice,
      pct: toPct(avgPrice),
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
      label: '中位数',
      priceCents: medianPrice,
      pct: toPct(medianPrice),
      className: 'pin-median',
      dotClass: 'median-dot',
      priceClass: 'median-price',
      labelClass: 'median-label',
      priority: 3,
    });
  }

  rawList.sort((a, b) => a.pct - b.pct || a.priority - b.priority);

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

// SVG Trend Chart Dimensions & Computations (600x240, identical to sales)
const chartWidth = 600;
const chartHeight = 240;
const chartPadding = { top: 25, right: 30, bottom: 35, left: 65 };

const chartData = computed(() => {
  if (!result.value || result.value.trend.length === 0) {
    return {
      months: [],
      xTicks: [],
      yTicks: [],
      landedLinePath: '',
      bareLinePath: '',
      landedDots: [],
      scatterDots: [],
    };
  }
  const trend = result.value.trend;
  const scatters = result.value.scatterPoints;
  const summary = result.value.summary;

  const maxY = Math.max(summary.maxLandedPriceCents, summary.maxBarePriceCents, 100000);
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
      avgLandedPriceCents: t.avgLandedPriceCents,
      avgBarePriceCents: t.avgBarePriceCents,
      units: t.totalUnits,
      orders: t.orderCount,
    };
  });

  const monthXMap = new Map<string, number>();
  months.forEach((m) => monthXMap.set(m.period, m.x));

  const getY = (cents: number) =>
    chartPadding.top + usableHeight - (Math.min(cents, niceMax) / niceMax) * usableHeight;

  // Solid Landed Line Path
  const landedLinePath = months
    .map((month, index) => {
      const previous = months[index - 1];
      const command = !previous || month.ordinal - previous.ordinal > 1 ? 'M' : 'L';
      return `${command} ${month.x},${getY(month.avgLandedPriceCents)}`;
    })
    .join(' ');

  // Dashed Bare Line Path
  const bareLinePath = months
    .map((month, index) => {
      const previous = months[index - 1];
      const command = !previous || month.ordinal - previous.ordinal > 1 ? 'M' : 'L';
      return `${command} ${month.x},${getY(month.avgBarePriceCents)}`;
    })
    .join(' ');

  const maxXAxisLabels = 6;
  const xTicks = months.filter((_, index) => {
    if (months.length <= maxXAxisLabels) return true;
    if (index === 0 || index === months.length - 1) return true;
    const step = Math.ceil((months.length - 1) / (maxXAxisLabels - 1));
    return index % step === 0;
  });

  const landedDots = months.map((m) => ({
    x: m.x,
    y: getY(m.avgLandedPriceCents),
    period: m.period,
    avgLanded: m.avgLandedPriceCents,
  }));

  const scatterDots = scatters
    .filter((s) => monthXMap.has(s.period))
    .map((s) => {
      const baseX = monthXMap.get(s.period)!;
      const jitter = ((s.orderId % 7) - 3) * 3;
      return {
        x: baseX + jitter,
        y: getY(s.landedUnitPriceCents),
        orderId: s.orderId,
        orderDate: s.orderDate,
        supplierName: s.supplierName,
        orderNo: s.orderNo,
        bareUnitPriceCents: s.bareUnitPriceCents,
        landedUnitPriceCents: s.landedUnitPriceCents,
        unitOtherCostCents: s.unitOtherCostCents,
        quantity: s.quantity,
      };
    });

  return {
    months,
    xTicks,
    yTicks,
    landedLinePath,
    bareLinePath,
    landedDots,
    scatterDots,
  };
});

// Max value helpers for horizontal bar charts in Factors Overview
const maxSupplierPrice = computed(() => {
  const items = result.value?.factors.bySupplier ?? [];
  return Math.max(1, ...items.map((i) => (selectedCostMode.value === 'landed' ? i.avgLandedPriceCents : i.avgBarePriceCents)));
});

const maxTierPrice = computed(() => {
  const items = result.value?.factors.byQuantityTier ?? [];
  return Math.max(1, ...items.map((i) => (selectedCostMode.value === 'landed' ? i.avgLandedPriceCents : i.avgBarePriceCents)));
});

onMounted(() => {
  void loadProducts();
  void loadSuppliers();
  if (activeQuickDate.value === '1y' && !dateRange.value) {
    dateRange.value = computeQuickDateRange('1y');
  }
  void loadData();
});

watch(
  () => route.query,
  (query) => {
    if (query.tab === 'procurement') {
      selectedProductId.value = query.productId ? Number(query.productId) : undefined;
      selectedSupplierId.value = query.supplierId ? Number(query.supplierId) : undefined;
      keyword.value = (query.q as string) || '';
      if (query.startDate && query.endDate) {
        dateRange.value = [query.startDate as string, query.endDate as string];
      }
      void loadData();
    }
  },
);

const tableViewActive = ref(false);
function requestTableRows(requestedPage: number, requestedSize: number) {
  return fetchProcurementCostAnalysis({
    productId: selectedProductId.value || undefined,
    supplierId: selectedSupplierId.value || undefined,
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
  <div class="procurement-cost-analysis-tab">
    <!-- Filter Card (Mirrors PricingAnalysisPage Filter Card) -->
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
          <label class="filter-label">供应商</label>
          <el-select
            v-model="selectedSupplierId"
            placeholder="全部供应商"
            aria-label="供应商"
            clearable
            filterable
            :loading="suppliersLoading"
            class="filter-control"
            @change="onSearch"
          >
            <el-option :value="undefined" label="全部供应商" />
            <el-option
              v-for="s in suppliersList"
              :key="s.id"
              :value="s.id"
              :label="s.name"
            />
          </el-select>
        </div>

        <div class="filter-item search-input-item">
          <label class="filter-label">关键词搜索</label>
          <el-input
            v-model="keyword"
            placeholder="采购单号 / 供应商 / 型号 / 品牌"
            aria-label="关键词搜索"
            clearable
            class="filter-control"
            @keyup.enter="onSearch"
          />
        </div>
      </div>

      <div class="filter-row bottom-row">
        <div class="filter-item role-item">
          <label class="filter-label">成本口径</label>
          <el-radio-group
            v-model="selectedCostMode"
            size="small"
            aria-label="成本口径"
          >
            <el-radio-button value="landed">含杂费到岸价</el-radio-button>
            <el-radio-button value="bare">无杂费裸价</el-radio-button>
          </el-radio-group>
        </div>

        <div class="filter-item date-item">
          <label class="filter-label">下单时间区间</label>
          <el-date-picker
            v-model="dateRange"
            type="daterange"
            aria-label="下单时间区间"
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
    <MotionReveal :content-key="loading ? 'loading' : `proc-loaded-${page}-${pageSize}`">
      <el-skeleton v-if="loading && !result" :rows="10" animated class="my-4" />

      <div
        v-else-if="result"
        v-loading="loading"
        class="dashboard-content"
        element-loading-text="正在更新采购分析…"
      >
        <!-- 1. 采购成本带卡片 (Mirrors Price Band Card exactly) -->
        <section class="analysis-card price-band-card">
          <div class="card-header-bar">
            <div class="section-title">
              <span class="title-indicator" />
              <h2>采购成本带</h2>
              <span class="title-sub">
                当前口径：{{ selectedCostMode === 'landed' ? '含杂费到岸综合成本' : '无杂费采购设备裸价' }}（单位：元）
              </span>
            </div>
            <div class="cost-mode-switch">
              <el-radio-group v-model="selectedCostMode" size="small">
                <el-radio-button value="landed">含杂费到岸价</el-radio-button>
                <el-radio-button value="bare">无杂费裸价</el-radio-button>
              </el-radio-group>
            </div>
          </div>

          <div class="price-band-body">
            <!-- Left: Gradient Spectrum Track -->
            <div class="spectrum-wrapper">
              <div class="spectrum-container">
                <div class="spectrum-track" :class="{ 'is-landed-track': selectedCostMode === 'landed' }">
                  <div class="track-tick tick-min" />
                  <div class="track-tick tick-max" />
                </div>

                <!-- 端点刻度金额（支持穿透跳转采购单） -->
                <div class="track-ends">
                  <div class="end-marker end-min">
                    <button
                      v-if="activeMinOrderId"
                      type="button"
                      class="end-price-link"
                      title="点击查看最低价对应采购单"
                      @click="viewPurchaseOrder(activeMinOrderId)"
                    >
                      ¥{{ formatIntYuan(activeMinPrice) }}
                    </button>
                    <span v-else class="end-price">¥{{ formatIntYuan(activeMinPrice) }}</span>
                  </div>
                  <div class="end-marker end-max">
                    <button
                      v-if="activeMaxOrderId"
                      type="button"
                      class="end-price-link"
                      title="点击查看最高价对应采购单"
                      @click="viewPurchaseOrder(activeMaxOrderId)"
                    >
                      ¥{{ formatIntYuan(activeMaxPrice) }}
                    </button>
                    <span v-else class="end-price">¥{{ formatIntYuan(activeMaxPrice) }}</span>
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
                    <!-- 嵌在横条中心上的实心圆点 -->
                    <span
                      class="marker-dot-on-track"
                      :class="[marker.dotClass, { 'is-clickable': !!marker.orderId }]"
                      :title="marker.orderId ? '点击查看该笔采购单' : undefined"
                      @click="marker.orderId ? viewPurchaseOrder(marker.orderId) : undefined"
                    />

                    <!-- 垂直引出的虚线 -->
                    <span class="marker-stem" :class="marker.dotClass" />

                    <!-- 对应价格信息块 -->
                    <div
                      class="marker-bubble"
                      :class="{ 'is-clickable': !!marker.orderId }"
                      :title="marker.orderId ? '点击查看该笔采购单' : undefined"
                      @click="marker.orderId ? viewPurchaseOrder(marker.orderId) : undefined"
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

            <!-- Right: 2x2 Procurement KPI Grid -->
            <div class="procurement-kpi-grid">
              <!-- 1. 平均无杂费采购价 -->
              <div class="proc-kpi-card">
                <span class="proc-kpi-label">平均无杂费采购价</span>
                <div class="proc-kpi-val-row">
                  <span class="proc-kpi-currency">¥</span>
                  <span class="proc-kpi-val">{{ formatIntYuan(result.summary.weightedAvgBarePriceCents) }}</span>
                </div>
                <span class="proc-kpi-sub">加权裸价均值</span>
              </div>

              <!-- 2. 平均含杂费采购价 -->
              <div class="proc-kpi-card is-landed">
                <span class="proc-kpi-label">平均含杂费采购价</span>
                <div class="proc-kpi-val-row">
                  <span class="proc-kpi-currency">¥</span>
                  <span class="proc-kpi-val">{{ formatIntYuan(result.summary.weightedAvgLandedPriceCents) }}</span>
                </div>
                <span class="proc-kpi-sub">到岸加权均值</span>
              </div>

              <!-- 3. 平均杂费价 -->
              <div class="proc-kpi-card is-amber">
                <span class="proc-kpi-label">平均杂费价</span>
                <div class="proc-kpi-val-row">
                  <span class="proc-kpi-currency">¥</span>
                  <span class="proc-kpi-val">{{ formatIntYuan(avgOtherCostPerUnitCents) }}</span>
                </div>
                <span class="proc-kpi-sub">单台均摊 (占比 {{ avgOtherCostRatio }}%)</span>
              </div>

              <!-- 4. 总采购台数 -->
              <div class="proc-kpi-card">
                <span class="proc-kpi-label">总采购台数</span>
                <div class="proc-kpi-val-row">
                  <span class="proc-kpi-val">{{ result.summary.totalUnits }}</span>
                  <span class="proc-kpi-unit">台</span>
                </div>
                <span class="proc-kpi-sub">累计 {{ result.summary.orderCount }} 笔采购单</span>
              </div>
            </div>
          </div>
        </section>

        <!-- 2. 中部左右两栏：采购走势图 & 影响因素概览 (two-column-grid, 1.35fr 1fr) -->
        <div class="two-column-grid">
          <!-- Left: 采购走势图 (双线走势对比) -->
          <section class="analysis-card trend-section">
            <div class="card-header-bar">
              <div class="section-title">
                <span class="title-indicator" />
                <h2>采购走势图</h2>
              </div>
              <div class="chart-legend">
                <span class="legend-item"><i class="landed-line-legend-icon" />含杂费到岸均价</span>
                <span class="legend-item"><i class="bare-line-legend-icon" />无杂费采购均价</span>
                <span class="legend-item"><i class="scatter-legend-icon" />采购单样本</span>
              </div>
            </div>

            <div class="chart-container">
              <div class="y-axis-title">采购价格（元）</div>

              <div v-if="chartData.months.length === 0" class="empty-chart">
                <el-empty description="暂无符合时间条件的采购成本走势" :image-size="80" />
              </div>

              <div v-else class="svg-chart-wrapper">
                <svg
                  :viewBox="`0 0 ${chartWidth} ${chartHeight}`"
                  class="trend-svg"
                  preserveAspectRatio="xMidYMid meet"
                  role="img"
                  aria-label="采购成本双线走势图"
                >
                  <title>采购成本走势图</title>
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

                  <!-- Dashed Bare Trend Line (无杂费采购裸价) -->
                  <path
                    :d="chartData.bareLinePath"
                    fill="none"
                    stroke="#94a3b8"
                    stroke-width="2.2"
                    stroke-dasharray="4 3"
                    stroke-linejoin="round"
                    class="trend-line-path-bare"
                  />

                  <!-- Solid Landed Trend Line (含杂费到岸综合价) -->
                  <path
                    :d="chartData.landedLinePath"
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
                      stroke="#1d4ed8"
                      stroke-width="1.5"
                      class="scatter-dot"
                      role="button"
                      tabindex="0"
                      @mouseenter="hoveredScatter = pt"
                      @mouseleave="hoveredScatter = null"
                      @focus="hoveredScatter = pt"
                      @blur="hoveredScatter = null"
                      @click="viewPurchaseOrder(pt.orderId)"
                      @keydown.enter="viewPurchaseOrder(pt.orderId)"
                      @keydown.space.prevent="viewPurchaseOrder(pt.orderId)"
                    />
                  </g>

                  <!-- Monthly Line Nodes -->
                  <g class="trend-nodes">
                    <circle
                      v-for="(dot, idx) in chartData.landedDots"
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

                <!-- Floating Hover Tooltip (Matching sales scatter-tooltip) -->
                <div
                  v-if="hoveredScatter"
                  class="scatter-tooltip"
                  :style="scatterTooltipStyle(hoveredScatter)"
                >
                  <strong>{{ hoveredScatter.supplierName }}</strong>
                  <div class="tooltip-detail">
                    <span>到岸: ¥{{ formatIntYuan(hoveredScatter.landedUnitPriceCents) }}</span>
                    <span>裸价: ¥{{ formatIntYuan(hoveredScatter.bareUnitPriceCents) }}</span>
                    <span>数量: {{ hoveredScatter.quantity }}台</span>
                  </div>
                  <div class="tooltip-sub">
                    <span>{{ hoveredScatter.orderDate }} · {{ hoveredScatter.orderNo }}</span>
                    <span v-if="hoveredScatter.unitOtherCostCents > 0">
                      （单台分摊杂费 +¥{{ formatIntYuan(hoveredScatter.unitOtherCostCents) }}）
                    </span>
                  </div>
                </div>

                <div class="x-axis-title">月份</div>
              </div>
            </div>
          </section>

          <!-- Right: 影响因素概览 (Mirrors sales factors-section) -->
          <section class="analysis-card factors-section">
            <div class="card-header-bar">
              <div class="section-title">
                <span class="title-indicator" />
                <h2>影响因素概览</h2>
                <span class="title-sub">
                  不同维度下的采购成本对比（{{ selectedCostMode === 'landed' ? '到岸均价' : '采购裸价' }}，单位：元）
                </span>
              </div>
            </div>

            <div class="factors-body">
              <!-- 按供应商 -->
              <div class="factor-subgroup">
                <h3 class="factor-group-title">按供应商</h3>
                <div class="factor-bar-list">
                  <div
                    v-for="item in result.factors.bySupplier"
                    :key="item.key"
                    class="factor-bar-row"
                  >
                    <span class="factor-name" :title="`${item.label}，${item.count} 条样本`">
                      {{ item.label }} <small>{{ item.count }}条</small>
                    </span>
                    <div class="bar-track">
                      <div
                        class="bar-fill"
                        :style="{
                          width: `${((selectedCostMode === 'landed' ? item.avgLandedPriceCents : item.avgBarePriceCents) / maxSupplierPrice) * 100}%`
                        }"
                      />
                    </div>
                    <span class="factor-price">
                      ¥{{ formatIntYuan(selectedCostMode === 'landed' ? item.avgLandedPriceCents : item.avgBarePriceCents) }}
                    </span>
                  </div>
                  <div v-if="result.factors.bySupplier.length === 0" class="empty-factor">
                    暂无供应商数据
                  </div>
                </div>
              </div>

              <!-- 按采购数量区间 -->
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
                        :style="{
                          width: `${((selectedCostMode === 'landed' ? item.avgLandedPriceCents : item.avgBarePriceCents) / maxTierPrice) * 100}%`
                        }"
                      />
                    </div>
                    <span class="factor-price">
                      ¥{{ formatIntYuan(selectedCostMode === 'landed' ? item.avgLandedPriceCents : item.avgBarePriceCents) }}
                    </span>
                  </div>
                  <div v-if="result.factors.byQuantityTier.length === 0" class="empty-factor">
                    暂无数量区间数据
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- 3. 历史采购样本明细卡片 (两列对比，风格与 sales samples-table-card 完全一致) -->
        <section class="analysis-card samples-table-card">
          <div class="card-header-bar table-header-bar">
            <div class="section-title">
              <span class="title-indicator" />
              <h2>历史采购样本明细</h2>
              <span class="count-badge">共 {{ result.total }} 条有效采购明细</span>
            </div>
          </div>

          <ListTable
            table-id="procurement-cost-analysis-tab"
            @update:active="tableViewActive = $event"
            :page-size="pageSize"
            :load-page="loadTablePage"
            :data="result.items"
            stripe
            class="samples-table"
            empty-text="暂无采购数据"
          >
            <ListTableColumn prop="orderNo" label="采购单号" width="135">
              <template #default="{ row }">
                <button
                  type="button"
                  class="contract-link-btn"
                  title="点击查看采购单详情"
                  @click="viewPurchaseOrder(row.orderId)"
                >
                  {{ row.orderNo }}
                </button>
              </template>
            </ListTableColumn>

            <ListTableColumn column-type="date" prop="orderDate" label="下单日期" width="115">
              <template #default="{ row }">
                {{ row.orderDate || '-' }}
              </template>
            </ListTableColumn>

            <ListTableColumn field="product" :value="(row) => [row.brand, row.model, row.productName]" label="仪器型号" min-width="160">
              <template #default="{ row }">
                <div class="product-cell">
                  <span class="brand-model font-medium">{{ row.brand }} {{ row.model }}</span>
                  <span class="product-name text-muted">{{ row.productName }}</span>
                </div>
              </template>
            </ListTableColumn>

            <ListTableColumn prop="supplierName" label="供应商" min-width="150" />

            <ListTableColumn prop="quantity" label="数量" width="80" align="right" />

            <!-- 无杂费单价（裸价） -->
            <ListTableColumn field="bareUnitPriceCents" :value="(row) => inYuan(row.bareUnitPriceCents)" label="无杂费裸价" width="145" align="right">
              <template #default="{ row }">
                <div class="price-stack">
                  <span class="primary-bare font-mono font-medium">¥{{ formatIntYuan(row.bareUnitPriceCents) }}</span>
                  <span v-if="row.currency !== 'CNY'" class="fx-sub text-muted font-mono">
                    {{ row.currency }} {{ (row.originalUnitPriceCents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2 }) }}
                  </span>
                </div>
              </template>
            </ListTableColumn>

            <!-- 含杂费单价（到岸成本） -->
            <ListTableColumn field="landedUnitPriceCents" :value="(row) => inYuan(row.landedUnitPriceCents)" label="含杂费到岸价" width="145" align="right">
              <template #default="{ row }">
                <span class="primary-landed font-mono font-bold text-blue">
                  ¥{{ formatIntYuan(row.landedUnitPriceCents) }}
                </span>
              </template>
            </ListTableColumn>

            <!-- 单台分摊杂费 / 占比 -->
            <ListTableColumn field="otherCost" :value="(row) => inYuan(row.unitOtherCostCents)" label="单台杂费 / 占比" width="150" align="right">
              <template #default="{ row }">
                <el-tag
                  v-if="row.unitOtherCostCents > 0"
                  size="small"
                  type="warning"
                  class="cost-diff-tag"
                >
                  +¥{{ formatIntYuan(row.unitOtherCostCents) }} (+{{ row.otherCostRatio }}%)
                </el-tag>
                <span v-else class="text-muted font-mono">¥0 (0%)</span>
              </template>
            </ListTableColumn>

            <!-- 到岸总额 -->
            <ListTableColumn field="landedAmountCents" :value="(row) => inYuan(row.landedAmountCents)" label="到岸总额" width="130" align="right">
              <template #default="{ row }">
                <span class="font-mono text-dark font-medium">¥{{ formatIntYuan(row.landedAmountCents) }}</span>
              </template>
            </ListTableColumn>

            <!-- 状态 -->
            <ListTableColumn prop="status" label="状态" width="90" align="center">
              <template #default="{ row }">
                <el-tag v-if="row.status === 'closed'" size="small" type="success">已完成</el-tag>
                <el-tag v-else-if="row.status === 'ordered'" size="small" type="primary">已下单</el-tag>
                <el-tag v-else size="small" type="info">{{ row.status }}</el-tag>
              </template>
            </ListTableColumn>

            <!-- 操作 -->
            <el-table-column label="操作" width="70" align="center">
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="viewPurchaseOrder(row.orderId)"
                >
                  详情
                </el-button>
              </template>
            </el-table-column>
            <RelatedQueryColumn v-if="auth.canView('procurement')" entity-type="purchase_order" id-field="orderId" />
          </ListTable>

          <!-- Table Pagination (Matching sales table-pagination-bar) -->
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
  </div>
</template>

<style scoped>
.procurement-cost-analysis-tab {
  display: flex;
  flex-direction: column;
}

/* Filter Card (100% matched with PricingAnalysisPage) */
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
  align-items: center;
  flex-wrap: wrap;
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
  font-weight: 500;
  white-space: nowrap;
}

.filter-control {
  width: 200px;
}

.search-input-item {
  flex: 1;
  min-width: 240px;
}

.search-input-item .filter-control {
  width: 100%;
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

/* 1. Price Band Card (Identical to Sales) */
.price-band-body {
  display: flex;
  gap: 24px;
  align-items: center;
  justify-content: space-between;
}

.spectrum-wrapper {
  flex: 1;
  max-width: 680px;
  min-width: 0;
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

.marker-point.is-top .marker-stem {
  bottom: calc(50% + 5px);
  height: 24px;
}

.marker-point.is-top.is-tier-2 .marker-stem {
  height: 44px;
}

.marker-point.is-bottom .marker-stem {
  top: calc(50% + 5px);
  height: 24px;
}

.marker-point.is-bottom.is-tier-2 .marker-stem {
  height: 44px;
}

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

/* 2x2 KPI Grid on Right */
.procurement-kpi-grid {
  width: 410px;
  flex-shrink: 0;
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}

.proc-kpi-card {
  background: var(--rd-surface-subtle);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 72px;
  box-sizing: border-box;
  transition: all 0.15s ease;
}

.proc-kpi-card:hover {
  background: var(--rd-paper-raised);
  border-color: var(--rd-line-strong);
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.04);
}

.proc-kpi-card.is-landed {
  background: #eff6ff;
  border-color: #bfdbfe;
}

.proc-kpi-card.is-landed:hover {
  background: var(--rd-paper-raised);
  border-color: #93c5fd;
}

.proc-kpi-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--rd-muted);
  line-height: 1.2;
}

.proc-kpi-card.is-landed .proc-kpi-label {
  color: #1d4ed8;
  font-weight: 600;
}

.proc-kpi-val-row {
  display: flex;
  align-items: baseline;
  gap: 2px;
  margin: 4px 0 2px;
}

.proc-kpi-currency {
  font-size: 13px;
  font-weight: 700;
  color: var(--rd-ink-soft);
}

.proc-kpi-val {
  font-size: 19px;
  font-weight: 800;
  color: var(--rd-ink);
  letter-spacing: -0.3px;
}

.proc-kpi-card.is-landed .proc-kpi-val,
.proc-kpi-card.is-landed .proc-kpi-currency {
  color: #1d4ed8;
}

.proc-kpi-card.is-amber .proc-kpi-val,
.proc-kpi-card.is-amber .proc-kpi-currency {
  color: #b45309;
}

.proc-kpi-unit {
  font-size: 12px;
  font-weight: 600;
  color: var(--rd-muted);
  margin-left: 2px;
}

.proc-kpi-sub {
  font-size: 11px;
  color: #94a3b8;
  line-height: 1.2;
}

/* 2. Two-Column Grid (1.35fr 1fr, identical to sales) */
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

.landed-line-legend-icon {
  display: inline-block;
  width: 14px;
  height: 2.5px;
  background: #1d4ed8;
  border-radius: 1px;
}

.bare-line-legend-icon {
  display: inline-block;
  width: 14px;
  height: 2px;
  background: repeating-linear-gradient(90deg, #94a3b8, #94a3b8 3px, transparent 3px, transparent 6px);
}

.scatter-legend-icon {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #93c5fd;
  border: 1px solid #1d4ed8;
}

.chart-container {
  position: relative;
  width: 100%;
}

.y-axis-title {
  position: absolute;
  top: 8px;
  left: 10px;
  font-size: 11px;
  color: var(--rd-muted);
}

.x-axis-title {
  text-align: right;
  font-size: 11px;
  color: var(--rd-muted);
  margin-top: -6px;
  padding-right: 12px;
}

.svg-chart-wrapper {
  position: relative;
  width: 100%;
  overflow: visible;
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

/* Factors Overview (Mirrors sales factors-body) */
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
  width: 90px;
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
  width: 75px;
  text-align: right;
  font-weight: 600;
  color: var(--rd-ink);
}

.empty-factor {
  font-size: 11px;
  color: #94a3b8;
  padding: 4px 0;
}

/* 3. Samples Table Card (Mirrors sales samples-table-card) */
.samples-table-card {
  padding: 16px 20px;
}

.table-header-bar {
  margin-bottom: 12px;
}

.count-badge {
  font-size: 12px;
  color: var(--rd-muted);
  background: var(--rd-surface-subtle);
  padding: 3px 8px;
  border-radius: 4px;
  margin-left: 10px;
}

.contract-link-btn {
  background: none;
  border: none;
  padding: 0;
  font-size: 13px;
  color: #1d4ed8;
  font-weight: 600;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.contract-link-btn:hover {
  color: #1e40af;
}

.product-cell {
  display: flex;
  flex-direction: column;
}

.brand-model {
  color: var(--rd-ink);
}

.product-name {
  font-size: 11px;
}

.price-stack {
  display: flex;
  flex-direction: column;
}

.fx-sub {
  font-size: 10px;
}

.cost-diff-tag {
  font-weight: 500;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.text-dark {
  color: var(--rd-ink);
}

.text-blue {
  color: #1d4ed8;
}

.text-muted {
  color: #94a3b8;
}

.font-medium {
  font-weight: 500;
}

.font-bold {
  font-weight: 700;
}

.font-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.table-pagination-bar {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

@media (max-width: 900px) {
  .two-column-grid {
    grid-template-columns: 1fr;
  }
  .price-band-body {
    flex-direction: column;
    align-items: stretch;
  }
  .spectrum-wrapper {
    max-width: 100%;
  }
  .procurement-kpi-grid {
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
