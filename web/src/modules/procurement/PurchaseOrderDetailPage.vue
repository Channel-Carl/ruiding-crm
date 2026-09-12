<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  getPurchaseOrder,
  orderPurchaseOrder,
  cancelPurchaseOrder,
  createLogisticsBatch,
  updateLogisticsBatch,
  createGoodsReceipt,
  confirmGoodsReceipt,
  type PurchaseOrderDetailData,
} from '../../api/procurement';
import {
  PURCHASE_ORDER_STATUS_LABELS,
  PURCHASE_LOGISTICS_BATCH_STATUS_LABELS,
  GOODS_RECEIPT_STATUS_LABELS,
  beijingToday,
} from '@ruiding/shared';
import { yuan } from '../../utils/format';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const poId = Number(route.params.id);

const loading = ref(false);
const data = ref<PurchaseOrderDetailData | null>(null);

// 物流批次弹窗
const showLogisticsDialog = ref(false);
const logisticsForm = ref({
  carrierName: '',
  trackingNo: '',
  isCrossBorder: false,
  shippedDate: '',
  estimatedArrivalDate: '',
  status: 'pending' as const,
  remark: '',
});

// 收货登记弹窗
const showReceiptDialog = ref(false);
const receiptSubmitting = ref(false);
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
  serialNosText: string;
  batchNo: string;
}>>([]);

async function loadData() {
  loading.value = true;
  try {
    const res = await getPurchaseOrder(poId);
    data.value = res;
  } catch (err: any) {
    ElMessage.error(err.message || '加载采购单详情失败');
  } finally {
    loading.value = false;
  }
}

async function handleOrder() {
  if (!data.value) return;
  try {
    await ElMessageBox.confirm('确认向供应商正式下单吗？下单后将锁定采购明细并开放收货。', '提示', {
      type: 'info',
    });
    await orderPurchaseOrder(poId, {
      orderDate: beijingToday(),
      rowVersion: data.value.order.row_version,
    });
    ElMessage.success('已确认下单');
    loadData();
  } catch (err: any) {
    if (err !== 'cancel') ElMessage.error(err.message || '下单失败');
  }
}

async function handleCancel() {
  if (!data.value) return;
  try {
    const { value: reason } = await ElMessageBox.prompt('请输入取消原因：', '取消采购单', {
      inputPattern: /\S+/,
      inputErrorMessage: '取消原因不能为空',
    });
    await cancelPurchaseOrder(poId, {
      reason,
      rowVersion: data.value.order.row_version,
    });
    ElMessage.success('采购单已取消');
    loadData();
  } catch (err: any) {
    if (err !== 'cancel') ElMessage.error(err.message || '取消失败');
  }
}

function openLogisticsDialog() {
  logisticsForm.value = {
    carrierName: '',
    trackingNo: '',
    isCrossBorder: false,
    shippedDate: '',
    estimatedArrivalDate: '',
    status: 'pending',
    remark: '',
  };
  showLogisticsDialog.value = true;
}

async function submitLogistics() {
  try {
    await createLogisticsBatch(poId, logisticsForm.value);
    ElMessage.success('在途物流批次创建成功');
    showLogisticsDialog.value = false;
    loadData();
  } catch (err: any) {
    ElMessage.error(err.message || '创建物流批次失败');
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
    serialNosText: '',
    batchNo: '',
  })).filter((it) => it.receivingQuantity > 0);

  if (receiptItems.value.length === 0) {
    ElMessage.info('所有明细已全部收齐');
    return;
  }

  showReceiptDialog.value = true;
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
      const serials = it.serialNosText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (serials.length !== it.receivingQuantity) {
        ElMessage.warning(`型号 ${it.model} 填写的序列号数量 (${serials.length}) 与收货数量 (${it.receivingQuantity}) 不一致`);
        return;
      }
    }
  }

  receiptSubmitting.value = true;
  try {
    const createRes = await createGoodsReceipt({
      purchaseOrderId: poId,
      receiptDate: receiptDate.value,
      idempotencyKey: `gr-${poId}-${Date.now()}`,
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
          ? it.serialNosText
              .split(/[\n,;]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
      batchNo: it.inventoryMode === 'batch' ? it.batchNo.trim() || undefined : undefined,
    }));

    await confirmGoodsReceipt(createRes.id, confirmPayload);

    ElMessage.success('收货确认成功，已自动转入公司库存并记录流水！');
    showReceiptDialog.value = false;
    loadData();
  } catch (err: any) {
    ElMessage.error(err.message || '收货失败');
  } finally {
    receiptSubmitting.value = false;
  }
}

onMounted(() => {
  loadData();
});
</script>

