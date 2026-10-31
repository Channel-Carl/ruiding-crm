<script setup lang="ts">
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  getDeliveryOrder,
  receiveDeliveryOrder,
  cancelDeliveryOrder,
  reverseDeliveryOrder,
  updateDeliveryOrder,
  type DeliveryOrderDetailData,
} from '../../api/delivery';
import { DELIVERY_ORDER_STATUS_LABELS, beijingToday } from '@ruiding/shared';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const canViewCost = computed(() => authStore.isAdmin || authStore.canView('procurement'));
const deliveryId = computed(() => Number(route.params.id));

const loading = ref(false);
const errorMessage = ref('');
const refreshError = ref('');
const data = ref<DeliveryOrderDetailData | null>(null);
let detailToken = 0;

// 签收弹窗
const showReceiveDialog = ref(false);
const showEditDialog = ref(false);
const receiveSubmitting = ref(false);
const receiveIdempotencyKey = ref('');
const receiveForm = ref({
  receiptDate: beijingToday(),
  recipientSignName: '',
  notes: '',
  items: [] as Array<{
    deliveryItemId: number;
    model: string;
    serialNo?: string | null;
    quantity: number;
    unreceived: number;
    receivingQuantity: number;
  }>,
});

async function loadData(background = false) {
  const id = deliveryId.value;
  if (!id) return;
  const token = ++detailToken;
  if (background) {
    refreshError.value = '';
  } else {
    loading.value = true;
    errorMessage.value = '';
    refreshError.value = '';
  }
  try {
    const res = await getDeliveryOrder(id);
    if (token !== detailToken || deliveryId.value !== id) return;
    data.value = res;
  } catch (error: any) {
    if (token !== detailToken) return;
    if (background) {
      refreshError.value = error?.message || '发货记录最新状态刷新失败';
    } else {
      data.value = null;
      errorMessage.value = error?.message || '加载发货记录详情失败';
    }
  } finally {
    if (token === detailToken && !background) loading.value = false;
  }
}

watch(
  () => route.params.id,
  () => {
    data.value = null;
    refreshError.value = '';
    showReceiveDialog.value = false;
    showEditDialog.value = false;
    void loadData();
  },
  { immediate: true },
);

function openReceiveDialog() {
  if (!data.value) return;
  receiveIdempotencyKey.value = crypto.randomUUID();
  receiveForm.value = {
    receiptDate: beijingToday(),
    recipientSignName: data.value.order.recipient_name || '',
    notes: '',
    items: data.value.items.map((it) => {
      const unreceived = Math.max(0, it.quantity - it.received_quantity);
      return {
        deliveryItemId: it.id,
        model: `${it.brand_snapshot || ''} ${it.model_snapshot || ''}`,
        serialNo: it.serial_no,
        quantity: it.quantity,
        unreceived,
        receivingQuantity: unreceived,
      };
    }),
  };
  showReceiveDialog.value = true;
}

async function submitReceive() {
  if (!data.value) return;
  if (!receiveForm.value.receiptDate) {
    ElMessage.warning('请选择签收日期');
    return;
  }
  const activeItems = receiveForm.value.items.filter((it) => it.receivingQuantity > 0);
  if (activeItems.length === 0) {
    ElMessage.warning('请至少输入一项签收数量');
    return;
  }

  receiveSubmitting.value = true;
  try {
    await receiveDeliveryOrder(deliveryId.value, {
      receiptDate: receiveForm.value.receiptDate,
      recipientSignName: receiveForm.value.recipientSignName || undefined,
      notes: receiveForm.value.notes || undefined,
      items: activeItems.map((it) => ({
        deliveryItemId: it.deliveryItemId,
        receivedQuantity: it.receivingQuantity,
      })),
      rowVersion: data.value.order.row_version,
      idempotencyKey: receiveIdempotencyKey.value,
    });
    ElMessage.success('签收成功，已更新设备验收与保修状态！');
    showReceiveDialog.value = false;
    void loadData(true);
  } catch (err: any) {
    ElMessage.error(err.message || '签收失败');
  } finally {
    receiveSubmitting.value = false;
  }
}

async function handleCancel() {
  if (!data.value) return;
  try {
    const { value: reason } = await ElMessageBox.prompt('请输入取消原因：', '取消发货记录', {
      inputPattern: /\S+/,
      inputErrorMessage: '取消原因不能为空',
    });
    await cancelDeliveryOrder(deliveryId.value, {
      reason,
      rowVersion: data.value.order.row_version,
    });
    ElMessage.success('发货记录已取消');
    void loadData(true);
  } catch (err: any) {
    if (err !== 'cancel') ElMessage.error(err.message || '取消失败');
  }
}

