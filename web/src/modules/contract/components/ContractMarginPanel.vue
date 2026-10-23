<script setup lang="ts">
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { getContractMargin } from '@/api/contract';
import { formatDisplayedAmount as yuan, amountUnit } from '@/utils/format';

const props = defineProps<{ contractId: number }>();
// Save actions invalidate the contracts cache once after all writes settle.
// Refetching the same contract retains its figures; a different ID has its own cache.
const {
  data: margin,
  isPending,
  isFetching,
  error,
  refetch,
} = useQuery({
  queryKey: computed(() => ['contracts', 'margin', props.contractId]),
  queryFn: ({ signal }) => getContractMargin(props.contractId, signal),
});
</script>

<template>
  <section class="margin-panel" aria-label="合同毛利" :aria-busy="isFetching">
    <div class="margin-heading">
      <strong>合同毛利</strong>
      <el-button link type="primary" :loading="isFetching" @click="refetch()">重新核算</el-button>
    </div>
    <el-skeleton v-if="isPending" :rows="1" animated />
    <el-alert v-else-if="error" :title="error.message" type="error" :closable="false" show-icon />
    <template v-else-if="margin">
      <div class="margin-values">
        <div>
          <span>实际合同额</span
          ><strong>{{ yuan(margin.actualAmountCents) }}<small> {{ amountUnit() }}</small></strong>
        </div>
        <div>
          <span>{{ margin.status === 'pending' ? '已知采购费用' : '采购费用（含进货运费）' }}</span>
          <strong>{{ yuan(margin.knownCostCents) }}<small> {{ amountUnit() }}</small></strong>
        </div>
        <div>
          <span>{{ margin.status === 'estimated' ? '预计毛利' : '合同毛利' }}</span>
          <strong :class="{ loss: margin.marginCents !== null && margin.marginCents < 0 }">
            {{ margin.marginCents === null ? '—' : yuan(margin.marginCents)
            }}<small v-if="margin.marginCents !== null"> {{ amountUnit() }}</small>
          </strong>
        </div>
        <div>
          <span>毛利率</span
          ><strong>{{
            margin.marginRatePct === null ? '—' : `${margin.marginRatePct.toFixed(2)}%`
          }}</strong>
        </div>
      </div>
      <el-alert v-if="margin.lowMarginRisk?.belowThreshold === true" :title="`低毛利提示：低于平台 ${margin.lowMarginRisk.thresholdPct}% 的提示线`" type="warning" :closable="false" />
      <p class="margin-note">
        <template v-if="margin.status === 'cancelled'">合同已取消，不计入经营利润。</template>
        <template v-else-if="margin.status === 'pending'"
          >采购费用待补齐或核对，暂不计算整单毛利。</template
        >
        <template v-else-if="margin.status === 'estimated'"
          >尚未全部发货，当前为整单预计毛利，按合同号归属 {{ margin.recognitionMonth }}。</template
        >
        <template v-else>整单已发货，按合同号归属 {{ margin.recognitionMonth }}。</template>
        发给客户的运费、人工和房租等按月另计。
      </p>
      <ul v-if="margin.problems.length" class="margin-problems">
        <li v-for="problem in margin.problems" :key="problem">{{ problem }}</li>
      </ul>
      <p class="margin-basis">
        按当前采购核算价计算；补录进货费用或修改采购价后，毛利会更新。采购单的“其他成本”仅填写进货费用。
      </p>
    </template>
  </section>
</template>

<style scoped>
.margin-panel {
  margin-bottom: 14px;
  padding: 14px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}
.margin-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.margin-heading > strong {
  font-size: 14px;
}
.margin-values {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.margin-values > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}
.margin-values span,
.margin-note,
.margin-basis {
  color: var(--rd-ink-soft);
  font-size: 12px;
}
.margin-values strong {
  color: var(--rd-ink);
  font-size: 21px;
  overflow-wrap: anywhere;
}
.margin-values small {
  font-size: 12px;
  font-weight: 400;
}
.margin-values .loss {
  color: var(--el-color-danger);
}
.margin-note {
  margin: 13px 0 0;
  line-height: 1.7;
}
.margin-basis {
  margin: 5px 0 0;
  line-height: 1.7;
}
.margin-problems {
  margin: 6px 0 0;
  padding-left: 18px;
  color: var(--el-color-warning-dark-2);
  font-size: 12px;
  line-height: 1.8;
}
@media (max-width: 760px) {
  .margin-values {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
