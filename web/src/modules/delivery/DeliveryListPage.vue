<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: delivColsAll,
  displayColumns: delivColsDisplay,
  savePersonalConfig: saveDelivPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetDelivDefault,
  saveAsSystemDefault: saveDelivSystem,
  isSavingSystem: isDelivSavingSystem,
} = useListColumns('delivery-list', getListDefaultColumns('delivery-list'));
import { ref, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import { ElMessage } from 'element-plus';
import { listDeliveryOrders, type DeliveryOrderListItem } from '../../api/delivery';
import { DELIVERY_ORDER_STATUS_LABELS } from '@ruiding/shared';
import { useAuthStore } from '../../stores/auth';
import { formatApiError } from '../../lib/api-error';
import DeliveryRecordCreateDialog from './components/DeliveryRecordCreateDialog.vue';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';

const route = useRoute();
const { setQuery } = useListRouteQuery();
const authStore = useAuthStore();

const loading = ref(false);
const loaded = ref(false);
const items = ref<DeliveryOrderListItem[]>([]);
const total = ref(0);

const page = ref(Math.max(1, Number(route.query.page) || 1));
const pageSize = ref(Math.min(100, Math.max(1, Number(route.query.pageSize) || 20)));
const searchQuery = ref(String(route.query.q ?? ''));
const statusFilter = ref(String(route.query.status ?? ''));
const contractIdFilter = ref<number | undefined>(
  route.query.contractId ? Number(route.query.contractId) : undefined,
);

const showCreateDialog = ref(false);

function syncListQuery() {
  setQuery({
    q: searchQuery.value.trim() || undefined,
    status: statusFilter.value || undefined,
    contractId: contractIdFilter.value || undefined,
    page: page.value > 1 ? page.value : undefined,
    pageSize: pageSize.value !== 20 ? pageSize.value : undefined,
  });
}

watch(
  () => route.query,
  (query) => {
    const nextQ = String(query.q ?? '');
    const nextStatus = String(query.status ?? '');
    const nextContractId = query.contractId ? Number(query.contractId) : undefined;
    const nextPage = Math.max(1, Number(query.page) || 1);
    const nextPageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    if (
      nextQ === searchQuery.value &&
      nextStatus === statusFilter.value &&
      nextContractId === contractIdFilter.value &&
      nextPage === page.value &&
      nextPageSize === pageSize.value
    ) {
      return;
    }
    searchQuery.value = nextQ;
    statusFilter.value = nextStatus;
    contractIdFilter.value = nextContractId;
    page.value = nextPage;
    pageSize.value = nextPageSize;
    void loadData();
  },
);

function applyFilters() {
  page.value = 1;
  syncListQuery();
  void loadData();
}

function onPageChange() {
  syncListQuery();
  void loadData();
}

function onSizeChange() {
  page.value = 1;
  syncListQuery();
  void loadData();
}

async function loadData() {
  loading.value = true;
  try {
    const res = await requestTableRows(page.value, pageSize.value);
    items.value = res.items;
    total.value = res.total;
  } catch (error) {
    ElMessage.error(formatApiError(error, '加载发货记录失败'));
  } finally {
    loading.value = false;
    loaded.value = true;
  }
}

const listTableRef = ref<TableInstanceLike | null>(null);
const { onTableScroll } = useListScrollRestore({
  ready: () => loaded.value && !loading.value,
  table: listTableRef,
});

function openCreate() {
  showCreateDialog.value = true;
}

function handleCreated() {
  loadData();
}

onMounted(() => {
  loadData();
});

const tableViewActive = ref(false);
function requestTableRows(requestedPage: number, requestedSize: number) {
  return listDeliveryOrders({
    page: requestedPage,
    pageSize: requestedSize,
    contractId: contractIdFilter.value,
    status: (statusFilter.value as any) || undefined,
    q: searchQuery.value || undefined,
  });
}
async function loadTablePage(page: number) {
  return tablePage(await requestTableRows(page, TABLE_FETCH_SIZE));
}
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
    <div class="filters">
      <el-input
        v-model="searchQuery"
        placeholder="搜索记录编号/快递单号/收件人"
        clearable
        style="width: 260px"
        @keyup.enter="applyFilters"
        @clear="applyFilters"
      />
      <el-select
        v-model="statusFilter"
        placeholder="状态筛选"
        clearable
        style="width: 140px"
        @change="applyFilters"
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
        @change="applyFilters"
      />
      <el-button @click="applyFilters">查询</el-button>
      <ListColumnSettingPopover
        :all-columns="delivColsAll"
        :is-saving-system="isDelivSavingSystem"
        @save-personal="saveDelivPersonal"
        @reset-default="resetDelivDefault"
        @save-system="saveDelivSystem"
      />
    </div>

    <!-- 表格 -->
    <ListTable
      table-id="delivery-list"
      @update:active="tableViewActive = $event"
      :page-size="pageSize"
      :load-page="loadTablePage"
      :save-width="saveDraggedWidth"
      ref="listTableRef"
      v-loading="loading"
      :data="items"
      border
      stripe
      style="width: 100%"
      @scroll="onTableScroll"
    >
      <template v-for="col in delivColsDisplay" :key="col.key">
        <ListTableColumn
          v-if="col.key === 'delivery_no'"
          prop="delivery_no"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 140"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">
            <router-link :to="`/deliveries/${row.id}`" class="link">
              {{ row.delivery_no }}
            </router-link>
          </template>
        </ListTableColumn>
        <ListTableColumn
          field="contract"
          :value="(row) => [row.contract_no, row.contract_title]"
          v-else-if="col.key === 'contract'"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 180"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">
            <router-link :to="`/contracts/${row.contract_id}`" class="link">
              {{ row.contract_no || `#${row.contract_id}` }}
            </router-link>
            <div v-if="row.contract_title" style="font-size: 12px; color: var(--rd-muted)">
              {{ row.contract_title }}
            </div>
          </template>
        </ListTableColumn>
        <ListTableColumn
          field="status"
          :value="(row) => DELIVERY_ORDER_STATUS_LABELS[row.status] || row.status"
          v-else-if="col.key === 'status'"
          :label="col.title"
          :width="col.width || 100"
          :resize-min-width="col.minWidth"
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
        </ListTableColumn>
        <ListTableColumn
          column-type="date"
          v-else-if="col.key === 'shipped_date'"
          prop="shipped_date"
          :label="col.title"
          :width="col.width || 120"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">{{ row.shipped_date || '—' }}</template>
        </ListTableColumn>
        <ListTableColumn
          field="carrier"
          :value="(row) => [row.carrier_name, row.tracking_no]"
          v-else-if="col.key === 'carrier'"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 150"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">
            <div v-if="row.tracking_no">
              {{ row.carrier_name ? `${row.carrier_name}: ` : '' }}{{ row.tracking_no }}
            </div>
            <span v-else>—</span>
          </template>
        </ListTableColumn>
        <ListTableColumn
          field="recipient"
          :value="(row) => [row.recipient_name, row.recipient_phone]"
          v-else-if="col.key === 'recipient'"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 140"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">
            <div>{{ row.recipient_name || '—' }}</div>
            <div v-if="row.recipient_phone" style="font-size: 12px; color: var(--rd-muted)">
              {{ row.recipient_phone }}
            </div>
          </template>
        </ListTableColumn>
        <ListTableColumn
          v-else-if="col.key === 'shipping_address'"
          prop="shipping_address"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 180"
          :resize-min-width="col.minWidth"
        />
        <ListTableColumn
          column-type="date"
          v-else-if="col.key === 'created_at'"
          prop="created_at"
          :label="col.title"
          :width="col.width || 150"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">{{ row.created_at.slice(0, 16) }}</template>
        </ListTableColumn>
      </template>
    <RelatedQueryColumn entity-type="delivery_order" />
    </ListTable>

    <!-- 分页 -->
    <div class="pagination-bar">
      <el-pagination
        v-if="!tableViewActive"
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[10, 20, 50]"
        layout="total, sizes, prev, pager, next"
        @current-change="onPageChange"
        @size-change="onSizeChange"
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
  min-width: 0;
}
.header-section {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
  flex-wrap: wrap;
  gap: 12px;
}
.title {
  font-size: 18px;
  font-weight: 600;
  margin: 0;
  color: var(--rd-ink);
}
.subtitle {
  font-size: 13px;
  color: var(--rd-muted);
  margin: 4px 0 0 0;
}
.link {
  color: var(--rd-accent-strong);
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
