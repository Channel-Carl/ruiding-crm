<script setup lang="ts">
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import { ref, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  getPurchaseOrder,
  orderPurchaseOrder,
  cancelPurchaseOrder,
  createGoodsReceipt,
  confirmGoodsReceipt,
  reverseGoodsReceipt,
  archivePurchaseOrder,
  restorePurchaseOrder,
  type PurchaseOrderDetailData,
} from '../../api/procurement';
import {
  CURRENCY_CONFIG,
  PURCHASE_ORDER_STATUS_LABELS,
  GOODS_RECEIPT_STATUS_LABELS,
  beijingToday,
  convertCurrency,
  formatCurrencyAmount,
  type CurrencyCode,
} from '@ruiding/shared';
import { formatApiError } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import PurchaseOrderEditDialog from './PurchaseOrderEditDialog.vue';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const poId = computed(() => Number(route.params.id));

const loading = ref(false);
const data = ref<PurchaseOrderDetailData | null>(null);
const showEditDialog = ref(false);
const loadError = ref('');
const refreshing = ref(false);
const refreshError = ref('');
let detailRequestId = 0;

const isArchived = computed(() => Boolean(data.value?.order.archived_at));

function openEditDialog() {
  showEditDialog.value = true;
}

const orderRmbTotal = computed(() => {
  if (!data.value) return null;
  if (data.value.order.currency === 'CNY') {
    return data.value.order.total_amount_cents ?? 0;
  }
  let sum = 0n;
  let hasAnySettled = false;
  for (const it of data.value.items) {
    if (it.fx_rate && it.fx_rate !== 100_000_000 && it.total_price_cents !== undefined) {
      sum += convertCurrency(it.total_price_cents, it.fx_rate);
      hasAnySettled = true;
    }
  }
  return hasAnySettled ? Number(sum) : null;
});

