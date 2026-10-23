<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import { apiRequest, buildQuery } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import { effectiveParameters } from '../../stores/business-parameters';
import { formatApiError } from '../../lib/api-error';
const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const categories = [
  ['contact_stale', '长期未联系', 'customer_map'],
  ['opportunity_next_action', '商机下一步', 'opportunity'],
  ['opportunity_close', '预计成交', 'opportunity'],
  ['purchase_arrival', '采购到货', 'procurement'],
  ['delivery_backlog', '待发货积压', 'delivery'],
  ['delivery_unsigned', '发货未签收', 'delivery'],
  ['inventory_low', '低库存', 'inventory'],
  ['inventory_age', '库龄', 'inventory'],
  ['inventory_stale', '长期未动库存', 'inventory'],
  ['service_unhandled', '售后未处理', 'service'],
  ['service_resolution', '售后解决时长', 'service'],
  ['payment_due', '回款风险', 'payment'],
  ['contract_large', '大额合同', 'contract'],
] as const;
const allowed = computed(() => categories.filter((c) => auth.canView(c[2])));
const kind = ref(String(route.query.kind ?? allowed.value[0]?.[0] ?? 'contact_stale'));
const page = ref(1);
const pageSize = Number(effectiveParameters['display.page_size']);
interface RiskResponse {
  items: {
    id: number;
    entityType: string;
    kind: string;
    label: string;
    date: string | null;
    days: number | null;
    band: number | null;
    detail: string;
  }[];
  total: number;
  page: number;
  pageSize: number;
  asOf: string;
  kind: string;
  threshold: unknown;
  enabled?: boolean;
}
const query = useQuery({
  queryKey: computed(() => ['business-risks', kind.value, page.value, pageSize]),
  queryFn: () =>
    apiRequest<RiskResponse>(
      `/api/v1/business-risks${buildQuery({ kind: kind.value, page: page.value, pageSize })}`,
    ),
  enabled: computed(() => allowed.value.some((c) => c[0] === kind.value)),
  retry: false,
});
watch(kind, () => {
  page.value = 1;
  void router.replace({ query: { kind: kind.value } });
});
function link(entityType: string, id: number) {
  const paths: Record<string, string> = {
    contact: '/contacts',
    opportunity: '/opportunities/',
    purchase_order: '/purchase-orders/',
    delivery_order: '/deliveries/',
    inventory_item: '/inventory/items/',
    asset: '/assets/',
    service_case: '/service-cases/',
    contract: '/contracts/',
  };
  const path = paths[entityType];
  return path?.endsWith('/') ? `${path}${id}` : path;
}
</script>
<template>
  <div class="risks-page">
    <header>
      <div>
        <h1>业务风险</h1>
        <p>按平台参数查看当前需要关注的业务。未设置日期或缺少事实时单独说明，不推测逾期。</p>
      </div>
      <el-button :loading="query.isFetching.value" @click="query.refetch()">刷新</el-button>
    </header>
    <div class="risk-filters">
      <el-select v-model="kind" aria-label="风险类型"
        ><el-option v-for="c in allowed" :key="c[0]" :label="c[1]" :value="c[0]" /></el-select
      ><span v-if="query.data.value"
        >计算日期：{{ query.data.value.asOf }} · {{ query.data.value.total }} 条</span
      >
    </div>
    <el-alert
      v-if="query.isError.value"
      :title="formatApiError(query.error.value, '风险数据加载失败，请重试')"
      type="error"
      :closable="false"
    /><el-alert
      v-if="query.data.value?.enabled === false"
      title="此项阈值尚未配置，当前不启用风险判断"
      type="info"
      :closable="false"
    /><el-table
      v-loading="query.isFetching.value"
      :data="query.data.value?.items ?? []"
      empty-text="当前没有需要关注的记录"
      ><el-table-column label="业务对象" min-width="220"
        ><template #default="{ row }"
          ><router-link v-if="link(row.entityType, row.id)" :to="link(row.entityType, row.id)!">{{
            row.label
          }}</router-link
          ><span v-else>{{ row.label }}</span></template
        ></el-table-column
      ><el-table-column prop="date" label="事实日期" width="140"
        ><template #default="{ row }">{{ row.date ?? '未设置' }}</template></el-table-column
      ><el-table-column label="天数" width="100"
        ><template #default="{ row }">{{
          row.days === null ? '无法判断' : row.days
        }}</template></el-table-column
      ><el-table-column label="风险分档" width="100"
        ><template #default="{ row }">{{
          row.band === null ? '—' : row.band
        }}</template></el-table-column
      ><el-table-column prop="detail" label="判断说明" min-width="320" /></el-table
    ><el-pagination
      v-model:current-page="page"
      :page-size="pageSize"
      :total="query.data.value?.total ?? 0"
      layout="total, prev, pager, next"
    />
  </div>
</template>
<style scoped>
.risks-page {
  display: grid;
  gap: 20px;
}
header,
.risk-filters {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
}
h1 {
  font-size: 20px;
  margin: 0;
}
p,
.risk-filters span {
  color: var(--rd-muted);
}
.risk-filters .el-select {
  width: 240px;
}
.el-pagination {
  justify-content: flex-end;
}
</style>
