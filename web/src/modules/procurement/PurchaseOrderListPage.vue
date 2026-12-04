<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage, inYuan } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: poColsAll,
  displayColumns: poColsDisplay,
  savePersonalConfig: savePoPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetPoDefault,
  saveAsSystemDefault: savePoSystem,
  isSavingSystem: isPoSavingSystem,
} = useListColumns('purchase-order-list', getListDefaultColumns('purchase-order-list'));
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import {
  listPurchaseOrders,
  createPurchaseOrder,
  getPurchaseOrder,
  archivePurchaseOrder,
  restorePurchaseOrder,
  type PurchaseOrderListItem,
  type PurchaseOrderDetailData,
} from '../../api/procurement';
import { ElMessage, ElMessageBox } from 'element-plus';
import { listSuppliers } from '../../api/supplier';
import ProductPicker from '../../components/ProductPicker.vue';
import ProductQuickCreateDialog from '../../components/ProductQuickCreateDialog.vue';
import SupplierQuickCreateDialog from '../../components/SupplierQuickCreateDialog.vue';
import PurchaseOrderEditDialog from './PurchaseOrderEditDialog.vue';
import type { ProductPublic, SupplierPublic } from '@ruiding/shared';
import {
  CURRENCY_CONFIG,
  PURCHASE_ORDER_STATUS_LABELS,
  SUPPORTED_CURRENCIES,
  convertCurrency,
  formatCurrencyAmount,
  parseCurrencyAmount,
  parseExchangeRate,
  type CurrencyCode,
} from '@ruiding/shared';
import { useAuthStore } from '../../stores/auth';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';

const router = useRouter();
const route = useRoute();
const { setQuery } = useListRouteQuery();
const authStore = useAuthStore();

const loading = ref(false);
const loaded = ref(false);
const items = ref<PurchaseOrderListItem[]>([]);
const total = ref(0);
const page = ref(Math.max(1, Number(route.query.page) || 1));
const pageSize = ref(Math.min(100, Math.max(1, Number(route.query.pageSize) || 20)));
const searchQuery = ref(String(route.query.q ?? ''));
const statusFilter = ref(String(route.query.status ?? ''));
const includeArchived = ref(route.query.includeArchived === '1');

function syncListQuery() {
  setQuery({
    q: searchQuery.value.trim() || undefined,
    status: statusFilter.value || undefined,
    includeArchived: includeArchived.value ? '1' : undefined,
    page: page.value > 1 ? page.value : undefined,
    pageSize: pageSize.value !== 20 ? pageSize.value : undefined,
  });
}

function applyFilters() {
  page.value = 1;
  syncListQuery();
  void loadData();
}

function onPageChange() {
  syncListQuery();
  void loadData();
}

watch(
  () => route.query,
  (query) => {
    const nextQ = String(query.q ?? '');
    const nextStatus = String(query.status ?? '');
    const nextArchived = query.includeArchived === '1';
    const nextPage = Math.max(1, Number(query.page) || 1);
    const nextPageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    if (
      nextQ === searchQuery.value &&
      nextStatus === statusFilter.value &&
      nextArchived === includeArchived.value &&
      nextPage === page.value &&
      nextPageSize === pageSize.value
    ) {
      return;
    }
    searchQuery.value = nextQ;
    statusFilter.value = nextStatus;
    includeArchived.value = nextArchived;
    page.value = nextPage;
    pageSize.value = nextPageSize;
    void loadData();
  },
);

const showCreateDialog = ref(false);
const submitting = ref(false);
const suppliersList = ref<Array<{ id: number; name: string }>>([]);

const currentSupplierName = computed(() => {
  if (!createForm.value.supplierId) return '';
  return suppliersList.value.find((s) => s.id === createForm.value.supplierId)?.name || '';
});


const createForm = ref({
  supplierId: undefined as number | undefined,
  currency: 'CNY' as CurrencyCode,
  fxRateText: '1',
  expectedDeliveryDate: '',
  otherCostText: '',
  remark: '',
  items: [
    {
      productId: undefined as number | undefined,
      orderedQuantity: 1,
      unitPriceText: '',
      remark: '',
    },
  ],
});

