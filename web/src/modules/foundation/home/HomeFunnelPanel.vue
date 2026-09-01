<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import type { DashboardFunnelStage } from '@ruiding/shared';
import { formatMoney, funnelDrillPath } from './home-utils';

const props = defineProps<{
  stages: DashboardFunnelStage[];
}>();

const router = useRouter();

const PALETTE = [
  { bg: '#0d54bf', fg: '#fff' },
  { bg: '#155fc9', fg: '#fff' },
  { bg: '#1d6bd4', fg: '#fff' },
  { bg: '#d7e8ff', fg: '#0d55bd' },
  { bg: '#e4f0ff', fg: '#0d55bd' },
  { bg: '#eef5ff', fg: '#0d55bd' },
];

const hasData = computed(() =>
  props.stages.some((stage) => stage.count > 0 || stage.amountCents > 0),
);

const widths = computed(() => {
  const max = Math.max(1, ...props.stages.map((stage) => stage.count));
  const ratio = props.stages.map((stage) => Math.max(46, (stage.count / max) * 100));
  // Enforce a monotonically non-increasing funnel silhouette.
  for (let index = ratio.length - 2; index >= 0; index -= 1) {
    ratio[index] = Math.max(ratio[index] ?? 46, ratio[index + 1] ?? 0);
  }
  return ratio;
});

function segmentStyle(index: number): Record<string, string> {
  const top = widths.value[index] ?? 46;
  const bottom = widths.value[index + 1] ?? top * 0.84;
  const left = 50 - top / 2;
  const right = 50 + top / 2;
  const nextLeft = 50 - bottom / 2;
  const nextRight = 50 + bottom / 2;
  const tone = PALETTE[index % PALETTE.length] ?? { bg: '#1d6bd4', fg: '#fff' };
  return {
    background: tone.bg,
    color: tone.fg,
    clipPath: `polygon(${left}% 0, ${right}% 0, ${nextRight}% 100%, ${nextLeft}% 100%)`,
  };
}

function openStage(stage: DashboardFunnelStage) {
  const path = funnelDrillPath(stage.drillDown);
  if (path) {
    void router.push(path);
  }
}
</script>

<template>
  <section class="panel">
    <header class="panel-head">
      <h2>商机转化</h2>
    </header>
    <el-empty v-if="!stages.length || !hasData" description="暂无商机数据" />
    <div v-else class="funnel-layout">
      <div class="funnel-chart" role="img" aria-label="商机转化漏斗">
        <button
          v-for="(stage, index) in stages"
          :key="stage.key"
          type="button"
          class="funnel-seg"
          :style="segmentStyle(index)"
          :title="`${stage.label} ${stage.count} 单 ${formatMoney(stage.amountCents)}`"
          @click="openStage(stage)"
        >
          <span class="funnel-seg-label">{{ stage.label }}</span>
          <span class="funnel-seg-count">{{ stage.count }}</span>
        </button>
      </div>
      <table class="funnel-table">
        <thead>
          <tr>
            <th>阶段</th>
            <th class="num">商机数</th>
            <th class="num">金额（元）</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="stage in stages" :key="stage.key" class="drill" @click="openStage(stage)">
            <td>{{ stage.label }}</td>
            <td class="num">{{ stage.count }}</td>
            <td class="num">{{ formatMoney(stage.amountCents) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  padding: 18px 20px;
  border: 1px solid var(--rd-line);
  border-radius: 12px;
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.panel-head h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.funnel-layout {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
  gap: 24px;
  align-items: center;
}

.funnel-chart {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.funnel-seg {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 38px;
  padding: 0;
  border: 0;
  color: #fff;
  cursor: pointer;
  font: inherit;
  transition: filter 140ms ease;
}

.funnel-seg:hover {
  filter: brightness(1.08);
}

.funnel-seg-label {
  max-width: 60%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
}

.funnel-seg-count {
  font-size: 12px;
  font-family: var(--rd-mono);
  opacity: 0.9;
}

.funnel-table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.funnel-table th {
  padding: 6px 4px;
  border-bottom: 1px solid var(--rd-line);
  color: var(--rd-muted);
  font-size: 12px;
  font-weight: 500;
  text-align: left;
}

.funnel-table td {
  padding: 9px 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 55%, transparent);
  font-size: 13px;
}

.funnel-table tbody tr:last-child td {
  border-bottom: 0;
}

.funnel-table .num {
  text-align: right;
}

.funnel-table tbody tr.drill {
  cursor: pointer;
}

.funnel-table tbody tr.drill:hover td {
  background: var(--rd-void);
}

.funnel-table tbody tr.drill:hover td:first-child {
  color: var(--rd-accent);
}

@media (max-width: 1100px) {
  .funnel-layout {
    grid-template-columns: 1fr;
  }
}
</style>
