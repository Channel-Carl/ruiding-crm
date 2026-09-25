<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import type { ContractMargin } from '@ruiding/shared';
import { getContractMargin } from '@/api/contract';
import { yuan } from '@/utils/format';

const props = defineProps<{ contract: { id: number } }>();
const margin = ref<ContractMargin | null>(null);
const loading = ref(false);
const error = ref('');
let request = 0;

async function load() {
  const current = ++request;
  loading.value = true;
  error.value = '';
  margin.value = null;
  try {
    const result = await getContractMargin(props.contract.id);
    if (current === request) margin.value = result;
  } catch (cause) {
    if (current === request)
      error.value = cause instanceof Error ? cause.message : '毛利加载失败，请重试';
  } finally {
    if (current === request) loading.value = false;
  }
}

watch(() => props.contract, load, { immediate: true });
onBeforeUnmount(() => {
  request += 1;
});
</script>

<template>
  <section class="margin-panel" aria-label="合同毛利" :aria-busy="loading">
    <div class="margin-heading">
      <strong>合同毛利</strong>
      <el-button link type="primary" :loading="loading" @click="load">重新核算</el-button>
    </div>
    <el-skeleton v-if="loading" :rows="1" animated />
    <el-alert v-else-if="error" :title="error" type="error" :closable="false" show-icon />
    <template v-else-if="margin">
      <div class="margin-values">
        <div>
          <span>实际合同额</span
          ><strong>{{ yuan(margin.actualAmountCents) }}<small> 元</small></strong>
        </div>
        <div>
          <span>{{ margin.status === 'pending' ? '已知采购费用' : '采购费用（含进货运费）' }}</span>
          <strong>{{ yuan(margin.knownCostCents) }}<small> 元</small></strong>
        </div>
        <div>
          <span>{{ margin.status === 'estimated' ? '预计毛利' : '合同毛利' }}</span>
          <strong :class="{ loss: margin.marginCents !== null && margin.marginCents < 0 }">
            {{ margin.marginCents === null ? '—' : yuan(margin.marginCents)
            }}<small v-if="margin.marginCents !== null"> 元</small>
          </strong>
        </div>
        <div>
          <span>毛利率</span
          ><strong>{{
            margin.marginRatePct === null ? '—' : `${margin.marginRatePct.toFixed(2)}%`
          }}</strong>
        </div>
      </div>
      <p class="margin-note">
        <template v-if="margin.status === 'cancelled'">合同已取消，不计入经营利润。</template>
        <template v-else-if="margin.status === 'pending'"
          >采购费用待补齐或核对，暂不计算整单毛利。</template
        >
        <template v-else-if="margin.status === 'estimated'"
          >尚未全部发货，当前为整单预计毛利。</template
        >
        <template v-else>整单已发货，毛利归属 {{ margin.recognitionMonth }}。</template>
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
