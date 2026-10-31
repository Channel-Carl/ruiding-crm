<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  CONTRIBUTION_CATEGORY_LABELS,
  type ContributionThresholds,
  type ContributionRow,
  type ContributionTrendPoint,
  type ProfitContribution,
} from '@ruiding/shared';
import { yuan } from '@/utils/format';
import { QuestionFilled, Close } from '@element-plus/icons-vue';

const props = defineProps<{
  groups: ContributionRow[];
  thresholds: ContributionThresholds;
  summary: ProfitContribution['summary'];
  includeAfterSales: boolean;
  selectedKey?: string | null;
}>();

const emit = defineEmits<{
  (e: 'update:selectedKey', key: string | null): void;
  (e: 'select', row: ContributionRow): void;
  (e: 'viewDetail', row: ContributionRow | null): void;
}>();

// --- 调色板与配色系统 ---
const PALETTE = [
  '#1769e0', // 瑞顶蓝
  '#fa8c16', // 活力橙
  '#10ad6a', // 翠绿
  '#722ed1', // 典雅紫
  '#13c2c2', // 湖蓝
  '#eb2f96', // 玫红
  '#faad14', // 金黄
  '#2f54eb', // 靛青
  '#52c41a', // 嫩绿
  '#f5222d', // 警示红
];

function getGroupColor(index: number, row: ContributionRow): string {
  if (row.contributionCents !== null && row.contributionCents < 0) {
    return '#f5222d';
  }
  return PALETTE[index % PALETTE.length]!;
}

// 散点矩阵数据过滤
const matrixPoints = computed(() =>
  props.groups
    .filter((row) => row.marginRatePct !== null)
    .map((row, index) => ({
      ...row,
      color: getGroupColor(index, row),
      rateVal: row.marginRatePct!,
    })),
);

// 活跃/选中的品牌或单品
const activeKey = ref<string | null>(props.selectedKey ?? null);
watch(
  () => props.selectedKey,
  (val) => {
    activeKey.value = val ?? null;
  },
);

function toggleSelect(row: ContributionRow) {
  if (activeKey.value === row.key) {
    activeKey.value = null;
    emit('update:selectedKey', null);
  } else {
    activeKey.value = row.key;
    emit('update:selectedKey', row.key);
    emit('select', row);
  }
}

function clearSelection() {
  activeKey.value = null;
  emit('update:selectedKey', null);
}

// Y 轴自适应截断（将 >50% 的服务类/离群值贴顶展示，使 0%~50% 常规硬件毛利纵向空间翻倍）
const yCutoffEnabled = ref(true);
const CUTOFF_MAX_RATE = 50;

// 矩阵 X/Y 轴范围
const matrixBounds = computed(() => {
  const maxSales = Math.max(
    10000,
    props.thresholds.highSalesCents,
    ...matrixPoints.value.map((r) => r.salesCents),
  );
  const rates = matrixPoints.value.map((r) => r.rateVal);
  const minRate = Math.min(0, ...rates);
  const rawMaxRate = Math.max(10, props.thresholds.highMarginRatePct, ...rates);
  const hasOverflow = rates.some((r) => r > CUTOFF_MAX_RATE);

  const effectiveMinRate = Math.min(0, Math.floor(minRate / 10) * 10);
  let effectiveMaxRate = 100;

  if (
    yCutoffEnabled.value &&
    hasOverflow &&
    props.thresholds.highMarginRatePct <= CUTOFF_MAX_RATE
  ) {
    effectiveMaxRate = CUTOFF_MAX_RATE;
  } else {
    effectiveMaxRate = Math.max(50, Math.ceil(rawMaxRate / 25) * 25);
  }

  return {
    maxX: maxSales * 1.15,
    minY: effectiveMinRate,
    maxY: effectiveMaxRate,
    hasOverflow: yCutoffEnabled.value && hasOverflow && effectiveMaxRate === CUTOFF_MAX_RATE,
  };
});

// 矩阵 Y 轴刻度项
const matrixYTicks = computed(() => {
  const { minY, maxY, hasOverflow } = matrixBounds.value;
  const step = maxY <= 50 ? 10 : 25;
  const ticks: { val: number; label: string; isTop: boolean }[] = [];
  for (let r = minY; r <= maxY; r += step) {
    const isTop = r === maxY;
    const label = isTop && hasOverflow ? `${r}%↑` : `${r}%`;
    ticks.push({ val: r, label, isTop });
  }
  return ticks;
});

