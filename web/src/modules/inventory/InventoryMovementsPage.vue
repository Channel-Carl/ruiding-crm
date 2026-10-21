<script setup lang="ts">
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { InventoryMovementPublic } from '@ruiding/shared';
import {
  formatBeijingDateTime,
  INVENTORY_CUSTODY_STATUS_LABELS,
  INVENTORY_MOVEMENT_TYPE_LABELS,
  INVENTORY_REFERENCE_TYPE_LABELS,
  labelOf,
} from '@ruiding/shared';
import { listInventoryMovements } from '../../api/inventory';
import MotionReveal from '../../components/MotionReveal.vue';
import ModuleNavTabs from '../../components/ModuleNavTabs.vue';

const INVENTORY_TABS = [
  { label: '库存台账', path: '/inventory' },
  { label: '库存流水', path: '/inventory/movements' },
  { label: '期初建账', path: '/inventory/opening-balances' },
];

const route = useRoute();
const router = useRouter();

const page = computed(() => Number(route.query.page) || 1);
const pageSize = computed(() => Number(route.query.pageSize) || 20);
const movementType = computed(() => (route.query.movementType as string) || '');
const referenceType = computed(() => (route.query.referenceType as string) || '');

const movements = ref<InventoryMovementPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');

function setQuery(params: Record<string, string | number | undefined>) {
  const next = { ...route.query, ...params };
  for (const k of Object.keys(next)) {
    if (next[k] === undefined || next[k] === '') {
      delete next[k];
    }
  }
  void router.push({ query: next });
}

async function loadData() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await listInventoryMovements({
      page: page.value,
      pageSize: pageSize.value,
      movementType: movementType.value ? (movementType.value as any) : undefined,
      referenceType: referenceType.value ? (referenceType.value as any) : undefined,
    });
    movements.value = res.items;
    total.value = res.total;
  } catch (err: any) {
    errorMessage.value = err.message || '加载库存流水记录失败';
  } finally {
    loading.value = false;
  }
}

watch(
  () => route.query,
  () => {
    void loadData();
  },
  { immediate: true },
);
</script>

<template>
  <div class="inventory-movements-page">
    <ModuleNavTabs :tabs="INVENTORY_TABS" />
    <MotionReveal content-key="movements-head">
      <div class="page-head">
        <div>
          <h1>不可变库存变动流水台账</h1>
          <p class="hint">入库、出库交付、退回、冲销调整等每一笔数量变动全量记录，支持从流水重新重建账面余额。</p>
        </div>
      </div>
    </MotionReveal>

    <MotionReveal content-key="movements-filter" :delay="40">
      <el-card shadow="never" class="filter-card">
        <div class="filters">
          <el-select
            :model-value="movementType || undefined"
            placeholder="动作类型"
            clearable
            style="width: 140px"
            @update:model-value="setQuery({ movementType: $event ? String($event) : undefined, page: 1 })"
          >
            <el-option
              v-for="(label, key) in INVENTORY_MOVEMENT_TYPE_LABELS"
              :key="key"
              :label="label"
              :value="key"
            />
          </el-select>

          <el-select
            :model-value="referenceType || undefined"
            placeholder="依据单据"
            clearable
            style="width: 150px"
            @update:model-value="setQuery({ referenceType: $event ? String($event) : undefined, page: 1 })"
          >
            <el-option
              v-for="(label, key) in INVENTORY_REFERENCE_TYPE_LABELS"
              :key="key"
              :label="label"
              :value="key"
            />
          </el-select>
        </div>
      </el-card>
    </MotionReveal>

    <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}`" :delay="80">
      <el-card shadow="never" class="table-card">
        <el-alert
          v-if="errorMessage"
          type="error"
          :title="errorMessage"
          show-icon
          style="margin-bottom: 12px"
        />

        <el-table
          v-loading="loading"
          :data="movements"
          style="width: 100%"
          empty-text="暂无库存流水记录"
        >
          <el-table-column prop="id" label="流水号" width="90" />
          <el-table-column label="动作类型" width="110">
            <template #default="{ row }">
              <el-tag
                :type="
                  row.movementType === 'receipt'
                    ? 'success'
                    : row.movementType === 'issue'
                      ? 'primary'
                      : row.movementType === 'sales_return'
                        ? 'warning'
                        : 'info'
                "
                size="small"
              >
                {{ labelOf(INVENTORY_MOVEMENT_TYPE_LABELS, row.movementType) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="productName" label="产品名称" min-width="150" />
          <el-table-column label="实物序列号 / 批次号" min-width="180">
            <template #default="{ row }">
              <span v-if="row.itemSerialNo">
                <el-link type="primary" @click="router.push(`/inventory/items/${row.inventoryItemId}`)">
                  <strong>{{ row.itemSerialNo }}</strong>
                </el-link>
                <small v-if="row.itemModel" style="color: #909399; margin-left: 6px">({{ row.itemModel }})</small>
              </span>
              <span v-else-if="row.batchNo">
                批次: <strong>{{ row.batchNo }}</strong>
              </span>
              <span v-else style="color: #909399">-</span>
            </template>
          </el-table-column>
          <el-table-column label="数量" width="90" align="right">
            <template #default="{ row }">
              <strong>{{ row.quantity }}</strong>
            </template>
          </el-table-column>
          <el-table-column label="流转路径（来源 &rarr; 去向）" min-width="190">
            <template #default="{ row }">
              {{ labelOf(INVENTORY_CUSTODY_STATUS_LABELS, row.fromCustodyStatus) }}
              &rarr;
              {{ labelOf(INVENTORY_CUSTODY_STATUS_LABELS, row.toCustodyStatus) }}
            </template>
          </el-table-column>
          <el-table-column label="单据依据" min-width="160">
            <template #default="{ row }">
              {{ labelOf(INVENTORY_REFERENCE_TYPE_LABELS, row.referenceType) }} #{{ row.referenceId }}
            </template>
          </el-table-column>
          <el-table-column prop="createdByAccountName" label="经办人" width="120" />
          <el-table-column prop="createdAt" label="发生时间" width="170">
            <template #default="{ row }">
              {{ formatBeijingDateTime(row.createdAt) }}
            </template>
          </el-table-column>
        <RelatedQueryColumn entity-type="inventory_movement" />
        </el-table>

        <div class="pagination-row">
          <el-pagination
            :current-page="page"
            :page-size="pageSize"
            :total="total"
            :page-sizes="[10, 20, 50, 100]"
            layout="total, sizes, prev, pager, next"
            @current-change="setQuery({ page: $event })"
            @size-change="setQuery({ pageSize: $event, page: 1 })"
          />
        </div>
      </el-card>
    </MotionReveal>
  </div>
</template>

<style scoped>
.inventory-movements-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.page-head h1 {
  margin: 0 0 4px 0;
  font-size: 20px;
  font-weight: 600;
  color: #1d2129;
}

.hint {
  margin: 0;
  font-size: 13px;
  color: #86909c;
}

.filter-card :deep(.el-card__body) {
  padding: 14px 18px;
}

.filters {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.table-card :deep(.el-card__body) {
  padding: 16px;
}

.pagination-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}
</style>

