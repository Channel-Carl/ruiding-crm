<script setup lang="ts">
import RelatedQueryColumn from '../../../components/RelatedQueryColumn.vue';
import { ref } from 'vue';
import type { InventoryBatchPublic } from '@ruiding/shared';
import {
  INVENTORY_CUSTODY_STATUS_LABELS,
  INVENTORY_QUALITY_STATUS_LABELS,
  labelOf,
} from '@ruiding/shared';
import BatchAllocationDetails from './BatchAllocationDetails.vue';

defineProps<{ batches: InventoryBatchPublic[]; canViewCost: boolean }>();
defineEmits<{ verify: [batchId: number] }>();

const expandedBatches = ref<number[]>([]);

function onBatchExpand(_batch: InventoryBatchPublic, expanded: InventoryBatchPublic[]) {
  expandedBatches.value = expanded.map((batch) => batch.id);
}
</script>

<template>
  <div class="batch-group-details">
    <el-table
      :data="batches"
      row-key="id"
      :expand-row-keys="expandedBatches"
      style="width: 100%"
      @expand-change="onBatchExpand"
    >
      <el-table-column type="expand" width="48">
        <template #default="{ row }">
          <div v-if="expandedBatches.includes(row.id)" class="batch-allocation-expand">
            <BatchAllocationDetails :batch-id="row.id" />
          </div>
        </template>
      </el-table-column>
      <el-table-column label="批次号" min-width="200" show-overflow-tooltip>
        <template #default="{ row }"
          ><strong>{{ row.batchNo }}</strong></template
        >
      </el-table-column>
      <el-table-column prop="inboundDate" label="入库日期" width="120" />
      <el-table-column label="在库数量" width="110" align="right">
        <template #default="{ row }"
          >{{ row.onHandQuantity }} {{ row.productUnit || '件' }}</template
        >
      </el-table-column>
      <el-table-column label="占用数量" width="110" align="right">
        <template #default="{ row }"
          >{{ row.allocatedQuantity }} {{ row.productUnit || '件' }}</template
        >
      </el-table-column>
      <el-table-column label="可用数量" width="110" align="right">
        <template #default="{ row }">
          <strong :style="{ color: row.availableQuantity > 0 ? 'var(--rd-success-ink)' : 'var(--rd-muted)' }">
            {{ row.availableQuantity }} {{ row.productUnit || '件' }}
          </strong>
        </template>
      </el-table-column>
      <el-table-column v-if="canViewCost" label="进货成本(单件)" width="140" align="right">
        <template #default="{ row }">
          <span v-if="row.inboundCostCents !== undefined" class="batch-cost mono"
            >¥{{ (row.inboundCostCents / 100).toFixed(2) }}</span
          >
          <span v-else class="muted">-</span>
        </template>
      </el-table-column>
      <el-table-column label="保管位置" min-width="120">
        <template #default="{ row }">{{
          labelOf(INVENTORY_CUSTODY_STATUS_LABELS, row.custodyStatus)
        }}</template>
      </el-table-column>
      <el-table-column label="品质" width="100">
        <template #default="{ row }">
          <el-tag :type="row.qualityStatus === 'qualified' ? 'success' : 'info'" size="small">
            {{ labelOf(INVENTORY_QUALITY_STATUS_LABELS, row.qualityStatus) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="110" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="$emit('verify', row.id)">核对流水</el-button>
        </template>
      </el-table-column>
    <RelatedQueryColumn entity-type="inventory_batch" />
    </el-table>
  </div>
</template>

<style scoped>
.batch-group-details {
  container-type: inline-size;
  min-width: 0;
  margin-top: 12px;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
}

.batch-group-details :deep(.el-table__cell > .cell) {
  white-space: nowrap;
}

.batch-allocation-expand {
  width: 100cqw;
  max-width: 100%;
  box-sizing: border-box;
  padding: 12px 16px 16px 48px;
  background: var(--el-fill-color-lighter);
}

.batch-cost {
  color: var(--rd-ink);
  font-weight: 600;
}

.muted {
  color: var(--el-text-color-secondary);
}

@media (max-width: 640px) {
  .batch-allocation-expand {
    padding-inline: 8px;
  }
}
</style>
