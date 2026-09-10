<script setup lang="ts">
import { computed, type Component } from 'vue';
import { useRouter } from 'vue-router';
import { Coin, Histogram, Money, PieChart } from '@element-plus/icons-vue';
import type { DashboardWidgetValue } from '@ruiding/shared';
import { metricFromWidget, type MetricCard } from './home-utils';
import CountUpText from '../../../components/CountUpText.vue';

const props = defineProps<{
  widgets: Record<string, DashboardWidgetValue>;
}>();

const router = useRouter();

type Tone = { soft: string; ink: string };
type MetricCardWithTone = MetricCard & { tone: Tone; icon: Component };

const METRIC_TONE: Tone = { soft: '#eaf2ff', ink: '#1769e0' };

const cards = computed<MetricCardWithTone[]>(() =>
  [
    {
      card: metricFromWidget(
        'homeActiveAmount',
        '活跃商机金额',
        props.widgets.homeActiveAmount,
        'money',
        '商机数',
      ),
      tone: METRIC_TONE,
      icon: Coin as Component,
    },
    {
      card: metricFromWidget('homeActiveCount', '商机数量', props.widgets.homeActiveCount, 'count'),
      tone: METRIC_TONE,
      icon: Histogram as Component,
    },
    {
      card: metricFromWidget(
        'homeSignedAmount',
        '本月成交金额',
        props.widgets.homeSignedAmount,
        'money',
        '成交数',
      ),
      tone: METRIC_TONE,
      icon: Money as Component,
    },
    {
      card: metricFromWidget(
        'homeAvgContractValue',
        '客单价',
        props.widgets.homeAvgContractValue,
        'money',
      ),
      tone: METRIC_TONE,
      icon: PieChart as Component,
    },
  ].flatMap((entry) => (entry.card ? [{ ...entry.card, tone: entry.tone, icon: entry.icon }] : [])),
);

function open(path: string | null) {
  if (path) {
    void router.push(path);
  }
}
</script>

<template>
  <section class="metric-strip" aria-label="经营概览">
    <button
      v-for="card in cards"
      :key="card.key"
      type="button"
      class="metric-card"
      :class="{ clickable: !!card.path, 'metric-card--lead': card.key === 'homeActiveAmount' }"
      @click="open(card.path)"
    >
      <span
        class="metric-icon"
        :style="{ background: card.tone.soft, color: card.tone.ink }"
        aria-hidden="true"
      >
        <el-icon :size="20"><component :is="card.icon" /></el-icon>
      </span>
      <div class="metric-main">
        <span class="metric-label">{{ card.label }}</span>
        <strong class="metric-value">
          <CountUpText :value="card.rawValue" :format="card.format" />
        </strong>
        <span v-if="card.delta !== '暂无'" class="metric-delta" :class="card.deltaTone">
          较上月 {{ card.deltaTone === 'up' ? '↑' : card.deltaTone === 'down' ? '↓' : ''
          }}{{ card.delta }}
        </span>
        <span v-else class="metric-delta none">较上月暂无对比</span>
      </div>
      <span v-if="card.sub" class="metric-sub">{{ card.sub }}</span>
    </button>
  </section>
</template>

<style scoped>
.metric-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}

.metric-card {
  position: relative;
  display: flex;
  min-height: 104px;
  padding: 15px 18px;
  border: 0;
  border-right: 1px solid var(--rd-line);
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  box-shadow: none;
  transition: background-color 160ms ease;
}

.metric-card:last-child {
  border-right: 0;
}

.metric-card.clickable {
  cursor: pointer;
}

.metric-card.clickable:hover {
  background: #f7f9fc;
}

.metric-card--lead {
  box-shadow: inset 3px 0 0 var(--rd-accent);
}

.metric-card--lead.clickable:hover {
  background: var(--rd-surface-subtle);
}

.metric-card--lead .metric-value {
  color: var(--rd-accent-strong);
}

.metric-icon {
  position: absolute;
  top: 16px;
  right: 16px;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
}

.metric-main {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  max-width: calc(100% - 56px);
}

.metric-label {
  color: var(--rd-ink-soft);
  font-size: 13px;
}

.metric-value {
  font-size: clamp(22px, 2vw, 27px);
  font-weight: 700;
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.03em;
  line-height: 1.1;
}

.metric-delta {
  margin-top: auto;
  font-size: 12px;
}

.metric-delta.up {
  color: #00b42a;
}

.metric-delta.down {
  color: var(--rd-alert);
}

.metric-delta.flat,
.metric-delta.none {
  color: var(--rd-muted);
}

.metric-sub {
  position: absolute;
  right: 18px;
  bottom: 14px;
  color: var(--rd-muted);
  font-size: 12px;
}

@media (max-width: 1100px) {
  .metric-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .metric-card:nth-child(2) {
    border-right: 0;
  }

  .metric-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }
}

@media (max-width: 640px) {
  .metric-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .metric-card:nth-child(odd) {
    border-right: 1px solid var(--rd-line);
  }

  .metric-card:nth-child(even) {
    border-right: 0;
  }

  .metric-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }

  .metric-card:nth-child(n + 3) {
    border-bottom: 0;
  }

  .metric-icon {
    display: none;
  }

  .metric-main {
    max-width: 100%;
  }

  .metric-card {
    min-height: 118px;
    padding: 16px;
  }

  .metric-sub {
    right: 16px;
    bottom: 15px;
  }
}
</style>
