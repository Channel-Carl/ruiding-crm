<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  getDeliveryOrder,
  readyDeliveryOrder,
  shipDeliveryOrder,
  receiveDeliveryOrder,
  cancelDeliveryOrder,
  reverseDeliveryOrder,
  type DeliveryOrderDetailData,
} from '../../api/delivery';
import { DELIVERY_ORDER_STATUS_LABELS, beijingToday } from '@ruiding/shared';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const deliveryId = Number(route.params.id);

const loading = ref(false);
const data = ref<DeliveryOrderDetailData | null>(null);

// 发货弹窗
const showShipDialog = ref(false);
const shipSubmitting = ref(false);
const shipIdempotencyKey = ref('');
const shipForm = ref({
  shippedDate: beijingToday(),
  carrierName: '',
  trackingNo: '',
});

// 签收弹窗
const showReceiveDialog = ref(false);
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

async function loadData() {
  loading.value = true;
  try {
    const res = await getDeliveryOrder(deliveryId);
    data.value = res;
  } catch (err: any) {
    ElMessage.error(err.message || '加载发货记录详情失败');
  } finally {
    loading.value = false;
  }
}

function openShipDialog() {
  if (!data.value) return;
  shipIdempotencyKey.value = crypto.randomUUID();
  shipForm.value = {
    shippedDate: beijingToday(),
    carrierName: data.value.order.carrier_name || '',
    trackingNo: data.value.order.tracking_no || '',
  };
  showShipDialog.value = true;
}

async function submitShip() {
  if (!data.value) return;
  if (!shipForm.value.shippedDate) {
    ElMessage.warning('请选择发货日期');
    return;
  }

  shipSubmitting.value = true;
  try {
    await shipDeliveryOrder(deliveryId, {
      shippedDate: shipForm.value.shippedDate,
      carrierName: shipForm.value.carrierName || undefined,
      trackingNo: shipForm.value.trackingNo || undefined,
      idempotencyKey: shipIdempotencyKey.value,
      rowVersion: data.value.order.row_version,
    });
    ElMessage.success('发货确认成功，已扣减库存并绑定客户设备！');
    showShipDialog.value = false;
    loadData();
  } catch (err: any) {
    ElMessage.error(err.message || '发货确认失败');
  } finally {
    shipSubmitting.value = false;
  }
}

async function handleReady() {
  if (!data.value) return;
  try {
    await readyDeliveryOrder(deliveryId, {
      rowVersion: data.value.order.row_version,
      idempotencyKey: crypto.randomUUID(),
    });
    ElMessage.success('备货校验通过，发货记录已进入待发货状态');
    await loadData();
  } catch (err: any) {
    ElMessage.error(err.message || '备货确认失败');
  }
}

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
    await receiveDeliveryOrder(deliveryId, {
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
    loadData();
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
    await cancelDeliveryOrder(deliveryId, {
      reason,
      rowVersion: data.value.order.row_version,
    });
    ElMessage.success('发货记录已取消');
    loadData();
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
    await reverseDeliveryOrder(deliveryId, {
      reason,
      rowVersion: data.value.order.row_version,
    });
    ElMessage.success('已成功冲销发货并退还库存！');
    loadData();
  } catch (err: any) {
    if (err !== 'cancel') ElMessage.error(err.message || '冲销失败');
  }
}

onMounted(() => {
  loadData();
});
</script>