function itemRmbUnitPrice(it: PurchaseOrderDetailData['items'][number]): string {
  if (it.fx_rate && it.fx_rate !== 100_000_000 && it.unit_price_cents !== undefined) {
    const rmb = Number(convertCurrency(it.unit_price_cents, it.fx_rate)) / 100;
    return `¥${rmb.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return '待到货核算';
}

function itemRmbTotalPrice(it: PurchaseOrderDetailData['items'][number]): string {
  if (it.fx_rate && it.fx_rate !== 100_000_000 && it.total_price_cents !== undefined) {
    const rmb = Number(convertCurrency(it.total_price_cents, it.fx_rate)) / 100;
    return `¥${rmb.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return '待到货核算';
}

// 收货登记弹窗
const showReceiptDialog = ref(false);
const receiptSubmitting = ref(false);
const receiptIdempotencyKey = ref('');
const receiptDate = ref(beijingToday());
const receiptItems = ref<Array<{
  purchaseOrderItemId: number;
  productName: string;
  brand: string;
  model: string;
  inventoryMode: string;
  orderedQuantity: number;
  receivedQuantity: number;
  receivingQuantity: number;
  qualityStatus: 'qualified' | 'pending_inspection' | 'unqualified';
  serialNos: string[];
  batchNo: string;
}>>([]);

async function loadData() {
  const id = poId.value;
  const token = ++detailRequestId;
  loading.value = true;
  loadError.value = '';
  refreshError.value = '';
  try {
    const res = await getPurchaseOrder(id);
    if (token !== detailRequestId || poId.value !== id) return;
    data.value = res;
  } catch (error) {
    if (token !== detailRequestId || poId.value !== id) return;
    data.value = null;
    loadError.value = formatApiError(error, '加载采购单详情失败');
  } finally {
    if (token === detailRequestId) loading.value = false;
  }
}

async function refreshDetail(expectedId = poId.value) {
  if (!expectedId || poId.value !== expectedId) return;
  const token = ++detailRequestId;
  refreshing.value = true;
  refreshError.value = '';
  try {
    const res = await getPurchaseOrder(expectedId);
    if (token !== detailRequestId || poId.value !== expectedId) return;
    data.value = res;
  } catch (error) {
    if (token !== detailRequestId || poId.value !== expectedId) return;
    refreshError.value = formatApiError(error, '采购单信息刷新失败');
  } finally {
    if (token === detailRequestId) refreshing.value = false;
  }
}

function loadPage() {
  data.value = null;
  loadError.value = '';
  refreshError.value = '';
  refreshing.value = false;
  showEditDialog.value = false;
  showReceiptDialog.value = false;
  void loadData();
}

watch(poId, loadPage, { immediate: true });

async function handleOrder() {
  if (!data.value) return;
  const id = data.value.order.id;
  const rowVersion = data.value.order.row_version;
  try {
    await ElMessageBox.confirm('确认向供应商正式下单吗？下单后将锁定采购明细并开放收货。', '提示', {
      type: 'info',
    });
    await orderPurchaseOrder(id, {
      orderDate: beijingToday(),
      rowVersion,
    });
    ElMessage.success('已确认下单');
    void refreshDetail(id);
  } catch (err: any) {
    if (err !== 'cancel') ElMessage.error(err.message || '下单失败');
  }
}

async function handleCancel() {
  if (!data.value) return;
  const id = data.value.order.id;
  const rowVersion = data.value.order.row_version;
  try {
    const { value: reason } = await ElMessageBox.prompt('请输入取消原因：', '取消采购单', {
      inputPattern: /\S+/,
      inputErrorMessage: '取消原因不能为空',
    });
    await cancelPurchaseOrder(id, {
      reason,
      rowVersion,
    });
    ElMessage.success('采购单已取消');
    void refreshDetail(id);
  } catch (err: any) {
    if (err !== 'cancel') ElMessage.error(err.message || '取消失败');
  }
}

async function handleArchive() {
  if (!data.value) return;
  const id = data.value.order.id;
  const rowVersion = data.value.order.row_version;
  const orderNo = data.value.order.order_no;
  try {
    await ElMessageBox.confirm(
      `归档采购单「${orderNo}」后，该采购单将转为已归档，历史明细与收货记录依然保留。确认归档？`,
      '归档采购单确认',
      { type: 'warning', confirmButtonText: '确认归档', confirmButtonClass: 'el-button--danger' },
    );
    const updated = await archivePurchaseOrder(id, rowVersion);
    if (data.value?.order.id === id) data.value = updated;
    ElMessage.success('采购单已归档');
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error(error instanceof Error ? error.message : '归档失败');
    }
  }
}

async function handleRestore() {
  if (!data.value) return;
  const id = data.value.order.id;
  const rowVersion = data.value.order.row_version;
  const orderNo = data.value.order.order_no;
  try {
    const { value: reason } = await ElMessageBox.prompt(
      '请输入恢复原因（选填）：',
      `恢复采购单「${orderNo}」`,
      { confirmButtonText: '确认恢复', cancelButtonText: '取消' },
    );
    const updated = await restorePurchaseOrder(id, rowVersion, reason?.trim() || undefined);
    if (data.value?.order.id === id) data.value = updated;
    ElMessage.success('采购单已恢复');
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error(error instanceof Error ? error.message : '恢复失败');
    }
  }
}


function openReceiptDialog() {
  if (!data.value) return;
  receiptItems.value = data.value.items.map((it) => ({
    purchaseOrderItemId: it.id,
    productName: it.product_name,
    brand: it.product_brand,
    model: it.product_model,
    inventoryMode: it.inventory_mode,
    orderedQuantity: it.ordered_quantity,
    receivedQuantity: it.received_quantity,
    receivingQuantity: Math.max(0, it.ordered_quantity - it.cancelled_quantity - it.received_quantity),
    qualityStatus: 'qualified' as const,
    serialNos: Array.from(
      { length: Math.max(0, it.ordered_quantity - it.cancelled_quantity - it.received_quantity) },
      () => '',
    ),
    batchNo: '',
  })).filter((it) => it.receivingQuantity > 0);

  if (receiptItems.value.length === 0) {
    ElMessage.info('所有明细已全部收齐');
    return;
  }

  if (!receiptIdempotencyKey.value) receiptIdempotencyKey.value = crypto.randomUUID();
  showReceiptDialog.value = true;
}

