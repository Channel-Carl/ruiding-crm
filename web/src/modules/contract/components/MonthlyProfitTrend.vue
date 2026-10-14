<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import type { MonthlyProfitTrendPoint } from '@ruiding/shared';
import { yuan } from '@/utils/format';
import { trendLinePath } from '../monthly-profit-presentation';

const props = defineProps<{ points: MonthlyProfitTrendPoint[] }>();
const activeIndex = ref<number | null>(null);
const tooltip = ref<HTMLElement | null>(null);
const tooltipPosition = ref({ left: '0px', top: '0px' });
const selected = computed(() =>
  activeIndex.value === null ? null : props.points[activeIndex.value],
);
const series = [
  { key: 'actualAmountCents', label: '实际合同额', color: '#76b5ff' },
  { key: 'marginCents', label: '合同毛利', color: '#10ad6a' },
  { key: 'profitCents', label: '经营利润', color: '#1468dc' },
] as const;
const left = 62;
const right = 688;
const top = 20;
const bottom = 176;
const scale = computed(() => {
  const amounts = props.points.flatMap((point) =>
    series.flatMap((item) => {
      const value = point.summary[item.key];
      return value === null ? [] : [value];
    }),
  );
  const min = Math.min(0, ...amounts);
  const max = Math.max(0, ...amounts);
  const rawStep = (max - min || 10000) / 4;
  const power = 10 ** Math.floor(Math.log10(rawStep));
  const step = [1, 2, 2.5, 5, 10].find((value) => value * power >= rawStep)! * power;
  return {
    min: Math.floor(min / step) * step,
    max: Math.max(step, Math.ceil(max / step) * step),
    step,
  };
});
const ticks = computed(() =>
  Array.from(
    { length: Math.round((scale.value.max - scale.value.min) / scale.value.step) + 1 },
    (_, index) => scale.value.min + index * scale.value.step,
  ),
);
const x = (index: number) => left + ((right - left) / props.points.length) * (index + 0.5);
const y = (value: number) =>
  bottom - ((value - scale.value.min) / (scale.value.max - scale.value.min)) * (bottom - top);
const paths = computed(() =>
  series.slice(1).map((item) => ({
    ...item,
    path: trendLinePath(
      props.points.map((point) => point.summary[item.key]),
      x,
      y,
    ),
  })),
);
function axisLabel(cents: number) {
  const amount = cents / 100;
  return Math.abs(amount) >= 10000
    ? `${Number((amount / 10000).toFixed(1))}万`
    : amount.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}
function display(value: number | null) {
  return value === null ? '待核算' : `${yuan(value)} 元`;
}
function describe(point: MonthlyProfitTrendPoint) {
  return `${point.month}，实际合同额 ${display(point.summary.actualAmountCents)}，合同毛利 ${display(point.summary.marginCents)}，经营利润 ${display(point.summary.profitCents)}`;
}

async function showTooltip(index: number, event: MouseEvent | FocusEvent) {
  const column = (event.currentTarget as SVGRectElement).getBoundingClientRect();
  const pointerX = 'clientX' in event ? event.clientX : column.left + column.width / 2;
  activeIndex.value = index;
  await nextTick();
  if (!tooltip.value || activeIndex.value !== index) return;

  const { width, height } = tooltip.value.getBoundingClientRect();
  const gap = 12;
  const padding = 8;
  // Follow the cursor horizontally while keeping the tooltip above the entire plot.
  const tooltipX = Math.max(
    padding,
    Math.min(pointerX - width / 2, window.innerWidth - width - padding),
  );
  const tooltipY = column.top - height - gap;
  tooltipPosition.value = { left: `${tooltipX}px`, top: `${tooltipY}px` };
}

function hideTooltip() {
  activeIndex.value = null;
}

onMounted(() => {
  window.addEventListener('scroll', hideTooltip, true);
  window.addEventListener('resize', hideTooltip);
});
onBeforeUnmount(() => {
  window.removeEventListener('scroll', hideTooltip, true);
  window.removeEventListener('resize', hideTooltip);
});
</script>