const showEditDialog = ref(false);
const editingOrderData = ref<PurchaseOrderDetailData | null>(null);
const editLoading = ref(false);

async function openEditFromList(row: PurchaseOrderListItem) {
  editLoading.value = true;
  try {
    const detail = await getPurchaseOrder(row.id);
    editingOrderData.value = detail;
    showEditDialog.value = true;
  } catch (err: any) {
    ElMessage.error(err.message || '加载采购单失败');
  } finally {
    editLoading.value = false;
  }
}

async function loadData() {
  loading.value = true;
  try {
    const res = await requestTableRows(page.value, pageSize.value);
    items.value = res.items;
    total.value = res.total;
  } catch (err: any) {
    ElMessage.error(err.message || '加载采购单失败');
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

async function handleArchive(row: PurchaseOrderListItem) {
  try {
    await ElMessageBox.confirm(
      `归档采购单「${row.order_no}」后，该采购单将转为已归档，历史明细与收货记录依然保留。确认归档？`,
      '归档采购单确认',
      { type: 'warning', confirmButtonText: '确认归档', confirmButtonClass: 'el-button--danger' },
    );
    await archivePurchaseOrder(row.id, row.row_version);
    ElMessage.success('采购单已归档');
    await loadData();
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error(error instanceof Error ? error.message : '归档失败');
    }
  }
}

async function handleRestore(row: PurchaseOrderListItem) {
  try {
    const { value: reason } = await ElMessageBox.prompt(
      '请输入恢复原因（选填）：',
      `恢复采购单「${row.order_no}」`,
      { confirmButtonText: '确认恢复', cancelButtonText: '取消' },
    );
    await restorePurchaseOrder(row.id, row.row_version, reason?.trim() || undefined);
    ElMessage.success('采购单已恢复');
    await loadData();
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error(error instanceof Error ? error.message : '恢复失败');
    }
  }
}

async function openCreate() {
  showCreateDialog.value = true;
  try {
    if (suppliersList.value.length === 0) {
      const sRes = await listSuppliers({ page: 1, pageSize: 100, isActive: true });
      suppliersList.value = sRes.items;
    }
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : '加载采购选项失败');
  }
}

function addItemRow() {
  createForm.value.items.push({
    productId: undefined,
    orderedQuantity: 1,
    unitPriceText: '',
    remark: '',
  });
}

const quickCreateOpen = ref(false);
const quickCreateRow = ref(0);
const quickSupplierOpen = ref(false);

function onSupplierCreated(supplier: SupplierPublic) {
  if (!suppliersList.value.some((s) => s.id === supplier.id)) {
    suppliersList.value.push({ id: supplier.id, name: supplier.name });
  }
  createForm.value.supplierId = supplier.id;
  if (supplier.defaultCurrency) {
    createForm.value.currency = supplier.defaultCurrency as CurrencyCode;
  }
}

function openQuickCreate(index: number) {
  quickCreateRow.value = index;
  quickCreateOpen.value = true;
}

function onProductCreated(product: ProductPublic) {
  const row = createForm.value.items[quickCreateRow.value];
  if (row) {
    row.productId = product.id;
  }
}

function removeItemRow(index: number) {
  if (createForm.value.items.length > 1) {
    createForm.value.items.splice(index, 1);
  }
}

async function submitCreate() {
  if (!createForm.value.supplierId) {
    ElMessage.warning('请选择供应商');
    return;
  }
  for (const it of createForm.value.items) {
    if (!it.productId || !it.orderedQuantity) {
      ElMessage.warning('请完整填写明细产品和数量');
      return;
    }
    if (!it.unitPriceText.trim() || Number(it.unitPriceText.trim()) <= 0) {
      ElMessage.warning('每项采购单价必填且必须大于 0');
      return;
    }
  }

  submitting.value = true;
  try {
    const fxRate = createForm.value.currency === 'CNY'
      ? 100_000_000
      : (createForm.value.fxRateText?.trim()
          ? parseExchangeRate(createForm.value.fxRateText.trim())
          : 100_000_000);
    const otherCostCents = createForm.value.otherCostText?.trim()
      ? Math.round(parseFloat(createForm.value.otherCostText.trim()) * 100)
      : undefined;
    const res = await createPurchaseOrder({
      supplierId: createForm.value.supplierId,
      currency: createForm.value.currency,
      fxRate,
      otherCostCents,
      isDirectShip: false,
      expectedDeliveryDate: createForm.value.expectedDeliveryDate || undefined,
      remark: createForm.value.remark || undefined,
      items: createForm.value.items.map((it) => ({
        productId: it.productId!,
        orderedQuantity: it.orderedQuantity,
        unitPriceCents: parseCurrencyAmount(it.unitPriceText, createForm.value.currency),
        currency: createForm.value.currency,
        fxRate,
        remark: it.remark || undefined,
      })),
    });
    ElMessage.success('采购单创建成功');
    showCreateDialog.value = false;
    router.push(`/purchase-orders/${res.id}`);
  } catch (err: any) {
    ElMessage.error(err.message || '创建采购单失败');
  } finally {
    submitting.value = false;
  }
}