<template>
  <div v-loading="loading" class="detail-page">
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
            v-if="data.order.status === 'ordered' && authStore.canEdit('procurement')"
            @click="openLogisticsDialog"
          >
            + 记录在途物流
          </el-button>
          <el-button
            v-if="['draft', 'ordered'].includes(data.order.status) && authStore.canEdit('procurement')"
            type="danger"
            plain
            @click="handleCancel"
          >
            取消订单
          </el-button>
        </div>
      </div>

      <div class="meta-grid">
        <div class="meta-item">
          <span class="label">供应商：</span>
          <span class="val">{{ data.order.supplier_name }}</span>
        </div>
        <div class="meta-item">
          <span class="label">状态：</span>
          <el-tag size="small">
            {{ PURCHASE_ORDER_STATUS_LABELS[data.order.status] || data.order.status }}
          </el-tag>
        </div>
        <div class="meta-item">
          <span class="label">总金额：</span>
          <span class="val mono">
            {{ data.order.currency }} {{ yuan(data.order.total_amount_cents) }}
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
      </div>
    </div>

    <!-- 明细表格 -->
    <div v-if="data" class="content-section">
      <h3 class="section-title">采购明细</h3>
      <el-table :data="data.items" border stripe style="width: 100%">
        <el-table-column label="产品" min-width="200">
          <template #default="{ row }">
            <div><strong>{{ row.product_brand }} {{ row.product_model }}</strong></div>
            <div style="font-size: 12px; color: #6b7280">{{ row.product_name }}</div>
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
            <span :style="{ color: row.received_quantity >= row.ordered_quantity ? '#10b981' : '#f59e0b', fontWeight: 'bold' }">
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
            <span class="mono">{{ yuan(row.unit_price_cents) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="行小计" width="130" align="right">
          <template #default="{ row }">
            <span class="mono">{{ yuan(row.total_price_cents) }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="remark" label="备注" min-width="140" show-overflow-tooltip />
      </el-table>
    </div>

    <!-- 在途物流批次 -->
    <div v-if="data && data.logisticsBatches.length > 0" class="content-section">
      <h3 class="section-title">在途物流批次</h3>
      <el-table :data="data.logisticsBatches" border stripe style="width: 100%">
        <el-table-column prop="batch_no" label="物流批次号" width="140" />
        <el-table-column prop="carrier_name" label="承运商" width="130">
          <template #default="{ row }">{{ row.carrier_name || '-' }}</template>
        </el-table-column>
        <el-table-column prop="tracking_no" label="运单号" width="160">
          <template #default="{ row }">{{ row.tracking_no || '-' }}</template>
        </el-table-column>
        <el-table-column label="物流状态" width="110">
          <template #default="{ row }">
            <el-tag size="small">
              {{ PURCHASE_LOGISTICS_BATCH_STATUS_LABELS[row.status] || row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="shipped_date" label="发运日期" width="110">
          <template #default="{ row }">{{ row.shipped_date || '-' }}</template>
        </el-table-column>
        <el-table-column prop="estimated_arrival_date" label="预计到达" width="110">
          <template #default="{ row }">{{ row.estimated_arrival_date || '-' }}</template>
        </el-table-column>
        <el-table-column prop="actual_arrival_date" label="实际到达" width="110">
          <template #default="{ row }">{{ row.actual_arrival_date || '-' }}</template>
        </el-table-column>
        <el-table-column prop="remark" label="备注" min-width="140" />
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
        <el-table-column prop="remark" label="备注" min-width="150" />
        <el-table-column prop="created_at" label="登记时间" width="160">
          <template #default="{ row }">{{ row.created_at.slice(0, 16) }}</template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 添加物流批次弹窗 -->
    <el-dialog v-model="showLogisticsDialog" title="登记在途物流批次" width="540px">
      <el-form label-width="100px">
        <el-form-item label="承运物流商">
          <el-input v-model="logisticsForm.carrierName" placeholder="例如：顺丰速运 / DHL" />
        </el-form-item>
        <el-form-item label="物流运单号">
          <el-input v-model="logisticsForm.trackingNo" placeholder="运单号" />
        </el-form-item>
        <el-form-item label="发运日期">
          <el-date-picker v-model="logisticsForm.shippedDate" type="date" value-format="YYYY-MM-DD" />
        </el-form-item>
        <el-form-item label="预计到达">
          <el-date-picker v-model="logisticsForm.estimatedArrivalDate" type="date" value-format="YYYY-MM-DD" />
        </el-form-item>
        <el-form-item label="物流状态">
          <el-select v-model="logisticsForm.status" style="width: 100%">
            <el-option
              v-for="(lbl, val) in PURCHASE_LOGISTICS_BATCH_STATUS_LABELS"
              :key="val"
              :label="lbl"
              :value="val"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="备注说明">
          <el-input v-model="logisticsForm.remark" type="textarea" :rows="2" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showLogisticsDialog = false">取消</el-button>
        <el-button type="primary" @click="submitLogistics">保存</el-button>
      </template>
    </el-dialog>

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
            <div style="font-size: 13px; color: #4b5563; margin-bottom: 4px">
              录入设备序列号（每行或逗号隔开一个，需正好 {{ it.receivingQuantity }} 个）：
            </div>
            <el-input
              v-model="it.serialNosText"
              type="textarea"
              :rows="3"
              placeholder="例如：\nSN-2026-001\nSN-2026-002"
            />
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
  </div>
</template>

<style scoped>
.detail-page {
  padding: 24px;
}
.header-card {
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 20px;
}
.header-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
}
.breadcrumb {
  font-size: 13px;
  color: #6b7280;
  margin-bottom: 6px;
}
.breadcrumb a {
  color: #2563eb;
  text-decoration: none;
}
.order-no {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  color: #111827;
}
.actions {
  display: flex;
  gap: 8px;
}
.meta-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px 24px;
  font-size: 14px;
}
.meta-item {
  display: flex;
  align-items: center;
}
.meta-item .label {
  color: #6b7280;
  width: 80px;
}
.meta-item .val {
  color: #1f2937;
  font-weight: 500;
}
.mono {
  font-family: monospace;
}
.content-section {
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 20px;
}
.section-title {
  margin: 0 0 16px;
  font-size: 16px;
  font-weight: 600;
  color: #1f2937;
}
.receipt-item-box {
  background: #f9fafb;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  padding: 12px;
  margin-bottom: 12px;
}
.box-title {
  font-size: 14px;
  margin-bottom: 8px;
  color: #1f2937;
}
</style>