<template>
  <section class="trend-panel" aria-labelledby="profit-trend-heading">
    <div class="chart-heading">
      <h2 id="profit-trend-heading">利润 / 收入趋势</h2>
      <div class="chart-legend" aria-label="图例">
        <span v-for="item in series" :key="item.key"
          ><i
            :style="{ background: item.color }"
            :class="{ square: item.key === 'actualAmountCents' }"
          />{{ item.label }}</span
        >
      </div>
    </div>
    <p class="axis-caption">金额（元） · 最近 {{ points.length }} 个月</p>
    <div class="trend-canvas">
      <svg
        viewBox="0 0 710 220"
        role="group"
        aria-label="最近月份收入及利润趋势，按 Tab 查看各月金额"
      >
        <defs>
          <linearGradient id="monthly-revenue-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#8ec4ff" />
            <stop offset="1" stop-color="#e3f0ff" />
          </linearGradient>
        </defs>
        <g v-for="tick in ticks" :key="tick">
          <line
            :x1="left"
            :x2="right"
            :y1="y(tick)"
            :y2="y(tick)"
            :class="tick === 0 ? 'zero-line' : 'grid-line'"
          />
          <text :x="left - 10" :y="y(tick) + 4" text-anchor="end" class="axis-label">
            {{ axisLabel(tick) }}
          </text>
        </g>
        <rect
          v-for="(point, index) in points"
          :key="point.month"
          :x="x(index) - 22"
          :y="y(point.summary.actualAmountCents)"
          width="44"
          :height="y(0) - y(point.summary.actualAmountCents)"
          rx="3"
          fill="url(#monthly-revenue-fill)"
        />
        <path
          v-for="line in paths"
          :key="line.key"
          :d="line.path"
          fill="none"
          :stroke="line.color"
          stroke-width="2.5"
          stroke-linejoin="round"
        />
        <g v-for="(point, index) in points" :key="`${point.month}-points`">
          <template v-for="line in series.slice(1)" :key="line.key">
            <circle
              v-if="point.summary[line.key] !== null"
              :cx="x(index)"
              :cy="y(point.summary[line.key]!)"
              r="3.5"
              :fill="line.color"
              stroke="white"
              stroke-width="1.5"
            />
          </template>
          <text :x="x(index)" y="203" text-anchor="middle" class="axis-label">
            {{ point.month }}
          </text>
          <rect
            :x="x(index) - (right - left) / points.length / 2"
            :y="top"
            :width="(right - left) / points.length"
            :height="bottom - top"
            class="month-hit"
            tabindex="0"
            :aria-label="describe(point)"
            @mouseenter="showTooltip(index, $event)"
            @mousemove="showTooltip(index, $event)"
            @mouseleave="hideTooltip"
            @focus="showTooltip(index, $event)"
            @blur="hideTooltip"
          />
        </g>
      </svg>
      <Teleport to="body">
        <div
          v-if="selected"
          ref="tooltip"
          class="chart-tooltip"
          :style="tooltipPosition"
          role="status"
        >
          <strong>{{ selected.month }}</strong>
          <span v-for="item in series" :key="item.key"
            >{{ item.label }}<b>{{ display(selected.summary[item.key]) }}</b></span
          >
        </div>
      </Teleport>
    </div>
    <p class="chart-note">按合同号中的年月统计；成本待核对或费用未确认时，对应曲线断开。</p>
  </section>
</template>

<style scoped>
.trend-panel {
  min-width: 0;
}
.chart-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
}
.chart-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}
.chart-legend span {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--rd-ink-soft);
}
.chart-legend i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.chart-legend .square {
  border-radius: 2px;
}
.axis-caption,
.chart-note {
  color: var(--rd-muted);
  font-size: 12px;
  margin: 8px 0 0;
}
.trend-canvas {
  position: relative;
  margin-top: 3px;
}
svg {
  display: block;
  width: 100%;
}
.grid-line {
  stroke: #eaf0f7;
  stroke-width: 1;
}
.zero-line {
  stroke: #c9d5e5;
  stroke-width: 1;
}
.axis-label {
  fill: var(--rd-muted);
  font-size: 12px;
  font-family: inherit;
}
.month-hit {
  fill: transparent;
  cursor: crosshair;
}
.month-hit:hover,
.month-hit:focus {
  fill: rgb(20 104 220 / 0.04);
  outline: none;
  stroke: #b4d1f5;
  stroke-width: 1;
}
.chart-tooltip {
  position: fixed;
  z-index: 2000;
  display: grid;
  gap: 7px;
  min-width: 220px;
  padding: 12px;
  border: 1px solid var(--rd-line);
  border-radius: 6px;
  background: white;
  box-shadow: var(--rd-shadow-lg);
  pointer-events: none;
  font-size: 12px;
}
.chart-tooltip span {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  color: var(--rd-ink-soft);
}
.chart-tooltip b {
  color: var(--rd-ink);
  font-variant-numeric: tabular-nums;
}
.chart-note {
  line-height: 1.6;
  margin-top: 4px;
}
@media (max-width: 600px) {
  .chart-legend {
    gap: 12px;
  }
  .axis-caption {
    margin-top: 12px;
  }
  .axis-label {
    font-size: 13px;
  }
}
</style>