// 矩阵气泡半径
const maxInventory = computed(() =>
  Math.max(1, ...matrixPoints.value.map((r) => r.knownInventoryValueCents ?? 0)),
);
function bubbleRadius(row: ContributionRow): number {
  const inv = row.knownInventoryValueCents ?? 0;
  if (inv <= 0) return 7;
  return 7 + Math.sqrt(inv / maxInventory.value) * 16;
}

// 格式化金额辅助
function formatAmount(cents: number): string {
  const y = cents / 100;
  if (Math.abs(y) >= 10000) {
    return `${(y / 10000).toFixed(1)}万`;
  }
  return y.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
}

// 坐标模式：默认开方平滑拉伸（展开分布），亦可切回绝对金额（真实比例）
type ScaleMode = 'sqrt' | 'linear';
const scaleMode = ref<ScaleMode>('sqrt');

// 矩阵坐标映射 (Canvas 640 x 290，左边界 64，右边界 604，可用宽度 540)
const mX = (val: number) => {
  const max = matrixBounds.value.maxX || 1;
  const v = Math.max(0, val);
  if (scaleMode.value === 'sqrt') {
    const ratio = Math.sqrt(v) / Math.sqrt(max);
    return 64 + ratio * 540;
  }
  return 64 + (v / max) * 540;
};
const mTop = 44;
const mBottom = 248;

const mY = (val: number) => {
  const { minY, maxY } = matrixBounds.value;
  if (val >= maxY) {
    return mTop;
  }
  if (val <= minY) {
    return mBottom;
  }
  const range = maxY - minY || 50;
  return mBottom - ((val - minY) / range) * (mBottom - mTop);
};

// 矩阵 X 轴刻度项（包含坐标 x 与显示文本）
const matrixXTicks = computed(() => {
  const max = matrixBounds.value.maxX;
  if (scaleMode.value === 'sqrt') {
    // 视觉等分 0, 25%, 50%, 75%, 100%
    return [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
      const val = max * ratio ** 2;
      return {
        x: 64 + ratio * 540,
        val,
        label: formatAmount(val),
      };
    });
  }
  return [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const val = max * ratio;
    return {
      x: 64 + ratio * 540,
      val,
      label: formatAmount(val),
    };
  });
});

// 月度趋势月份标签（跨年时标注年份）
function formatTrendMonth(monthStr: string): string {
  const points = currentMonthlyTrend.value;
  if (!points.length) return monthStr;
  const years = new Set(points.map((p) => p.month.slice(0, 4)));
  const m = Number(monthStr.slice(5));
  if (years.size > 1) {
    return `${monthStr.slice(2, 4)}年${m}月`;
  }
  return `${m}月`;
}

// 矩阵悬停 Tooltip
const hoveredPoint = ref<(typeof matrixPoints.value)[number] | null>(null);

// --- 右侧：趋势图状态与数据 ---
type TrendMetric = 'sales' | 'margin' | 'rate';
const trendMetric = ref<TrendMetric>('sales');

// 当前展示趋势的目标（全部大盘 or 单一选中项）
const currentTargetRow = computed(() => {
  if (!activeKey.value) return null;
  return props.groups.find((g) => g.key === activeKey.value) ?? null;
});

const currentMonthlyTrend = computed<ContributionTrendPoint[]>(() => {
  if (currentTargetRow.value) {
    return currentTargetRow.value.monthly;
  }
  return props.summary.monthly;
});

// 趋势图 Y 轴自适应范围
const trendScale = computed(() => {
  const points = currentMonthlyTrend.value;
  if (!points.length) return { min: 0, max: 100, step: 25 };

  if (trendMetric.value === 'rate') {
    return { min: 0, max: 100, step: 25 };
  }

  const amounts: number[] = [];
  for (const p of points) {
    amounts.push(p.salesCents);
    if (p.marginCents !== null) amounts.push(p.marginCents);
  }
  const max = Math.max(10000, ...amounts);
  const rawStep = max / 4;
  const power = 10 ** Math.floor(Math.log10(rawStep));
  const step = [1, 2, 2.5, 5, 10].find((v) => v * power >= rawStep)! * power;
  return {
    min: 0,
    max: Math.ceil(max / step) * step,
    step,
  };
});

