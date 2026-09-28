<script setup lang="ts">
import { computed } from 'vue';
import { InfoFilled } from '@element-plus/icons-vue';
import type { MonthlyProfitSummary } from '@ruiding/shared';
import { yuan } from '@/utils/format';

const props = defineProps<{ summary: MonthlyProfitSummary; confirmed: boolean }>();
const parts = computed(() => [
  { label: '经营利润', value: props.summary.profitCents, color: '#54c991' },
  {
    label: '商品采购成本（含进货费用）',
    value: props.summary.procurementCostCents,
    color: '#5a96f6',
  },
  {
    label: '当月经营费用',
    value: props.confirmed ? props.summary.expenseCents : null,
    color: '#ffb64c',
  },
]);
const canChart = computed(
  () =>
    props.summary.actualAmountCents > 0 &&
    parts.value.every((part) => part.value !== null && part.value >= 0),
);
const segments = computed(() => {
  let offset = 0;
  return parts.value.map((part) => {
    const percent = canChart.value ? (part.value! / props.summary.actualAmountCents) * 100 : 0;
    const segment = { ...part, percent, offset };
    offset += percent;
    return segment;
  });
});
const explanation = computed(() => {
  if (props.summary.pendingCostCount)
    return `${props.summary.pendingCostCount} 份合同成本待核对，补齐后展示金额构成。`;
  if (!props.confirmed) return '当月费用待补齐或确认，确认后展示金额构成。';
  if (props.summary.actualAmountCents === 0) return '本月实际合同额为 0，不计算构成占比。';
  if (props.summary.profitCents !== null && props.summary.profitCents < 0)
    return '本月经营利润为负，使用金额明细展示，不绘制构成环图。';
  return '实际合同额 = 商品采购成本 + 当月经营费用 + 经营利润。';
});
</script>

<template>
  <section class="composition-panel" aria-labelledby="profit-composition-heading">
    <h2 id="profit-composition-heading">实际合同额构成</h2>
    <div class="composition-content">
      <div class="ring-wrap">
        <svg
          viewBox="0 0 220 220"
          role="img"
          :aria-label="
            canChart
              ? '实际合同额由采购成本、经营费用和经营利润构成，各项金额见右侧明细'
              : explanation
          "
        >
          <circle cx="110" cy="110" r="86" fill="none" stroke="#eef3f9" stroke-width="30" />
          <template v-if="canChart">
            <circle
              v-for="segment in segments.filter((part) => part.percent > 0)"
              :key="segment.label"
              cx="110"
              cy="110"
              r="86"
              fill="none"
              :stroke="segment.color"
              stroke-width="30"
              pathLength="100"
              :stroke-dasharray="`${segment.percent} ${100 - segment.percent}`"
              :stroke-dashoffset="-segment.offset"
              transform="rotate(-90 110 110)"
            />
          </template>
        </svg>
        <div class="ring-center">
          <strong>{{ yuan(summary.actualAmountCents) }}<small> 元</small></strong
          ><span>实际合同额{{ canChart ? ' / 100%' : '' }}</span>
        </div>
      </div>
      <div class="composition-details">
        <dl>
          <div v-for="part in parts" :key="part.label">
            <dt><i :style="{ background: part.color }" />{{ part.label }}</dt>
            <dd :class="{ loss: part.value !== null && part.value < 0 }">
              {{ part.value === null ? '待核算' : `${yuan(part.value)} 元` }}
            </dd>
            <dd class="share">
              {{
                canChart ? `${((part.value! / summary.actualAmountCents) * 100).toFixed(1)}%` : '—'
              }}
            </dd>
          </div>
        </dl>
        <p class="composition-note">
          <el-icon><InfoFilled /></el-icon><span>{{ explanation }}</span>
        </p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.composition-panel {
  min-width: 0;
}
h2 {
  font-size: 18px;
  font-weight: 650;
  margin: 0;
}
.composition-content {
  display: grid;
  grid-template-columns: minmax(160px, 0.85fr) minmax(0, 1.4fr);
  align-items: center;
  gap: 20px;
  min-height: 226px;
}
.ring-wrap {
  position: relative;
  width: 100%;
  max-width: 220px;
  justify-self: center;
}
svg {
  display: block;
  width: 100%;
}
.ring-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 8px;
  padding: 38px;
  text-align: center;
}
.ring-center strong {
  font-size: 20px;
  overflow-wrap: anywhere;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}
.ring-center small {
  font-size: 12px;
  font-weight: 400;
}
.ring-center span {
  color: var(--rd-muted);
  font-size: 12px;
}
dl {
  margin: 0;
}
dl > div {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 48px;
  align-items: center;
  gap: 12px;
  padding: 16px 0;
  border-bottom: 1px solid #edf2f8;
  font-size: 13px;
}
dt {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--rd-ink-soft);
}
dt i {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}
dd {
  margin: 0;
  text-align: right;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.share {
  color: var(--rd-muted);
  font-size: 12px;
  font-weight: 400;
}
.loss {
  color: var(--rd-danger-ink);
}
.composition-note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  background: #f3f7fc;
  color: var(--rd-ink-soft);
  padding: 10px 12px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.7;
  margin: 14px 0 0;
}
.composition-note .el-icon {
  margin-top: 4px;
  flex-shrink: 0;
}
@media (max-width: 1300px) {
  .composition-content {
    grid-template-columns: minmax(145px, 0.8fr) minmax(0, 1.3fr);
    gap: 12px;
  }
  dl > div {
    gap: 8px;
  }
}
@media (max-width: 600px) {
  .composition-content {
    grid-template-columns: 1fr;
    gap: 0;
  }
  .ring-wrap {
    max-width: 210px;
    margin-top: 12px;
  }
  dl > div {
    padding: 12px 0;
  }
}
</style>