onMounted(() => {
  loadData();
});

const tableViewActive = ref(false);
function requestTableRows(requestedPage: number, requestedSize: number) {
  return listPurchaseOrders({
    page: requestedPage,
    pageSize: requestedSize,
    q: searchQuery.value || undefined,
    status: (statusFilter.value as any) || undefined,
    includeArchived: includeArchived.value || undefined,
  });
}
async function loadTablePage(page: number) {
  return tablePage(await requestTableRows(page, TABLE_FETCH_SIZE));
}
</script>

<template>
  <div class="purchase-page">
    <div class="header-section">
      <div>
        <h2 class="title">采购管理</h2>
        <p class="subtitle">管理设备与物料采购订单与分批收货</p>
      </div>
      <div v-if="authStore.canEdit('procurement')">
        <el-button type="primary" @click="openCreate">新建采购单</el-button>
      </div>
    </div>

    <!-- 筛选 -->
    <div class="filters">
      <el-input
        v-model="searchQuery"
        placeholder="搜索采购单号/供应商"
        clearable
        style="width: 260px"
        @change="applyFilters"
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
          v-for="(label, val) in PURCHASE_ORDER_STATUS_LABELS"
          :key="val"
          :label="label"
          :value="val"
        />
      </el-select>
      <el-checkbox v-model="includeArchived" @change="applyFilters">含已归档</el-checkbox>
      <el-button @click="applyFilters">查询</el-button>
      <ListColumnSettingPopover
        :all-columns="poColsAll"
        :is-saving-system="isPoSavingSystem"
        @save-personal="savePoPersonal"
        @reset-default="resetPoDefault"
        @save-system="savePoSystem"
      />
    </div>

    <!-- 表格 -->
    <ListTable
      table-id="purchase-order-list"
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
      <template v-for="col in poColsDisplay" :key="col.key">
        <ListTableColumn
          v-if="col.key === 'order_no'"
          prop="order_no"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 140"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">
            <router-link :to="`/purchase-orders/${row.id}`" class="link">
              {{ row.order_no }}
            </router-link>
          </template>
        </ListTableColumn>
        <ListTableColumn
          v-else-if="col.key === 'supplier_name'"
          prop="supplier_name"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 160"
          :resize-min-width="col.minWidth"
        />
        <ListTableColumn
          v-else-if="col.key === 'product_brands'"
          prop="product_brands"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 140"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">
            {{ row.product_brands || '-' }}
          </template>
        </ListTableColumn>
        <ListTableColumn
          field="status"
          :value="(row) => row.archived_at ? '已归档' : PURCHASE_ORDER_STATUS_LABELS[row.status] || row.status"
          v-else-if="col.key === 'status'"
          :label="col.title"
          :width="col.width || 100"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">
            <el-tag v-if="row.archived_at" type="info" size="small">已归档</el-tag>
            <el-tag
              v-else
              :type="
                row.status === 'closed'
                  ? 'success'
                  : row.status === 'ordered'
                    ? 'primary'
                    : row.status === 'cancelled'
                      ? 'info'
                      : 'warning'
              "
              size="small"
            >
              {{ PURCHASE_ORDER_STATUS_LABELS[row.status] || row.status }}
            </el-tag>
          </template>
        </ListTableColumn>
        <ListTableColumn
          field="amount"
          :value="(row) => inYuan(row.total_amount_cents)"
          :sort-value="(row) => row.fx_rate ? Number(convertCurrency(row.total_amount_cents, row.fx_rate)) : row.total_amount_cents"
          v-else-if="col.key === 'amount'"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 150"
          :resize-min-width="col.minWidth"
          align="right"
        >
          <template #default="{ row }">
            <div>
              <span class="mono">
                {{ row.currency && row.total_amount_cents !== undefined
                  ? formatCurrencyAmount(row.total_amount_cents, row.currency as CurrencyCode)
                  : '-' }}
              </span>
              <div v-if="row.currency !== 'CNY'" style="font-size: 12px; margin-top: 2px">
                <span v-if="row.fx_rate && row.fx_rate !== 100_000_000 && row.total_amount_cents !== undefined" style="color: var(--rd-success-ink)" class="mono">
                  折合: ¥{{ (Number(convertCurrency(row.total_amount_cents, row.fx_rate)) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}
                </span>
                <span v-else style="color: var(--rd-warning-ink)">待到货核算</span>
              </div>
            </div>
          </template>
        </ListTableColumn>
        <ListTableColumn
          field="other_cost"
          :value="(row) => (row.other_cost_cents ?? 0) / 100"
          v-else-if="col.key === 'other_cost'"
          :label="col.title"
          :width="col.width || 120"
          :resize-min-width="col.minWidth"
          align="right"
        >
          <template #default="{ row }">
            <span class="mono">¥{{ ((row.other_cost_cents ?? 0) / 100).toFixed(2) }}</span>
          </template>
        </ListTableColumn>
        <ListTableColumn
          v-else-if="col.key === 'owner_name'"
          prop="owner_name"
          :label="col.title"
          :width="col.width || 110"
          :resize-min-width="col.minWidth"
        />
        <ListTableColumn
          column-type="date"
          v-else-if="col.key === 'order_date'"
          prop="order_date"
          :label="col.title"
          :width="col.width || 110"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">{{ row.order_date || '-' }}</template>
        </ListTableColumn>
        <ListTableColumn
          column-type="date"
          v-else-if="col.key === 'expected_delivery_date'"
          prop="expected_delivery_date"
          :label="col.title"
          :width="col.width || 110"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">{{ row.expected_delivery_date || '-' }}</template>
        </ListTableColumn>
        <ListTableColumn
          v-else-if="col.key === 'remark'"
          prop="remark"
          :label="col.title"
          :width="col.draggedWidth"
          :min-width="col.width || 140"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">{{ row.remark || '-' }}</template>
        </ListTableColumn>
        <ListTableColumn
          column-type="date"
          v-else-if="col.key === 'created_at'"
          prop="created_at"
          :label="col.title"
          :width="col.width || 160"
          :resize-min-width="col.minWidth"
        >
          <template #default="{ row }">{{ row.created_at.slice(0, 16) }}</template>
        </ListTableColumn>
      </template>
      <el-table-column v-if="authStore.canEdit('procurement') || authStore.canArchive('procurement')" label="操作" width="130" fixed="right">
        <template #default="{ row }">
          <template v-if="row.archived_at">
            <el-button
              v-if="authStore.canArchive('procurement')"
              link
              type="success"
              @click="handleRestore(row)"
            >
              恢复
            </el-button>
          </template>
          <template v-else>
            <el-button
              v-if="row.status !== 'cancelled' && authStore.canEdit('procurement')"
              link
              type="primary"
              @click="openEditFromList(row)"
            >
              修改
            </el-button>
            <el-button
              v-if="authStore.canArchive('procurement')"
              link
              type="danger"
              @click="handleArchive(row)"
            >
              归档
            </el-button>
          </template>
        </template>
      </el-table-column>
    <RelatedQueryColumn entity-type="purchase_order" />
    </ListTable>

    <!-- 分页 -->
    <div class="pagination">
      <el-pagination
        v-if="!tableViewActive"
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        layout="total, prev, pager, next"
        @current-change="onPageChange"
      />
    </div>

    <!-- 新建采购单弹窗 -->
    <el-dialog v-model="showCreateDialog" title="新建采购单" width="720px">
      <el-form label-width="100px">
        <el-form-item label="供应商" required>
          <div style="display: flex; gap: 8px; width: 100%">
            <el-select
              v-model="createForm.supplierId"
              placeholder="请选择供应商"
              filterable
              style="flex: 1"
            >
              <el-option
                v-for="s in suppliersList"
                :key="s.id"
                :label="s.name"
                :value="s.id"
              />
            </el-select>
            <el-button link type="primary" @click="quickSupplierOpen = true">新建</el-button>
          </div>
        </el-form-item>
        <el-form-item label="采购币种">
          <el-select v-model="createForm.currency" style="width: 140px">
            <el-option
              v-for="currency in SUPPORTED_CURRENCIES"
              :key="currency"
              :label="`${currency} ${CURRENCY_CONFIG[currency].name}`"
              :value="currency"
            />
          </el-select>
        </el-form-item>
        <el-form-item v-if="createForm.currency !== 'CNY'" label="对人民币汇率">
          <div style="display: flex; flex-direction: column; gap: 4px">
            <el-input
              v-model="createForm.fxRateText"
              inputmode="decimal"
              placeholder="选填，例如 7.12345678"
              style="width: 200px"
            />
            <span style="font-size: 12px; color: var(--rd-muted)">选填；进口设备可留空，等设备到货后再修改核算</span>
          </div>
        </el-form-item>
        <el-form-item label="预计交期">
          <el-date-picker
            v-model="createForm.expectedDeliveryDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择预计到货日期"
          />
        </el-form-item>
        <el-form-item label="其他杂费(元)">
          <div style="display: flex; flex-direction: column; gap: 4px">
            <el-input
              v-model="createForm.otherCostText"
              inputmode="decimal"
              placeholder="运费/关税/其他杂费（人民币），入库时按明细货值分摊"
              style="width: 240px"
            />
            <span style="font-size: 12px; color: var(--rd-muted)">选填；入库时系统自动按各行金额比例分摊至单台/单件到岸成本</span>
          </div>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="createForm.remark" type="textarea" :rows="2" placeholder="选填" />
        </el-form-item>

        <div class="items-header">
          <span style="font-weight: 600">采购明细</span>
          <el-button type="primary" link size="small" @click="addItemRow">+ 添加产品</el-button>
        </div>

        <div v-for="(it, idx) in createForm.items" :key="idx" class="item-row">
          <ProductPicker v-model="it.productId" :supplier-id="createForm.supplierId" style="flex:2" />
          <el-button link type="primary" @click="openQuickCreate(idx)">新建</el-button>
          <el-input-number
            v-model="it.orderedQuantity"
            inputmode="numeric"
            :min="1"
            placeholder="数量"
            style="width: 100px"
          />
          <el-input
            v-model="it.unitPriceText"
            inputmode="decimal"
            :placeholder="`${createForm.currency} 单价（必填）`"
            style="width: 130px"
          />
          <el-button
            type="danger"
            link
            :disabled="createForm.items.length === 1"
            @click="removeItemRow(idx)"
          >
            删除
          </el-button>
        </div>
      </el-form>

      <template #footer>
        <el-button @click="showCreateDialog = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitCreate">保存草稿</el-button>
      </template>
    </el-dialog>

    <ProductQuickCreateDialog
      v-model="quickCreateOpen"
      context="采购产品"
      :supplier-id="createForm.supplierId"
      :supplier-name="currentSupplierName"
      @created="onProductCreated"
    />

    <SupplierQuickCreateDialog
      v-model="quickSupplierOpen"
      context="新建采购单"
      @created="onSupplierCreated"
    />

    <PurchaseOrderEditDialog
      v-model="showEditDialog"
      :order-data="editingOrderData"
      @saved="loadData"
    />
  </div>
</template>

<style scoped>
.purchase-page {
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
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
}
.subtitle {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--rd-muted);
}
.pagination {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
}
.link {
  color: var(--rd-accent-strong);
  text-decoration: none;
  font-weight: 500;
}
.link:hover {
  text-decoration: underline;
}
.mono {
  font-family: var(--rd-mono);
}
.items-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 16px 0 8px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--rd-line);
  flex-wrap: wrap;
  gap: 12px;
}
.item-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}
</style>