const trendTicks = computed(() => {
  const ticks: number[] = [];
  for (let val = trendScale.value.min; val <= trendScale.value.max; val += trendScale.value.step) {
    ticks.push(val);
  }
  return ticks;
});

// 趋势图坐标映射 (Canvas 660 x 280)
const tLeft = 58;
const tRight = 636;
const tTop = 32;
const tBottom = 236;

const tX = (index: number) => {
  const len = currentMonthlyTrend.value.length;
  if (len <= 1) return (tLeft + tRight) / 2;
  return tLeft + ((tRight - tLeft) / (len - 1)) * index;
};

const tY = (value: number) => {
  const { min, max } = trendScale.value;
  const range = max - min || 1;
  return tBottom - ((value - min) / range) * (tBottom - tTop);
};

// 平滑贝塞尔曲线路径生成算法 (Catmull-Rom to Cubic Bezier)
function buildSmoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return '';
  const first = pts[0];
  if (!first) return '';
  if (pts.length === 1) return `M ${first.x} ${first.y}`;
  const second = pts[1];
  if (pts.length === 2 && second) {
    return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)} L ${second.x.toFixed(1)} ${second.y.toFixed(1)}`;
  }
  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)] ?? first;
    const p1 = pts[i] ?? first;
    const p2 = pts[i + 1] ?? first;
    const p3 = pts[Math.min(pts.length - 1, i + 2)] ?? p2;

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

// 成交额曲线点与面积
const salesCoords = computed(() =>
  currentMonthlyTrend.value.map((p, i) => ({
    x: tX(i),
    y: tY(p.salesCents),
    val: p.salesCents,
  })),
);
const salesLinePath = computed(() => buildSmoothPath(salesCoords.value));
const salesAreaPath = computed(() => {
  if (salesCoords.value.length < 2) return '';
  const first = salesCoords.value[0]!;
  const last = salesCoords.value[salesCoords.value.length - 1]!;
  return `${salesLinePath.value} L ${last.x} ${tBottom} L ${first.x} ${tBottom} Z`;
});

// 毛利额曲线点与面积
const marginCoords = computed(() =>
  currentMonthlyTrend.value.map((p, i) => ({
    x: tX(i),
    y: tY(p.marginCents ?? 0),
    val: p.marginCents,
  })),
);
const marginLinePath = computed(() => {
  const valid = marginCoords.value.filter((p) => p.val !== null);
  return buildSmoothPath(valid);
});
const marginAreaPath = computed(() => {
  const valid = marginCoords.value.filter((p) => p.val !== null);
  if (valid.length < 2) return '';
  const first = valid[0]!;
  const last = valid[valid.length - 1]!;
  return `${marginLinePath.value} L ${last.x} ${tBottom} L ${first.x} ${tBottom} Z`;
});

// 毛利率曲线点
const rateCoords = computed(() =>
  currentMonthlyTrend.value.map((p, i) => ({
    x: tX(i),
    y: tY(p.marginRatePct ?? 0),
    val: p.marginRatePct,
  })),
);
const rateLinePath = computed(() => {
  const valid = rateCoords.value.filter((p) => p.val !== null);
  return buildSmoothPath(valid);
});

// 趋势图悬停点状态
const hoveredMonthIndex = ref<number | null>(null);
const hoveredMonthData = computed(() =>
  hoveredMonthIndex.value !== null ? currentMonthlyTrend.value[hoveredMonthIndex.value] : null,
);
</script>

<template>
  <div class="contribution-charts-grid">
    <!-- 左侧：销售与毛利矩阵 -->
    <section class="chart-card matrix-card">
      <header class="chart-card-header">
        <div class="header-title">
          <span class="icon-indicator matrix-indicator">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M3 3v18h18" />
              <circle cx="9" cy="14" r="3" />
              <circle cx="16" cy="7" r="4" />
            </svg>
          </span>
          <h2>销售与毛利矩阵</h2>
          <el-tooltip
            content="横轴为成交额，纵轴为毛利率；气泡大小代表当前已知库存估值。点击气泡可锁定联动右侧走势与下方明细。"
            placement="top"
          >
            <el-icon class="help-icon"><QuestionFilled /></el-icon>
          </el-tooltip>
        </div>
        <div class="header-actions">
          <el-radio-group
            v-model="scaleMode"
            size="small"
            class="scale-mode-toggle"
            aria-label="坐标拉伸方式"
          >
            <el-radio-button value="sqrt">展开分布</el-radio-button>
            <el-radio-button value="linear">真实比例</el-radio-button>
          </el-radio-group>
          <el-button
            v-if="matrixPoints.some((p) => p.rateVal > CUTOFF_MAX_RATE)"
            size="small"
            class="cutoff-toggle-btn"
            :type="yCutoffEnabled ? 'primary' : 'default'"
            plain
            @click="yCutoffEnabled = !yCutoffEnabled"
          >
            {{ yCutoffEnabled ? '聚焦≤50%' : '全景100%' }}
          </el-button>
          <el-button
            link
            type="primary"
            class="detail-action-btn"
            @click="emit('viewDetail', currentTargetRow)"
          >
            查看详情 ›
          </el-button>
        </div>
      </header>

      <div class="chart-canvas-wrapper matrix-canvas">
        <svg viewBox="0 0 640 290" class="svg-stage" @mouseleave="hoveredPoint = null">
          <!-- 背景网格横线与刻度 -->
          <g class="grid-horizontal">
            <line
              v-for="tick in matrixYTicks"
              :key="`y-${tick.val}`"
              x1="64"
              x2="604"
              :y1="mY(tick.val)"
              :y2="mY(tick.val)"
              class="grid-line"
              :class="{ 'grid-line-cutoff': tick.isTop && matrixBounds.hasOverflow }"
              :stroke-dasharray="tick.isTop && matrixBounds.hasOverflow ? '4 2' : undefined"
            />
            <text
              v-for="tick in matrixYTicks"
              :key="`yt-${tick.val}`"
              x="54"
              :y="mY(tick.val) + 4"
              text-anchor="end"
              class="axis-tick-text"
              :class="{ 'axis-tick-cutoff': tick.isTop && matrixBounds.hasOverflow }"
            >
              {{ tick.label }}
            </text>
          </g>

          <!-- 背景竖向网格细线 -->
          <g class="grid-vertical">
            <line
              v-for="tick in matrixXTicks"
              :key="`vx-${tick.x}`"
              :x1="tick.x"
              :x2="tick.x"
              y1="36"
              y2="250"
              class="grid-line"
              stroke-dasharray="3 3"
              stroke-opacity="0.4"
            />
          </g>

          <!-- 坐标轴标签 -->
          <text x="64" y="24" class="axis-name">毛利率</text>
          <text x="604" y="278" text-anchor="end" class="axis-name">
            成交金额 (元){{ scaleMode === 'sqrt' ? ' · 展开分布' : '' }}
          </text>

          <!-- X 轴刻度文字 -->
          <text
            v-for="tick in matrixXTicks"
            :key="`x-${tick.x}`"
            :x="tick.x"
            y="270"
            text-anchor="middle"
            class="axis-tick-text"
          >
            {{ tick.label }}
          </text>

          <g
            class="classification-boundaries"
            stroke="var(--el-text-color-secondary)"
            stroke-dasharray="6 4"
            pointer-events="none"
          >
            <line
              :x1="mX(thresholds.highSalesCents)"
              :x2="mX(thresholds.highSalesCents)"
              y1="36"
              y2="250"
            />
            <line
              x1="64"
              x2="604"
              :y1="mY(thresholds.highMarginRatePct)"
              :y2="mY(thresholds.highMarginRatePct)"
            />
          </g>
          <!-- 4 象限轻量背景标注 -->
          <g class="quadrant-labels" pointer-events="none">
            <text x="592" y="50" text-anchor="end" class="quadrant-watermark">高销 · 高利</text>
            <text x="592" y="238" text-anchor="end" class="quadrant-watermark">高销 · 低利</text>
            <text x="76" y="50" text-anchor="start" class="quadrant-watermark">低销 · 高利</text>
            <text x="76" y="238" text-anchor="start" class="quadrant-watermark">低销 · 低利</text>
          </g>
          <!-- 气泡图元素 -->
          <g class="bubbles-layer">
            <g v-for="point in matrixPoints" :key="point.key" class="bubble-group">
              <circle
                :cx="mX(point.salesCents)"
                :cy="mY(point.rateVal)"
                :r="bubbleRadius(point)"
                :fill="point.color"
                class="matrix-bubble"
                :class="{
                  'is-active': activeKey === point.key,
                  'is-dimmed': activeKey !== null && activeKey !== point.key,
                  'is-overflow': matrixBounds.hasOverflow && point.rateVal > matrixBounds.maxY,
                }"
                @mouseenter="hoveredPoint = point"
                @click="toggleSelect(point)"
              />
              <!-- 超限（如 100% 服务类）顶部小角标 -->
              <g
                v-if="matrixBounds.hasOverflow && point.rateVal > matrixBounds.maxY"
                class="overflow-badge"
                :transform="`translate(${mX(point.salesCents)}, ${mY(point.rateVal) - bubbleRadius(point) - 4})`"
                @mouseenter="hoveredPoint = point"
                @click="toggleSelect(point)"
              >
                <rect
                  x="-15"
                  y="-12"
                  width="30"
                  height="13"
                  rx="6.5"
                  fill="#172033"
                  opacity="0.88"
                />
                <text
                  x="0"
                  y="-3"
                  text-anchor="middle"
                  fill="#ffffff"
                  font-size="8.5"
                  font-weight="600"
                >
                  ↑{{ point.rateVal.toFixed(0) }}%
                </text>
              </g>
            </g>
          </g>
        </svg>

        <!-- 气泡悬浮提示 Tooltip -->
        <div v-if="hoveredPoint" class="matrix-tooltip">
          <div class="tooltip-header">
            <span class="color-dot" :style="{ background: hoveredPoint.color }" />
            <strong>{{ hoveredPoint.label }}</strong>
          </div>
          <div class="tooltip-grid">
            <span>经营分类：{{ CONTRIBUTION_CATEGORY_LABELS[hoveredPoint.category] }}</span>
            <span>成交金额：{{ yuan(hoveredPoint.salesCents) }} 元</span>
            <span
              >销售毛利：{{
                hoveredPoint.marginCents !== null
                  ? `${yuan(hoveredPoint.marginCents)} 元`
                  : '待核对'
              }}</span
            >
            <span>
              毛利率：{{
                hoveredPoint.marginRatePct !== null
                  ? `${hoveredPoint.marginRatePct.toFixed(1)}%`
                  : '待核对'
              }}
              <strong
                v-if="matrixBounds.hasOverflow && hoveredPoint.rateVal > matrixBounds.maxY"
                class="cutoff-hint"
                >(服务类)</strong
              >
            </span>
            <span v-if="hoveredPoint.availableInventoryQuantity !== null"
              >最长在库 {{ hoveredPoint.longestAvailableDays ?? 0 }} 天，可用库存
              {{ hoveredPoint.availableInventoryQuantity }} 件（成本估值
              {{
                hoveredPoint.availableInventoryValueCents === null
                  ? '待核对'
                  : `${yuan(hoveredPoint.availableInventoryValueCents)} 元`
              }}）</span
            >
            <span v-for="clue in hoveredPoint.clues" :key="clue">{{ clue }}</span>
            <span
              >库存估值：{{
                hoveredPoint.inventoryValueCents !== null
                  ? `${yuan(hoveredPoint.inventoryValueCents)} 元`
                  : '待核对'
              }}</span
            >
          </div>
          <small class="tooltip-hint">点击可锁定联动右侧趋势</small>
        </div>
      </div>

      <!-- 底部品牌图例胶囊列表 -->
      <footer class="matrix-legend-bar">
        <div
          v-for="point in matrixPoints.slice(0, 7)"
          :key="point.key"
          class="legend-pill"
          :class="{ 'is-active': activeKey === point.key }"
          @click="toggleSelect(point)"
        >
          <span class="pill-dot" :style="{ background: point.color }" />
          <span class="pill-label">{{ point.label }}</span>
        </div>
      </footer>
    </section>

    <!-- 右侧：月度贡献趋势 -->
    <section class="chart-card trend-card">
      <header class="chart-card-header">
        <div class="header-title">
          <span class="icon-indicator trend-indicator">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M3 18l6-6 4 4 8-8" />
            </svg>
          </span>
          <h2>
            月度贡献趋势
            <span v-if="currentTargetRow" class="active-badge">
              {{ currentTargetRow.label }}
              <el-icon class="clear-icon" @click.stop="clearSelection"><Close /></el-icon>
            </span>
          </h2>
        </div>
        <div class="trend-tabs">
          <button
            type="button"
            class="tab-btn"
            :class="{ active: trendMetric === 'sales' }"
            @click="trendMetric = 'sales'"
          >
            成交金额
          </button>
          <button
            type="button"
            class="tab-btn"
            :class="{ active: trendMetric === 'margin' }"
            @click="trendMetric = 'margin'"
          >
            毛利金额
          </button>
          <button
            type="button"
            class="tab-btn"
            :class="{ active: trendMetric === 'rate' }"
            @click="trendMetric = 'rate'"
          >
            毛利率
          </button>
        </div>
      </header>

      <div class="chart-canvas-wrapper trend-canvas">
        <svg viewBox="0 0 660 280" class="svg-stage" @mouseleave="hoveredMonthIndex = null">
          <defs>
            <linearGradient id="trend-sales-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#1769e0" stop-opacity="0.28" />
              <stop offset="100%" stop-color="#1769e0" stop-opacity="0.02" />
            </linearGradient>
            <linearGradient id="trend-margin-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#10ad6a" stop-opacity="0.25" />
              <stop offset="100%" stop-color="#10ad6a" stop-opacity="0.02" />
            </linearGradient>
            <linearGradient id="trend-rate-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#fa8c16" stop-opacity="0.25" />
              <stop offset="100%" stop-color="#fa8c16" stop-opacity="0.02" />
            </linearGradient>
          </defs>

          <!-- 水平网格线 -->
          <g class="grid-horizontal">
            <line
              v-for="tick in trendTicks"
              :key="tick"
              :x1="tLeft"
              :x2="tRight"
              :y1="tY(tick)"
              :y2="tY(tick)"
              class="grid-line"
            />
            <text
              v-for="tick in trendTicks"
              :key="`tt-${tick}`"
              :x="tLeft - 10"
              :y="tY(tick) + 4"
              text-anchor="end"
              class="axis-tick-text"
            >
              {{ trendMetric === 'rate' ? `${tick}%` : formatAmount(tick) }}
            </text>
          </g>

          <!-- 图例标识 -->
          <g v-if="trendMetric !== 'rate'" class="trend-inline-legend">
            <circle cx="80" cy="18" r="4" fill="#1769e0" />
            <text x="88" y="22" class="axis-tick-text">成交金额 (元)</text>
            <circle cx="180" cy="18" r="4" fill="#10ad6a" />
            <text x="188" y="22" class="axis-tick-text">毛利金额 (元)</text>
          </g>
          <g v-else class="trend-inline-legend">
            <circle cx="80" cy="18" r="4" fill="#fa8c16" />
            <text x="88" y="22" class="axis-tick-text">毛利率 (%)</text>
          </g>

          <!-- 模式为成交金额或毛利金额时：绘制双曲线与渐变区域 -->
          <template v-if="trendMetric === 'sales' || trendMetric === 'margin'">
            <!-- 成交额渐变面积与折线 -->
            <path v-if="salesAreaPath" :d="salesAreaPath" fill="url(#trend-sales-grad)" />
            <path
              v-if="salesLinePath"
              :d="salesLinePath"
              fill="none"
              stroke="#1769e0"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />

            <!-- 毛利额渐变面积与折线 -->
            <path v-if="marginAreaPath" :d="marginAreaPath" fill="url(#trend-margin-grad)" />
            <path
              v-if="marginLinePath"
              :d="marginLinePath"
              fill="none"
              stroke="#10ad6a"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />

            <!-- 节点圆点 -->
            <g v-for="(p, i) in salesCoords" :key="`pt-s-${i}`">
              <circle
                :cx="p.x"
                :cy="p.y"
                r="4.5"
                fill="#fff"
                stroke="#1769e0"
                stroke-width="2.5"
                class="node-circle"
              />
            </g>
            <g v-for="(p, i) in marginCoords" :key="`pt-m-${i}`">
              <circle
                v-if="p.val !== null"
                :cx="p.x"
                :cy="p.y"
                r="3.5"
                fill="#fff"
                stroke="#10ad6a"
                stroke-width="2"
                class="node-circle"
              />
            </g>
          </template>

          <!-- 模式为毛利率时：绘制毛利率曲线 -->
          <template v-else>
            <path
              v-if="rateLinePath"
              :d="rateLinePath"
              fill="none"
              stroke="#fa8c16"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <g v-for="(p, i) in rateCoords" :key="`pt-r-${i}`">
              <circle
                v-if="p.val !== null"
                :cx="p.x"
                :cy="p.y"
                r="4.5"
                fill="#fff"
                stroke="#fa8c16"
                stroke-width="2.5"
                class="node-circle"
              />
            </g>
          </template>

          <!-- X 轴月份刻度 -->
          <g class="x-axis-labels">
            <text
              v-for="(point, i) in currentMonthlyTrend"
              :key="point.month"
              :x="tX(i)"
              y="256"
              text-anchor="middle"
              class="axis-tick-text"
              :class="{ 'is-active-month': hoveredMonthIndex === i }"
            >
              {{ formatTrendMonth(point.month) }}
            </text>
          </g>

          <!-- 悬停感应热区 (Invisible Hover Columns) -->
          <rect
            v-for="(point, i) in currentMonthlyTrend"
            :key="`hit-${point.month}`"
            :x="tX(i) - (tRight - tLeft) / currentMonthlyTrend.length / 2"
            :y="tTop"
            :width="(tRight - tLeft) / currentMonthlyTrend.length"
            :height="tBottom - tTop"
            fill="transparent"
            class="month-hit-box"
            @mouseenter="hoveredMonthIndex = i"
            @focus="hoveredMonthIndex = i"
          />

          <!-- 悬停瞄准参考线 -->
          <line
            v-if="hoveredMonthIndex !== null"
            :x1="tX(hoveredMonthIndex)"
            :x2="tX(hoveredMonthIndex)"
            :y1="tTop"
            :y2="tBottom"
            stroke="#1769e0"
            stroke-dasharray="3 3"
            stroke-width="1.5"
          />
        </svg>

        <!-- 趋势图悬停浮层 -->
        <div
          v-if="hoveredMonthData && hoveredMonthIndex !== null"
          class="trend-tooltip"
          :style="{
            left: `${(tX(hoveredMonthIndex) / 660) * 100}%`,
          }"
        >
          <strong>{{ hoveredMonthData.month }}</strong>
          <div class="tooltip-row">
            <span class="label">成交额：</span>
            <span class="value">{{ yuan(hoveredMonthData.salesCents) }} 元</span>
          </div>
          <div class="tooltip-row">
            <span class="label">毛利额：</span>
            <span class="value">{{
              hoveredMonthData.marginCents !== null
                ? `${yuan(hoveredMonthData.marginCents)} 元`
                : '待核对'
            }}</span>
          </div>
          <div class="tooltip-row">
            <span class="label">毛利率：</span>
            <span class="value">{{
              hoveredMonthData.marginRatePct !== null
                ? `${hoveredMonthData.marginRatePct.toFixed(1)}%`
                : '待核对'
            }}</span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.contribution-charts-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}

.chart-card {
  background: #ffffff;
  border: 1px solid #e5e9f2;
  border-radius: 12px;
  box-shadow: 0 2px 8px rgba(23, 32, 51, 0.03);
  padding: 18px 20px 14px;
  display: flex;
  flex-direction: column;
  position: relative;
}

.chart-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.header-title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.icon-indicator {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
}

.icon-indicator svg {
  width: 15px;
  height: 15px;
}

.matrix-indicator {
  background: #e6f1ff;
  color: #1769e0;
}

.trend-indicator {
  background: #e6f9f0;
  color: #10ad6a;
}

h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: #172033;
  display: flex;
  align-items: center;
  gap: 8px;
}

.active-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
  background: #edf5ff;
  color: #1769e0;
  padding: 2px 8px;
  border-radius: 12px;
  border: 1px solid #cce2ff;
}

.clear-icon {
  cursor: pointer;
  font-size: 11px;
}

.clear-icon:hover {
  color: #c93638;
}

.help-icon {
  font-size: 14px;
  color: #8c9ba5;
  cursor: help;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.scale-mode-toggle :deep(.el-radio-button__inner) {
  padding: 3px 8px;
  font-size: 12px;
  height: 24px;
  line-height: 18px;
}

.detail-action-btn {
  font-size: 13px;
  padding: 0;
}

.trend-tabs {
  display: inline-flex;
  background: #f0f3f8;
  padding: 2px;
  border-radius: 6px;
}

.tab-btn {
  background: transparent;
  border: none;
  font-size: 12px;
  font-weight: 500;
  color: #58657a;
  padding: 4px 12px;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.tab-btn.active {
  background: #1769e0;
  color: #ffffff;
  box-shadow: 0 1px 3px rgba(23, 105, 224, 0.25);
}

.chart-canvas-wrapper {
  position: relative;
  width: 100%;
  flex: 1;
}

.svg-stage {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}

.grid-line {
  stroke: #eef2f7;
  stroke-width: 1;
}

.axis-tick-text {
  fill: #8592a6;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.axis-name {
  fill: #58657a;
  font-size: 11px;
  font-weight: 550;
}

.trend-inline-legend text {
  fill: #58657a;
}

.quadrant-watermark {
  font-size: 11px;
  font-weight: 700;
  fill: #94a3b8;
  opacity: 0.45;
  letter-spacing: 1.5px;
}

/* 气泡样式 */
.matrix-bubble {
  cursor: pointer;
  stroke: #ffffff;
  stroke-width: 2;
  fill-opacity: 0.82;
  transition:
    transform 0.2s ease,
    opacity 0.2s ease,
    stroke-width 0.2s ease;
  transform-origin: center;
}

.matrix-bubble:hover {
  fill-opacity: 1;
  stroke: #172033;
  stroke-width: 2.5;
}

.matrix-bubble.is-active {
  fill-opacity: 1;
  stroke: #1769e0;
  stroke-width: 3.5;
  filter: drop-shadow(0 0 8px rgba(23, 105, 224, 0.5));
}

.matrix-bubble.is-dimmed {
  opacity: 0.22;
}

/* 矩阵悬停 Tooltip */
.matrix-tooltip {
  position: absolute;
  top: 10px;
  right: 14px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  border: 1px solid #dbe3ee;
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(17, 26, 44, 0.12);
  padding: 12px 14px;
  font-size: 12px;
  z-index: 10;
  pointer-events: none;
  min-width: 180px;
}

.tooltip-header {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: #172033;
  margin-bottom: 6px;
}

.color-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
}

.tooltip-grid {
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: #58657a;
}

.tooltip-hint {
  display: block;
  margin-top: 6px;
  color: #1769e0;
  font-size: 11px;
}

/* 底部图例栏 */
.matrix-legend-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid #f0f3f7;
}

.legend-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: #58657a;
  padding: 3px 8px;
  border-radius: 12px;
  background: #f7f9fc;
  cursor: pointer;
  transition: all 0.15s ease;
}

.legend-pill:hover,
.legend-pill.is-active {
  background: #eaf1fa;
  color: #172033;
  font-weight: 550;
}

.pill-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

/* 趋势图圆点与热区 */
.node-circle {
  transition: r 0.15s ease;
}

.node-circle:hover {
  r: 6;
}

.month-hit-box {
  cursor: pointer;
}

.month-hit-box:hover {
  fill: rgba(23, 105, 224, 0.04);
}

.is-active-month {
  fill: #1769e0;
  font-weight: 600;
}

/* 趋势图 Tooltip */
.trend-tooltip {
  position: absolute;
  top: 36px;
  transform: translateX(-50%);
  background: #ffffff;
  border: 1px solid #dbe3ee;
  border-radius: 8px;
  box-shadow: 0 4px 16px rgba(17, 26, 44, 0.12);
  padding: 8px 12px;
  font-size: 12px;
  z-index: 10;
  pointer-events: none;
  white-space: nowrap;
}

.trend-tooltip strong {
  display: block;
  margin-bottom: 4px;
  color: #172033;
}

.tooltip-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  line-height: 1.5;
  color: #58657a;
}

.tooltip-row .value {
  color: #172033;
  font-weight: 550;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 1024px) {
  .contribution-charts-grid {
    grid-template-columns: 1fr;
  }
}

.grid-line-cutoff {
  stroke: #172033;
  stroke-width: 1.2;
  opacity: 0.3;
}

.axis-tick-cutoff {
  fill: #1769e0;
  font-weight: 600;
}

.overflow-badge {
  cursor: pointer;
  pointer-events: all;
}

.cutoff-toggle-btn {
  height: 24px;
  padding: 0 8px;
  font-size: 12px;
  border-radius: 4px;
}

.cutoff-hint {
  color: #1769e0;
  font-weight: 600;
  margin-left: 2px;
}
</style>