function syncSerialRows(item: typeof receiptItems.value[number]) {
  if (item.inventoryMode !== 'serial') return;

  const targetLength = Math.max(0, item.receivingQuantity);
  if (item.serialNos.length > targetLength) {
    item.serialNos.splice(targetLength);
  } else {
    item.serialNos.push(...Array.from({ length: targetLength - item.serialNos.length }, () => ''));
  }
}

function addSerialRow(item: typeof receiptItems.value[number]) {
  const remainingQuantity = item.orderedQuantity - item.receivedQuantity;
  if (item.receivingQuantity >= remainingQuantity) return;

  item.receivingQuantity += 1;
  syncSerialRows(item);
}

function removeSerialRow(item: typeof receiptItems.value[number], index: number) {
  item.serialNos.splice(index, 1);
  item.receivingQuantity -= 1;
}

function money(amount: number | undefined, currency = data.value?.order.currency): string {
  if (amount === undefined || !currency) return '-';
  return formatCurrencyAmount(amount, currency as CurrencyCode);
}

const pendingActionKeys = new Map<string, string>();

function actionKey(action: string, entityId: number): string {
  const mapKey = `${action}:${entityId}`;
  const existing = pendingActionKeys.get(mapKey);
  if (existing) return existing;
  const created = crypto.randomUUID();
  pendingActionKeys.set(mapKey, created);
  return created;
}


async function handleReverseReceipt(row: PurchaseOrderDetailData['goodsReceipts'][number]) {
  try {
    const { value: reason } = await ElMessageBox.prompt('仅无下游依赖的收货可冲销。请输入冲销原因：', '冲销收货', {
      inputPattern: /\S+/,
      inputErrorMessage: '冲销原因不能为空',
      type: 'warning',
    });
    await reverseGoodsReceipt(row.id, {
      reason,
      rowVersion: row.row_version,
      idempotencyKey: actionKey('reverse-receipt', row.id),
    });
    pendingActionKeys.delete(`reverse-receipt:${row.id}`);
    ElMessage.success('收货已冲销');
    void refreshDetail();
  } catch (err: any) {
    if (err !== 'cancel') ElMessage.error(err.message || '冲销收货失败');
  }
}

function goToInventoryItem(id: number) {
  if (authStore.canView('inventory')) {
    router.push(`/inventory/items/${id}`);
  }
}

function goToInventoryBatch(batchNo: string) {
  if (authStore.canView('inventory')) {
    router.push({ path: '/inventory', query: { tab: 'batch', q: batchNo } });
  }
}

const expandedSerialRows = ref<Record<number, boolean>>({});
const expandedBatchRows = ref<Record<number, boolean>>({});
const expandedReceiptSerials = ref<Record<number, boolean>>({});

function toggleSerialExpand(id: number) {
  expandedSerialRows.value[id] = !expandedSerialRows.value[id];
}

function toggleBatchExpand(id: number) {
  expandedBatchRows.value[id] = !expandedBatchRows.value[id];
}

function toggleReceiptSerialExpand(id: number) {
  expandedReceiptSerials.value[id] = !expandedReceiptSerials.value[id];
}