async function handleReverse() {
  if (!data.value) return;
  try {
    const { value: reason } = await ElMessageBox.prompt(
      '发货冲销将退回扣减的库存并解绑设备，仅用于发货误录。请输入冲销原因：',
      '发货冲销确认',
      {
        inputPattern: /\S+/,
        inputErrorMessage: '冲销原因不能为空',
        confirmButtonText: '确认冲销',
        cancelButtonText: '放弃',
      },
    );
    await reverseDeliveryOrder(deliveryId.value, {
      reason,
      rowVersion: data.value.order.row_version,
    });
    ElMessage.success('已成功冲销发货并退还库存！');
    void loadData(true);
  } catch (err: any) {
    if (err !== 'cancel') ElMessage.error(err.message || '冲销失败');
  }
}

const editSaving = ref(false);
const editForm = ref({
  shippedDate: '',
  carrierName: '',
  trackingNo: '',
  recipientName: '',
  recipientPhone: '',
  shippingAddress: '',
  remark: '',
});

function openEditDialog() {
  if (!data.value) return;
  const o = data.value.order;
  editForm.value = {
    shippedDate: o.shipped_date || '',
    carrierName: o.carrier_name || '',
    trackingNo: o.tracking_no || '',
    recipientName: o.recipient_name || '',
    recipientPhone: o.recipient_phone || '',
    shippingAddress: o.shipping_address || '',
    remark: o.remark || '',
  };
  showEditDialog.value = true;
}

async function submitEdit() {
  if (!data.value) return;
  editSaving.value = true;
  try {
    const updated = await updateDeliveryOrder(deliveryId.value, {
      shippedDate: editForm.value.shippedDate || undefined,
      carrierName: editForm.value.carrierName.trim() || null,
      trackingNo: editForm.value.trackingNo.trim() || null,
      recipientName: editForm.value.recipientName.trim() || null,
      recipientPhone: editForm.value.recipientPhone.trim() || null,
      shippingAddress: editForm.value.shippingAddress.trim() || null,
      remark: editForm.value.remark.trim() || null,
      rowVersion: data.value.order.row_version,
    });
    data.value.order.row_version = updated.rowVersion;
    ElMessage.success('发货信息已保存');
    showEditDialog.value = false;
    void loadData(true);
  } catch (err: any) {
    ElMessage.error(err.message || '保存发货信息失败');
  } finally {
    editSaving.value = false;
  }
}

</script>

