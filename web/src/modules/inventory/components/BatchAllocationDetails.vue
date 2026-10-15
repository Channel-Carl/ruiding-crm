<script setup lang="ts">
import RelatedQueryColumn from '../../../components/RelatedQueryColumn.vue';
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { getInventoryBatch } from '../../../api/inventory';

const props = defineProps<{ batchId: number }>();
const {
  data: detail,
  isFetching: loading,
  error,
  refetch,
} = useQuery({
  queryKey: computed(() => ['inventory-batch-detail', props.batchId]),
  queryFn: ({ signal }) => getInventoryBatch(props.batchId, signal),
  staleTime: 0,
});
</script>

<template>
  <section
    v-loading="loading"
    class="batch-allocation-details"
    aria-label="合同占用明细"
    :aria-busy="loading"
  >
    <div v-if="error" class="load-error">
      <el-alert type="error" :title="error.message" show-icon :closable="false" />
      <el-button size="small" :loading="loading" @click="refetch()">重试</el-button>
    </div>
    <template v-else-if="detail">
      <el-table
        :data="detail.contractAllocations"
        row-key="contractId"
        size="small"
        style="width: 100%"
        empty-text="当前没有合同占用此批次库存"
      >
        <el-table-column label="占用合同" width="150">
          <template #default="{ row }">
            <router-link class="contract-link" :to="`/contracts/${row.contractId}`">
              {{ row.contractNo }}
            </router-link>
          </template>
        </el-table-column>
        <el-table-column label="占用数量" width="100" align="right">
          <template #default="{ row }">
            <strong>{{ row.allocatedQuantity }} {{ detail.productUnit || '件' }}</strong>
          </template>
        </el-table-column>
        <el-table-column prop="contractTitle" label="合同名称" min-width="220" />
        <el-table-column label="操作" width="110">
          <template #default="{ row }">
            <router-link class="contract-link" :to="`/contracts/${row.contractId}`"
              >查看合同</router-link
            >
          </template>
        </el-table-column>
      <RelatedQueryColumn entity-type="contract" id-field="contractId" />
      </el-table>
    </template>
    <p v-else class="loading-text" role="status">正在加载合同占用明细…</p>
  </section>
</template>

<style scoped>
.batch-allocation-details {
  min-height: 100px;
  overflow: hidden;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
}

.loading-text {
  margin: 12px;
  color: var(--el-text-color-regular);
  font-size: 13px;
}

.load-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  margin-bottom: 12px;
}

.contract-link {
  color: var(--el-color-primary);
  text-decoration: none;
}

.contract-link:hover {
  text-decoration: underline;
}

.contract-link:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 2px;
}
</style>