async function submitReceipt() {
  const activeItems = receiptItems.value.filter((it) => it.receivingQuantity > 0);
  if (activeItems.length === 0) {
    ElMessage.warning('请至少指定一项收货数量大于0');
    return;
  }

  // 验证序列号
  for (const it of activeItems) {
    if (it.inventoryMode === 'serial') {
      const serials = it.serialNos.map((serialNo) => serialNo.trim()).filter(Boolean);
      if (serials.length !== it.receivingQuantity) {
        ElMessage.warning(`请补全 ${it.model} 的 ${it.receivingQuantity} 个设备序列号`);
        return;
      }
    }
  }

  const id = poId.value;
  receiptSubmitting.value = true;
  try {
    const createRes = await createGoodsReceipt({
      purchaseOrderId: id,
      receiptDate: receiptDate.value,
      idempotencyKey: receiptIdempotencyKey.value || (receiptIdempotencyKey.value = crypto.randomUUID()),
      items: activeItems.map((it) => ({
        purchaseOrderItemId: it.purchaseOrderItemId,
        quantity: it.receivingQuantity,
        qualityStatus: it.qualityStatus,
        inventoryMode: it.inventoryMode as 'serial' | 'batch',
      })),
    });

    // 立即确认收货并生成实物库存
    const confirmPayload = activeItems.map((it) => ({
      purchaseOrderItemId: it.purchaseOrderItemId,
      serialNos:
        it.inventoryMode === 'serial'
          ? it.serialNos.map((serialNo) => serialNo.trim()).filter(Boolean)
          : undefined,
      batchNo: it.inventoryMode === 'batch' ? it.batchNo.trim() || undefined : undefined,
    }));

    await confirmGoodsReceipt(createRes.id, confirmPayload);

    ElMessage.success('收货确认成功，已自动转入公司库存并记录流水！');
    receiptIdempotencyKey.value = '';
    showReceiptDialog.value = false;
    void refreshDetail(id);
  } catch (err: any) {
    ElMessage.error(err.message || '收货失败');
  } finally {
    receiptSubmitting.value = false;
  }
}
</script>