<template>
  <div v-loading="loading" class="detail-page">
    <div v-if="data" class="page-container">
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
            <el-button v-if="data.order.status === 'draft'" type="primary" @click="handleReady">
              确认备货
            </el-button>
            <el-button v-if="data.order.status === 'ready'" type="primary" @click="openShipDialog">
              确认发货出库
            </el-button>
            <el-button
              v-if="authStore.isAdmin && data.order.status === 'shipped'"
              type="success"
              @click="openReceiveDialog"
            >
              登记客户签收
            </el-button>
            <el-button
              v-if="data.order.status === 'shipped'"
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
          <div style="font-weight: 600; color: #b91c1c; margin-bottom: 4px">该发货记录已冲销退库</div>
          <div style="font-size: 13px; color: #4b5563">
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
              <div style="font-size: 12px; color: #6b7280">{{ row.description }}</div>
            </template>
          </el-table-column>
          <el-table-column label="出库实物 / 序列号 / 批次" min-width="200">
            <template #default="{ row }">
              <div v-if="row.serial_no">
                <el-tag size="small" type="info">序列号</el-tag>
                <span style="font-family: monospace; font-weight: bold; margin-left: 6px">
                  {{ row.serial_no }}
                </span>
              </div>
              <div v-else-if="row.batch_no">
                <el-tag size="small" type="info">批次</el-tag>
                <span style="margin-left: 6px">{{ row.batch_no }}</span>
              </div>
              <span v-else style="color: #9ca3af">—</span>
            </template>
          </el-table-column>
          <el-table-column prop="quantity" label="发货数量" width="100" align="right" />
          <el-table-column prop="received_quantity" label="已签收数量" width="110" align="right">
            <template #default="{ row }">
              <span :style="{ color: row.received_quantity >= row.quantity ? '#10b981' : '#f59e0b', fontWeight: 'bold' }">
                {{ row.received_quantity }} / {{ row.quantity }}
              </span>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <!-- 签收记录 -->
      <div v-if="data.receipts && data.receipts.length > 0" class="section-card">
        <h3 class="section-title">客户签收记录</h3>
        <div v-for="rcpt in data.receipts" :key="rcpt.id" class="receipt-item">
          <div class="rcpt-header">
            <div>
              <span style="font-weight: 600">签收日期：{{ rcpt.receipt_date }}</span>
              <span v-if="rcpt.recipient_sign_name" style="margin-left: 12px; color: #4b5563">
                签收人：{{ rcpt.recipient_sign_name }}
              </span>
            </div>
            <div style="font-size: 12px; color: #6b7280">
              登记人：{{ rcpt.created_by_account_name }} ({{ rcpt.created_at.slice(0, 16) }})
            </div>
          </div>
          <div v-if="rcpt.notes" style="font-size: 13px; color: #4b5563; margin-top: 4px">
            备注：{{ rcpt.notes }}
          </div>
        </div>
      </div>
    </div>

    <!-- 发货确认弹窗 -->
    <el-dialog v-model="showShipDialog" title="确认发货出库" width="500px">
      <el-form label-width="100px">
        <el-form-item label="发货日期" required>
          <el-date-picker
            v-model="shipForm.shippedDate"
            type="date"
            value-format="YYYY-MM-DD"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="承运商">
          <el-input v-model="shipForm.carrierName" placeholder="例如：顺丰速运 / 德邦" />
        </el-form-item>
        <el-form-item label="快递单号">
          <el-input v-model="shipForm.trackingNo" placeholder="物流运单号" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showShipDialog = false">取消</el-button>
        <el-button type="primary" :loading="shipSubmitting" @click="submitShip">
          确认发货并扣减库存
        </el-button>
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
  padding: 24px;
}
.page-container {
  max-width: 1100px;
  margin: 0 auto;
}
.header-card, .section-card {
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 20px;
}
.header-main {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
}
.title-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.title {
  font-size: 20px;
  font-weight: 700;
  margin: 0;
  color: #111827;
}
.subtitle {
  font-size: 13px;
  color: #4b5563;
  margin: 6px 0 0 0;
}
.action-buttons {
  display: flex;
  gap: 10px;
}
.info-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  background: #f9fafb;
  padding: 14px;
  border-radius: 6px;
}
.info-item {
  display: flex;
  flex-direction: column;
}
.span-2 {
  grid-column: span 2;
}
.info-label {
  font-size: 12px;
  color: #6b7280;
  margin-bottom: 4px;
}
.info-val {
  font-size: 13px;
  font-weight: 600;
  color: #111827;
}
.link {
  color: #2563eb;
  text-decoration: none;
}
.link:hover {
  text-decoration: underline;
}
.section-title {
  font-size: 16px;
  font-weight: 600;
  margin: 0 0 14px 0;
  color: #111827;
}
.reversal-box {
  margin-top: 14px;
  padding: 12px;
  background: #fef2f2;
  border-left: 4px solid #ef4444;
  border-radius: 4px;
}
.receipt-item {
  padding: 12px;
  background: #f9fafb;
  border-radius: 6px;
  border: 1px solid #e5e7eb;
  margin-bottom: 10px;
}
.rcpt-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
</style>
