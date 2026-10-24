<script setup lang="ts">
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: delivColsAll,
  displayColumns: delivColsDisplay,
  savePersonalConfig: saveDelivPersonal,
  resetPersonalToDefault: resetDelivDefault,
  saveAsSystemDefault: saveDelivSystem,
  isSavingSystem: isDelivSavingSystem,
} = useListColumns('delivery-list', getListDefaultColumns('delivery-list'));
import { ref, onMounted, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { listDeliveryOrders, type DeliveryOrderListItem } from '../../api/delivery';
import { DELIVERY_ORDER_STATUS_LABELS } from '@ruiding/shared';
import { useAuthStore } from '../../stores/auth';
import { formatApiError } from '../../lib/api-error';
import DeliveryRecordCreateDialog from './components/DeliveryRecordCreateDialog.vue';

const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();

const loading = ref(false);
const items = ref<DeliveryOrderListItem[]>([]);
const total = ref(0);

const page = ref(1);
const pageSize = ref(20);
const searchQuery = ref('');
const statusFilter = ref('');
const contractIdFilter = ref<number | undefined>(
  route.query.contractId ? Number(route.query.contractId) : undefined,
);

const showCreateDialog = ref(false);

async function loadData() {
  loading.value = true;
  try {
    const res = await listDeliveryOrders({
      page: page.value,
      pageSize: pageSize.value,
      contractId: contractIdFilter.value,
      status: (statusFilter.value as any) || undefined,
      q: searchQuery.value || undefined,
    });
    items.value = res.items;
    total.value = res.total;
  } catch (error) {
    ElMessage.error(formatApiError(error, '加载发货记录失败'));
  } finally {
    loading.value = false;
  }
}

watch(
  () => route.query.contractId,
  (newVal) => {
    contractIdFilter.value = newVal ? Number(newVal) : undefined;
    loadData();
  },
);

function openCreate() {
  showCreateDialog.value = true;
}

function handleCreated() {
  loadData();
}

onMounted(() => {
  loadData();
});
</script>

<template>
  <div class="delivery-page">
    <div class="header-section">
      <div>
        <h2 class="title">发货记录</h2>
        <p class="subtitle">统一管理合同发货、出库核销、签收记录与客户设备绑定</p>
      </div>
      <div v-if="authStore.canEdit('delivery')">
        <el-button type="primary" @click="openCreate">新增发货记录</el-button>
      </div>
    </div>

    <!-- 筛选 -->
    <div class="filter-bar">
      <el-input
        v-model="searchQuery"
        placeholder="搜索记录编号/快递单号/收件人"
        clearable
        style="width: 260px"
        @keyup.enter="loadData"
        @clear="loadData"
      />
      <el-select
        v-model="statusFilter"
        placeholder="状态筛选"
        clearable
        style="width: 140px"
        @change="loadData"
      >
        <el-option
          v-for="(label, val) in DELIVERY_ORDER_STATUS_LABELS"
          :key="val"
          :label="label"
          :value="val"
        />
      </el-select>
      <el-input-number
        v-model="contractIdFilter"
        placeholder="合同ID"
        :controls="false"
        style="width: 140px"
        @change="loadData"
      />
      <el-button @click="loadData">查询</el-button>
      <ListColumnSettingPopover
        :all-columns="delivColsAll"
        :is-saving-system="isDelivSavingSystem"
        @save-personal="saveDelivPersonal"
        @reset-default="resetDelivDefault"
        @save-system="saveDelivSystem"
      />
    </div>

    <!-- 表格 -->
    <el-table v-loading="loading" :data="items" border stripe style="width: 100%">
      <template v-for="col in delivColsDisplay" :key="col.key">
        <el-table-column
          v-if="col.key === 'delivery_no'"
          prop="delivery_no"
          :label="col.title"
          :min-width="col.width || 140"
        >
          <template #default="{ row }">
            <router-link :to="`/deliveries/${row.id}`" class="link">
              {{ row.delivery_no }}
            </router-link>
          </template>
        </el-table-column>
        <el-table-column
          v-else-if="col.key === 'contract'"
          :label="col.title"
          :min-width="col.width || 180"
        >
          <template #default="{ row }">
            <router-link :to="`/contracts/${row.contract_id}`" class="link">
              {{ row.contract_no || `#${row.contract_id}` }}
            </router-link>
            <div v-if="row.contract_title" style="font-size: 12px; color: #6b7280">
              {{ row.contract_title }}
            </div>
          </template>
        </el-table-column>
        <el-table-column
          v-else-if="col.key === 'status'"
          :label="col.title"
          :width="col.width || 100"
        >
          <template #default="{ row }">
            <el-tag
              :type="
                row.status === 'delivered'
                  ? 'success'
                  : row.status === 'shipped'
                    ? 'primary'
                    : row.status === 'reversed' || row.status === 'cancelled'
                      ? 'info'
                      : 'warning'
              "
              size="small"
            >
              {{ DELIVERY_ORDER_STATUS_LABELS[row.status] || row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          v-else-if="col.key === 'shipped_date'"
          prop="shipped_date"
          :label="col.title"
          :width="col.width || 120"
        >
          <template #default="{ row }">{{ row.shipped_date || '—' }}</template>
        </el-table-column>
        <el-table-column
          v-else-if="col.key === 'carrier'"
          :label="col.title"
          :min-width="col.width || 150"
        >
          <template #default="{ row }">
            <div v-if="row.tracking_no">
              {{ row.carrier_name ? `${row.carrier_name}: ` : '' }}{{ row.tracking_no }}
            </div>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column
          v-else-if="col.key === 'recipient'"
          :label="col.title"
          :min-width="col.width || 140"
        >
          <template #default="{ row }">
            <div>{{ row.recipient_name || '—' }}</div>
            <div v-if="row.recipient_phone" style="font-size: 12px; color: #6b7280">
              {{ row.recipient_phone }}
            </div>
          </template>
        </el-table-column>
        <el-table-column
          v-else-if="col.key === 'shipping_address'"
          prop="shipping_address"
          :label="col.title"
          :min-width="col.width || 180"
          show-overflow-tooltip
        />
        <el-table-column
          v-else-if="col.key === 'created_at'"
          prop="created_at"
          :label="col.title"
          :width="col.width || 150"
        >
          <template #default="{ row }">{{ row.created_at.slice(0, 16) }}</template>
        </el-table-column>
      </template>
    <RelatedQueryColumn entity-type="delivery_order" />
    </el-table>

    <!-- 分页 -->
    <div class="pagination-bar">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[10, 20, 50]"
        layout="total, sizes, prev, pager, next"
        @size-change="loadData"
        @current-change="loadData"
      />
    </div>

    <DeliveryRecordCreateDialog
      v-model="showCreateDialog"
      :contract-id="contractIdFilter"
      @created="handleCreated"
    />
  </div>
</template>

<style scoped>
.delivery-page {
  padding: 24px;
}
.header-section {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}
.title {
  font-size: 20px;
  font-weight: 600;
  margin: 0;
  color: #111827;
}
.subtitle {
  font-size: 13px;
  color: #6b7280;
  margin: 4px 0 0 0;
}
.filter-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
  align-items: center;
}
.link {
  color: #2563eb;
  text-decoration: none;
}
.link:hover {
  text-decoration: underline;
}
.pagination-bar {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}
</style>