<template>
  <div v-loading="loading" class="detail-page">
    <div v-if="errorMessage" class="page-container">
      <el-alert :title="errorMessage" type="error" :closable="false" show-icon />
      <el-button style="margin-top: 12px" @click="loadData()">重新加载</el-button>
    </div>
    <div v-else-if="data" class="page-container">
      <el-alert
        v-if="refreshError"
        :title="refreshError"
        type="warning"
        :closable="false"
        show-icon
        style="margin-bottom: 12px"
      >
        <el-button link type="primary" @click="loadData(true)">重试刷新</el-button>
      </el-alert>
      <!-- 标头 -->
      <div class="header-card">
        <div class="header-main">
          <div>
            <div class="title-row">
              <h2 class="title">{{ data.order.delivery_no }}</h2>
              <el-tag
                :type="
                  data.order.status === 'delivered'
                    ? 'success'
                    : data.order.status === 'shipped'
                      ? 'primary'
                      : data.order.status === 'reversed' || data.order.status === 'cancelled'
                        ? 'info'
                        : 'warning'
                "
              >
                {{ DELIVERY_ORDER_STATUS_LABELS[data.order.status] || data.order.status }}
              </el-tag>
            </div>
            <p class="subtitle">
              关联合同：
              <router-link :to="`/contracts/${data.order.contract_id}`" class="link">
                {{ data.order.contract_no }}
              </router-link>
              <span v-if="data.order.contract_title" style="margin-left: 8px">
                ({{ data.order.contract_title }})
              </span>
            </p>
          </div>

          <div v-if="authStore.canEdit('delivery')" class="action-buttons">
            <el-button
              v-if="!['cancelled', 'reversed'].includes(data.order.status)"
              plain
              @click="openEditDialog"
            >
              编辑物流信息
            </el-button>
            <el-button
              v-if="data.order.status === 'shipped'"
              type="success"
              @click="openReceiveDialog"
            >
              登记客户签收
            </el-button>
            <el-button
              v-if="authStore.isAdmin && data.order.status === 'shipped'"
              type="danger"
              plain
              @click="handleReverse"
            >
              发货误录冲销
            </el-button>
            <el-button
              v-if="data.order.status === 'draft' || data.order.status === 'ready'"
              type="danger"
              plain
              @click="handleCancel"
            >
              取消发货记录
            </el-button>
          </div>
        </div>

        <!-- 基本信息卡片 -->
        <div class="info-grid">
          <div class="info-item">
            <span class="info-label">发货日期</span>
            <span class="info-val">{{ data.order.shipped_date || '—' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">物流承运商</span>
            <span class="info-val">{{ data.order.carrier_name || '—' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">物流单号</span>
            <span class="info-val" style="font-family: monospace">{{ data.order.tracking_no || '—' }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">收件人</span>
            <span class="info-val">{{ data.order.recipient_name || '—' }} {{ data.order.recipient_phone || '' }}</span>
          </div>
          <div class="info-item span-2">
            <span class="info-label">收件地址</span>
            <span class="info-val">{{ data.order.shipping_address || '—' }}</span>
          </div>
          <div class="info-item span-2">
            <span class="info-label">备注</span>
            <span class="info-val">{{ data.order.remark || '—' }}</span>
          </div>
        </div>

        <!-- 冲销提示 -->
        <div v-if="data.reversal" class="reversal-box">
          <div style="font-weight: 600; color: var(--rd-danger-ink); margin-bottom: 4px">该发货记录已冲销退库</div>
          <div style="font-size: 13px; color: var(--rd-ink-soft)">
            原因：{{ data.reversal.reason }} (操作人: {{ data.reversal.reversed_by_account_name }} 时间: {{ data.reversal.created_at }})
          </div>
        </div>
      </div>

      <!-- 发货明细 -->
      <div class="section-card">
        <h3 class="section-title">发货明细与出库实物</h3>
        <el-table :data="data.items" border stripe style="width: 100%">
          <el-table-column label="合同明细" min-width="200">
            <template #default="{ row }">
              <div style="font-weight: 600">
                #{{ row.contract_item_seq }} {{ row.brand_snapshot }} {{ row.model_snapshot }}
              </div>
              <div style="font-size: 12px; color: var(--rd-muted)">{{ row.description }}</div>
            </template>
          </el-table-column>
          <el-table-column label="出库实物 / 序列号 / 批次" min-width="200">
            <template #default="{ row }">
              <div v-if="row.serial_no">
                <el-tag size="small" type="info">序列号</el-tag>
                <span style="font-family: var(--rd-mono); font-weight: bold; margin-left: 6px">
                  {{ row.serial_no }}
                </span>
              </div>
              <div v-else-if="row.batch_no">
                <el-tag size="small" type="info">批次</el-tag>
                <span style="margin-left: 6px">{{ row.batch_no }}</span>
              </div>
              <span v-else style="color: var(--rd-muted)">—</span>
            </template>
          </el-table-column>
          <el-table-column prop="quantity" label="发货数量" width="100" align="right" />
          <el-table-column prop="received_quantity" label="已签收数量" width="110" align="right">
            <template #default="{ row }">
              <span :style="{ color: row.received_quantity >= row.quantity ? 'var(--rd-success-ink)' : 'var(--rd-warning-ink)', fontWeight: 'bold' }">
                {{ row.received_quantity }} / {{ row.quantity }}
              </span>
            </template>
          </el-table-column>
          <el-table-column v-if="canViewCost" label="出库成本快照" width="130" align="right">
            <template #default="{ row }">
              <span v-if="row.cost_cents !== undefined && row.cost_cents !== null" class="mono" style="color: var(--rd-ink); font-weight: 600">
                ¥{{ (row.cost_cents / 100).toFixed(2) }}
              </span>
              <span v-else class="mono" style="color: var(--rd-muted)">—</span>
            </template>
          </el-table-column>
        <RelatedQueryColumn entity-type="delivery_item" />
        </el-table>
      </div>

      <!-- 签收记录 -->
      <div v-if="data.receipts && data.receipts.length > 0" class="section-card">
        <h3 class="section-title">客户签收记录</h3>
        <div v-for="rcpt in data.receipts" :key="rcpt.id" class="receipt-item">
          <div class="rcpt-header">
            <div>
              <span style="font-weight: 600">签收日期：{{ rcpt.receipt_date }}</span>
              <span v-if="rcpt.recipient_sign_name" style="margin-left: 12px; color: var(--rd-ink-soft)">
                签收人：{{ rcpt.recipient_sign_name }}
              </span>
            </div>
            <div style="font-size: 12px; color: var(--rd-muted)">
              登记人：{{ rcpt.created_by_account_name }} ({{ rcpt.created_at.slice(0, 16) }})
            </div>
          </div>
          <div v-if="rcpt.notes" style="font-size: 13px; color: var(--rd-ink-soft); margin-top: 4px">
            备注：{{ rcpt.notes }}
          </div>
        </div>
      </div>
    </div>

    <!-- 编辑物流与收件信息 -->
    <el-dialog v-model="showEditDialog" title="编辑物流与收件信息" width="560px">
      <el-form label-width="90px">
        <el-form-item label="发货日期">
          <el-date-picker
            v-model="editForm.shippedDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择日期"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="物流承运商">
          <el-input v-model="editForm.carrierName" placeholder="如顺丰速运" />
        </el-form-item>
        <el-form-item label="物流单号">
          <el-input v-model="editForm.trackingNo" placeholder="快递单号" />
        </el-form-item>
        <el-form-item label="收件人">
          <el-input v-model="editForm.recipientName" placeholder="姓名" />
        </el-form-item>
        <el-form-item label="联系电话">
          <el-input v-model="editForm.recipientPhone" placeholder="收件联系电话" />
        </el-form-item>
        <el-form-item label="收件地址">
          <el-input v-model="editForm.shippingAddress" placeholder="收件地址" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="editForm.remark" type="textarea" :rows="2" placeholder="发货备注" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showEditDialog = false">取消</el-button>
        <el-button type="primary" :loading="editSaving" @click="submitEdit">保存</el-button>
      </template>
    </el-dialog>

    <!-- 签收确认弹窗 -->
    <el-dialog v-model="showReceiveDialog" title="客户签收登记" width="600px">
      <el-form label-width="100px">
        <el-form-item label="签收日期" required>
          <el-date-picker
            v-model="receiveForm.receiptDate"
            type="date"
            value-format="YYYY-MM-DD"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="签收人">
          <el-input v-model="receiveForm.recipientSignName" placeholder="客户签收人姓名" />
        </el-form-item>
        <el-form-item label="备注说明">
          <el-input v-model="receiveForm.notes" type="textarea" :rows="2" />
        </el-form-item>

        <div style="font-weight: 600; margin: 16px 0 8px">签收明细数量</div>
        <el-table :data="receiveForm.items" size="small" border>
          <el-table-column prop="model" label="型号" min-width="140" />
          <el-table-column label="序列号" width="130">
            <template #default="{ row }">{{ row.serialNo || '—' }}</template>
          </el-table-column>
          <el-table-column prop="unreceived" label="待签收" width="80" align="right" />
          <el-table-column label="本次签收" width="120">
            <template #default="{ row }">
              <el-input-number
                v-model="row.receivingQuantity"
                :min="0"
                :max="row.unreceived"
                size="small"
                style="width: 100px"
              />
            </template>
          </el-table-column>
        </el-table>
      </el-form>
      <template #footer>
        <el-button @click="showReceiveDialog = false">取消</el-button>
        <el-button type="primary" :loading="receiveSubmitting" @click="submitReceive">
          确认签收
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.detail-page {
  min-width: 0;
}
.page-container {
  max-width: 1100px;
  margin: 0 auto;
}
.header-card, .section-card {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 20px;
}
.header-main {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
  flex-wrap: wrap;
  gap: 12px;
}
.title-row {
  display: flex;
  align-items: center;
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
  color: var(--rd-ink-soft);
  margin: 6px 0 0 0;
}
.action-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.info-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  background: var(--rd-surface-subtle);
  padding: 14px;
  border-radius: 6px;
}
.info-item {
  min-width: 0;
  overflow-wrap: anywhere;
  display: flex;
  flex-direction: column;
}
.span-2 {
  grid-column: span 2;
}
.info-label {
  font-size: 12px;
  color: var(--rd-muted);
  margin-bottom: 4px;
}
.info-val {
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink);
}
.link {
  color: var(--rd-accent-strong);
  text-decoration: none;
}
.link:hover {
  text-decoration: underline;
}
.section-title {
  font-size: 16px;
  font-weight: 600;
  margin: 0 0 14px 0;
  color: var(--rd-ink);
}
.reversal-box {
  margin-top: 14px;
  padding: 12px 14px;
  background: #fff5f5;
  border: 1px solid #fecaca;
  border-radius: var(--rd-radius);
  color: var(--rd-danger-ink);
}
.receipt-item {
  padding: 12px;
  background: var(--rd-surface-subtle);
  border-radius: 6px;
  border: 1px solid var(--rd-line);
  margin-bottom: 10px;
}
.rcpt-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
@media (max-width: 900px) {
  .info-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) {
  .info-grid { grid-template-columns: minmax(0, 1fr); }
  .span-2 { grid-column: auto; }
  .header-card, .section-card { padding: 16px; }
}
.action-buttons :deep(.el-button + .el-button) {
  margin-left: 0;
}
</style>