<template>
  <div v-loading="loading" class="detail-page">
    <div v-if="loadError" class="detail-load-error">
      <el-alert :title="loadError" type="error" :closable="false" show-icon />
      <el-button @click="loadData">重新加载</el-button>
    </div>
    <el-alert
      v-else-if="refreshError"
      :title="refreshError"
      type="warning"
      :closable="false"
      show-icon
      style="margin-bottom: 12px"
    >
      <el-button link type="primary" @click="refreshDetail()">重试刷新</el-button>
    </el-alert>
    <div v-if="data" class="header-card">
      <div class="header-top">
        <div>
          <div class="breadcrumb">
            <router-link to="/purchase-orders">采购管理</router-link> /
            <span>{{ data.order.order_no }}</span>
          </div>
          <h2 class="order-no">{{ data.order.order_no }}</h2>
        </div>
        <div class="actions">
          <template v-if="isArchived">
            <el-button
              v-if="authStore.canArchive('procurement')"
              type="success"
              @click="handleRestore"
            >
              恢复采购单
            </el-button>
          </template>
          <template v-else>
            <el-button
              v-if="data.order.status !== 'cancelled' && authStore.canEdit('procurement')"
              @click="openEditDialog"
            >
              修改
            </el-button>
            <el-button
              v-if="data.order.status === 'draft' && authStore.canEdit('procurement')"
              type="primary"
              @click="handleOrder"
            >
              确认下单
            </el-button>
            <el-button
              v-if="data.order.status === 'ordered' && authStore.canEdit('procurement')"
              type="success"
              @click="openReceiptDialog"
            >
              收货登记
            </el-button>
            <el-button
              v-if="['draft', 'ordered'].includes(data.order.status) && authStore.canEdit('procurement')"
              type="danger"
              plain
              @click="handleCancel"
            >
              取消订单
            </el-button>
            <el-button
              v-if="authStore.canArchive('procurement')"
              type="danger"
              plain
              @click="handleArchive"
            >
              归档
            </el-button>
          </template>
        </div>
      </div>

      <div class="meta-grid">
        <div class="meta-item">
          <span class="label">供应商：</span>
          <span class="val">{{ data.order.supplier_name }}</span>
        </div>
        <div class="meta-item">
          <span class="label">状态：</span>
          <el-tag v-if="isArchived" type="info" size="small">已归档</el-tag>
          <el-tag v-else size="small">
            {{ PURCHASE_ORDER_STATUS_LABELS[data.order.status] || data.order.status }}
          </el-tag>
        </div>
        <div class="meta-item">
          <span class="label">采购币种：</span>
          <span class="val">
            {{ data.order.currency }}
            <span v-if="data.order.currency" style="color: var(--rd-muted); font-size: 12px">
              ({{ CURRENCY_CONFIG[data.order.currency as CurrencyCode]?.name || '' }})
            </span>
          </span>
        </div>
        <div class="meta-item">
          <span class="label">采购金额：</span>
          <span class="val mono">
            {{ money(data.order.total_amount_cents, data.order.currency) }}
          </span>
        </div>
        <div v-if="data.order.currency !== 'CNY'" class="meta-item">
          <span class="label">核算人民币：</span>
          <span v-if="orderRmbTotal !== null" class="val mono rmb-highlight">
            ¥{{ (orderRmbTotal / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}
          </span>
          <el-tag v-else size="small" type="warning">待到货核算</el-tag>
        </div>
        <div v-if="data.order.other_cost_cents" class="meta-item">
          <span class="label">其他杂费：</span>
          <span class="val mono" style="color: var(--rd-ink)">
            ¥{{ (data.order.other_cost_cents / 100).toFixed(2) }}
          </span>
        </div>
        <div class="meta-item">
          <span class="label">负责人：</span>
          <span class="val">{{ data.order.owner_name }}</span>
        </div>
        <div class="meta-item">
          <span class="label">下单日期：</span>
          <span class="val">{{ data.order.order_date || '-' }}</span>
        </div>
        <div class="meta-item">
          <span class="label">预计交期：</span>
          <span class="val">{{ data.order.expected_delivery_date || '-' }}</span>
        </div>
        <div class="meta-item meta-item--full">
          <span class="label">备注：</span>
          <span class="val">{{ data.order.remark || '-' }}</span>
        </div>
      </div>
    </div>

    <!-- 明细表格 -->
    <div v-if="data" class="content-section">
      <h3 class="section-title">采购明细</h3>
      <el-table :data="data.items" border stripe style="width: 100%">
        <el-table-column label="产品" min-width="240">
          <template #default="{ row }">
            <div>
              <strong>{{ row.product_brand }} {{ row.product_model }}</strong>
              <span v-if="row.product_name" style="font-size: 12px; color: var(--rd-muted); margin-left: 6px">({{ row.product_name }})</span>
            </div>
            <!-- 第二行：序列号（大于两个可折叠） -->
            <div
              v-if="row.inventory_mode === 'serial' && row.serials && row.serials.length > 0"
              class="product-serial-row"
            >
              <span class="serial-lbl">SN:</span>
              <div class="serial-tag-list">
                <el-tag
                  v-for="s in (expandedSerialRows[row.id] ? row.serials : row.serials.slice(0, 2))"
                  :key="s.id"
                  size="small"
                  type="primary"
                  :class="{ 'clickable-serial-tag': authStore.canView('inventory') }"
                  @click.stop="goToInventoryItem(s.id)"
                >
                  {{ s.serial_no }}
                </el-tag>
                <el-button
                  v-if="row.serials.length > 2"
                  link
                  type="primary"
                  size="small"
                  class="expand-btn"
                  @click.stop="toggleSerialExpand(row.id)"
                >
                  {{ expandedSerialRows[row.id] ? '收起' : `+${row.serials.length - 2} 展开` }}
                </el-button>
              </div>
            </div>
            <!-- 第二行：批次（大于两个可折叠） -->
            <div
              v-else-if="row.inventory_mode === 'batch' && row.batches && row.batches.length > 0"
              class="product-serial-row"
            >
              <span class="serial-lbl">批次:</span>
              <div class="serial-tag-list">
                <el-tag
                  v-for="b in (expandedBatchRows[row.id] ? row.batches : row.batches.slice(0, 2))"
                  :key="b.id"
                  size="small"
                  type="info"
                  :class="{ 'clickable-serial-tag': authStore.canView('inventory') }"
                  @click.stop="goToInventoryBatch(b.batch_no)"
                >
                  {{ b.batch_no }}
                </el-tag>
                <el-button
                  v-if="row.batches.length > 2"
                  link
                  type="primary"
                  size="small"
                  class="expand-btn"
                  @click.stop="toggleBatchExpand(row.id)"
                >
                  {{ expandedBatchRows[row.id] ? '收起' : `+${row.batches.length - 2} 展开` }}
                </el-button>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="库存模式" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="row.inventory_mode === 'serial' ? 'primary' : 'info'">
              {{ row.inventory_mode === 'serial' ? '序列号(单台)' : '数量批次' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="ordered_quantity" label="采购数量" width="100" align="right" />
        <el-table-column prop="received_quantity" label="已收数量" width="100" align="right">
          <template #default="{ row }">
            <span :style="{ color: row.received_quantity >= row.ordered_quantity ? 'var(--rd-success-ink)' : 'var(--rd-warning-ink)', fontWeight: 'bold' }">
              {{ row.received_quantity }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="未收数量" width="100" align="right">
          <template #default="{ row }">
            {{ Math.max(0, row.ordered_quantity - row.cancelled_quantity - row.received_quantity) }}
          </template>
        </el-table-column>
        <el-table-column label="单价" width="120" align="right">
          <template #default="{ row }">
            <span class="mono">{{ money(row.unit_price_cents, row.currency) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="行小计" width="130" align="right">
          <template #default="{ row }">
            <span class="mono">{{ money(row.total_price_cents, row.currency) }}</span>
          </template>
        </el-table-column>
        <el-table-column
          v-if="data.order.currency !== 'CNY'"
          label="核算人民币单价"
          width="140"
          align="right"
        >
          <template #default="{ row }">
            <span :class="row.fx_rate && row.fx_rate !== 100_000_000 ? 'mono rmb-text' : 'pending-text'">
              {{ itemRmbUnitPrice(row) }}
            </span>
          </template>
        </el-table-column>
        <el-table-column
          v-if="data.order.currency !== 'CNY'"
          label="核算人民币小计"
          width="140"
          align="right"
        >
          <template #default="{ row }">
            <span :class="row.fx_rate && row.fx_rate !== 100_000_000 ? 'mono rmb-text' : 'pending-text'">
              {{ itemRmbTotalPrice(row) }}
            </span>
          </template>
        </el-table-column>
        <el-table-column
          v-if="data.order.other_cost_cents"
          label="到岸单价(含杂费)"
          width="140"
          align="right"
        >
          <template #default="{ row }">
            <span v-if="row.landed_unit_cost_cents !== undefined" class="mono" style="color: var(--rd-ink); font-weight: 600">
              ¥{{ (row.landed_unit_cost_cents / 100).toFixed(2) }}
            </span>
            <span v-else class="mono">-</span>
          </template>
        </el-table-column>
        <el-table-column prop="remark" label="备注" min-width="140" show-overflow-tooltip>
          <template #default="{ row }">
            {{ row.remark || '-' }}
          </template>
        </el-table-column>
      <RelatedQueryColumn entity-type="purchase_order_item" />
      </el-table>
    </div>

    <!-- 收货历史 -->
    <div v-if="data && data.goodsReceipts.length > 0" class="content-section">
      <h3 class="section-title">收货事实记录</h3>
      <el-table :data="data.goodsReceipts" border stripe style="width: 100%">
        <el-table-column prop="receipt_no" label="收货单号" width="150" />
        <el-table-column prop="receipt_date" label="收货日期" width="120" />
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'confirmed' ? 'success' : 'info'">
              {{ GOODS_RECEIPT_STATUS_LABELS[row.status] || row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="received_by_name" label="收货经手人" width="120" />
        <el-table-column label="入库序列号 / 批次" min-width="180">
          <template #default="{ row }">
            <div v-if="row.serials && row.serials.length > 0" class="serial-tag-list">
              <el-tag
                v-for="s in (expandedReceiptSerials[row.id] ? row.serials : row.serials.slice(0, 2))"
                :key="s.id"
                size="small"
                type="success"
                :class="{ 'clickable-serial-tag': authStore.canView('inventory') }"
                @click="goToInventoryItem(s.id)"
              >
                {{ s.serial_no }}
              </el-tag>
              <el-button
                v-if="row.serials.length > 2"
                link
                type="primary"
                size="small"
                class="expand-btn"
                @click.stop="toggleReceiptSerialExpand(row.id)"
              >
                {{ expandedReceiptSerials[row.id] ? '收起' : `+${row.serials.length - 2} 展开` }}
              </el-button>
            </div>
            <div v-else-if="row.batches && row.batches.length > 0" class="serial-tag-list">
              <el-tag
                v-for="b in row.batches"
                :key="b.id"
                size="small"
                type="info"
                :class="{ 'clickable-serial-tag': authStore.canView('inventory') }"
                @click="goToInventoryBatch(b.batch_no)"
              >
                批次: {{ b.batch_no }}
              </el-tag>
            </div>
            <span v-else style="color: var(--rd-muted)">—</span>
          </template>
        </el-table-column>
        <el-table-column prop="remark" label="备注" min-width="150" />
        <el-table-column prop="created_at" label="登记时间" width="160">
          <template #default="{ row }">{{ row.created_at.slice(0, 16) }}</template>
        </el-table-column>
        <el-table-column v-if="authStore.isAdmin" label="操作" width="90" fixed="right">
          <template #default="{ row }">
            <el-button v-if="row.status === 'confirmed'" link type="danger" @click="handleReverseReceipt(row)">冲销</el-button>
          </template>
        </el-table-column>
      <RelatedQueryColumn entity-type="goods_receipt" />
      </el-table>
    </div>

    <!-- 收货确认弹窗 -->
    <el-dialog v-model="showReceiptDialog" title="到货签收与入库录入" width="760px">
      <el-form label-width="100px">
        <el-form-item label="收货日期" required>
          <el-date-picker v-model="receiptDate" type="date" value-format="YYYY-MM-DD" />
        </el-form-item>

        <div v-for="it in receiptItems" :key="it.purchaseOrderItemId" class="receipt-item-box">
          <div class="box-title">
            <strong>{{ it.brand }} {{ it.model }}</strong> ({{ it.productName }}) -
            <span>待收剩余: {{ it.orderedQuantity - it.receivedQuantity }}</span>
          </div>
          <div style="display: flex; gap: 16px; margin-top: 8px">
            <el-form-item label="本次收货" label-width="80px">
              <el-input-number
                v-model="it.receivingQuantity"
                :min="0"
                :max="it.orderedQuantity - it.receivedQuantity"
                @change="syncSerialRows(it)"
              />
            </el-form-item>
            <el-form-item label="质检品质" label-width="80px">
              <el-select v-model="it.qualityStatus" style="width: 120px">
                <el-option label="合格品" value="qualified" />
                <el-option label="待检" value="pending_inspection" />
                <el-option label="不合格" value="unqualified" />
              </el-select>
            </el-form-item>
          </div>

          <div v-if="it.inventoryMode === 'serial' && it.receivingQuantity > 0" style="margin-top: 8px">
            <div class="serial-entry-header">
              <div>
                <div class="serial-entry-title">设备序列号</div>
                <div class="serial-entry-tip">每台设备单独录入；当前 {{ it.receivingQuantity }} 台</div>
              </div>
              <el-button
                text
                type="primary"
                :disabled="it.receivingQuantity >= it.orderedQuantity - it.receivedQuantity"
                @click="addSerialRow(it)"
              >
                + 添加一台
              </el-button>
            </div>
            <div v-for="(_, index) in it.serialNos" :key="index" class="serial-entry-row">
              <span class="serial-entry-index">{{ index + 1 }}</span>
              <el-input
                v-model="it.serialNos[index]"
                :placeholder="`设备 ${index + 1} 的序列号，例如 SN-2026-00${index + 1}`"
              />
              <el-button text type="danger" @click="removeSerialRow(it, index)">删除</el-button>
            </div>
          </div>

          <div v-else-if="it.inventoryMode === 'batch' && it.receivingQuantity > 0" style="margin-top: 8px">
            <el-form-item label="生产批号" label-width="80px">
              <el-input v-model="it.batchNo" placeholder="选填，留空自动生成" />
            </el-form-item>
          </div>
        </div>
      </el-form>

      <template #footer>
        <el-button @click="showReceiptDialog = false">取消</el-button>
        <el-button type="primary" :loading="receiptSubmitting" @click="submitReceipt">
          确认收货并转入公司库存
        </el-button>
      </template>
    </el-dialog>

    <PurchaseOrderEditDialog
      v-model="showEditDialog"
      :order-data="data"
      @saved="loadData"
    />
  </div>
</template>

<style scoped>
.detail-page {
  min-width: 0;
}
.header-card {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 20px;
}
.header-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
  flex-wrap: wrap;
  gap: 12px;
}
.breadcrumb {
  font-size: 13px;
  color: var(--rd-muted);
  margin-bottom: 6px;
}
.breadcrumb a {
  color: var(--rd-accent-strong);
  text-decoration: none;
}
.order-no {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
}
.actions {
  display: flex;
  gap: 8px;
}
.meta-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 24px;
  font-size: 14px;
}
.meta-item {
  min-width: 0;
  overflow-wrap: anywhere;
  display: flex;
  align-items: center;
}
.meta-item--full {
  grid-column: 1 / -1;
  align-items: flex-start;
}
.meta-item--full .val {
  white-space: pre-wrap;
  word-break: break-word;
}
.meta-item .label {
  color: var(--rd-muted);
  flex: 0 0 80px;
}
.meta-item .val {
  color: var(--rd-ink);
  font-weight: 500;
}
.mono {
  font-family: var(--rd-mono);
}
.content-section {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 20px;
}
.section-title {
  margin: 0 0 16px;
  font-size: 16px;
  font-weight: 600;
  color: var(--rd-ink);
}
.receipt-item-box {
  background: var(--rd-surface-subtle);
  border: 1px solid var(--rd-line);
  border-radius: 6px;
  padding: 12px;
  margin-bottom: 12px;
}
.box-title {
  font-size: 14px;
  margin-bottom: 8px;
  color: var(--rd-ink);
}
.serial-entry-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  flex-wrap: wrap;
  gap: 12px;
}
.serial-entry-title {
  font-size: 13px;
  color: var(--rd-ink-soft);
  font-weight: 600;
}
.serial-entry-tip {
  margin-top: 2px;
  font-size: 12px;
  color: var(--rd-muted);
}
.serial-entry-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
.serial-entry-index {
  display: inline-flex;
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #eaf2ff;
  color: var(--rd-accent-strong);
  font-size: 12px;
  font-weight: 600;
}
.rmb-highlight {
  color: var(--rd-success-ink);
  font-weight: 600;
}
.rmb-text {
  color: var(--rd-success-ink);
  font-weight: 500;
}
.pending-text {
  color: var(--rd-warning-ink);
  font-size: 12px;
}
.serial-tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.clickable-serial-tag {
  font-family: var(--rd-mono);
  font-weight: 600;
  cursor: pointer;
}
.clickable-serial-tag:hover {
  opacity: 0.85;
}
.product-serial-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}
.serial-lbl {
  font-size: 11px;
  color: var(--rd-muted);
  font-weight: 600;
  flex-shrink: 0;
}
.expand-btn {
  padding: 0 4px;
  font-size: 11px;
  height: auto;
}
@media (max-width: 900px) {
  .meta-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) {
  .meta-grid { grid-template-columns: minmax(0, 1fr); }
  .header-card, .content-section { padding: 16px; }
}
.actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
</style>
