<template>
  <div class="workbench-page">
    <div class="page-header">
      <div>
        <h2>退回、调整与成本核算工作台</h2>
        <p class="subtitle">管理销售退回待检、采购退货出库、管理员库存调整以及多版本落地成本分摊</p>
      </div>
    </div>

    <el-tabs v-model="activeTab" type="border-card">
      <!-- Tab 1: 销售退回 -->
      <el-tab-pane label="销售退回待检" name="salesReturn">
        <div class="tab-toolbar">
          <el-button type="primary" :icon="Plus" @click="openCreateSalesReturn">
            新建销售退回
          </el-button>
          <el-button :icon="Refresh" @click="loadSalesReturns">刷新</el-button>
        </div>

        <el-table :data="srList" v-loading="srLoading" border style="width: 100%; margin-top: 16px">
          <el-table-column prop="return_no" label="退回单号" min-width="140" />
          <el-table-column prop="contract_no" label="关联合同" min-width="140">
            <template #default="{ row }">
              <router-link :to="`/contracts/${row.contract_id}`">{{ row.contract_no }}</router-link>
            </template>
          </el-table-column>
          <el-table-column prop="delivery_no" label="原交付单" min-width="140" />
          <el-table-column prop="return_date" label="退回日期" width="120" />
          <el-table-column prop="status" label="状态" width="110">
            <template #default="{ row }">
              <el-tag :type="getSrTag(row.status)">
                {{ SALES_RETURN_STATUS_LABELS[row.status] || row.status }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="action_after_inspection" label="处理动作" width="110">
            <template #default="{ row }">
              {{ SALES_RETURN_ACTION_LABELS[row.action_after_inspection] || row.action_after_inspection }}
            </template>
          </el-table-column>
          <el-table-column prop="reason" label="退回原因" min-width="180" show-overflow-tooltip />
          <el-table-column label="操作" width="220" fixed="right">
            <template #default="{ row }">
              <el-button
                v-if="row.status === 'draft'"
                size="small"
                type="success"
                @click="handleReceiveSr(row)"
              >
                确认收货退库
              </el-button>
              <el-button
                v-if="row.status === 'received' || row.status === 'inspected'"
                size="small"
                type="warning"
                @click="openInspectDialog(row)"
              >
                质检评定
              </el-button>
              <el-button
                v-if="row.status === 'inspected'"
                size="small"
                type="primary"
                @click="handleCompleteSr(row)"
              >
                结案
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- Tab 2: 采购退货 -->
      <el-tab-pane label="采购退货出库" name="purchaseReturn">
        <div class="tab-toolbar">
          <el-button type="primary" :icon="Plus" @click="showCreatePrDialog = true">
            新建采购退货
          </el-button>
          <el-button :icon="Refresh" @click="loadPurchaseReturns">刷新</el-button>
        </div>

        <el-table :data="prList" v-loading="prLoading" border style="width: 100%; margin-top: 16px">
          <el-table-column prop="return_no" label="退货单号" min-width="140" />
          <el-table-column prop="supplier_name" label="供应商" min-width="160" />
          <el-table-column prop="receipt_no" label="原收货单" min-width="140" />
          <el-table-column prop="return_date" label="退货日期" width="120" />
          <el-table-column prop="status" label="状态" width="110">
            <template #default="{ row }">
              <el-tag :type="row.status === 'shipped' ? 'success' : 'info'">
                {{ PURCHASE_RETURN_STATUS_LABELS[row.status] || row.status }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="reason" label="退货原因" min-width="180" show-overflow-tooltip />
          <el-table-column label="操作" width="140" fixed="right">
            <template #default="{ row }">
              <el-button
                v-if="row.status === 'draft'"
                size="small"
                type="danger"
                @click="handleShipPr(row)"
              >
                退货出库
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- Tab 3: 管理员库存调整 -->
      <el-tab-pane label="管理员库存调整" name="inventoryAdjustment">
        <div class="tab-toolbar">
          <el-button v-if="authStore.isAdmin" type="danger" :icon="Plus" @click="showCreateAdjDialog = true">
            新建库存调整
          </el-button>
          <el-button :icon="Refresh" @click="loadAdjustments">刷新</el-button>
        </div>

        <el-table :data="adjList" v-loading="adjLoading" border style="width: 100%; margin-top: 16px">
          <el-table-column prop="adjustment_no" label="调整单号" min-width="140" />
          <el-table-column prop="adjustment_type" label="类型" width="130">
            <template #default="{ row }">
              <el-tag>{{ INVENTORY_ADJUSTMENT_TYPE_LABELS[row.adjustment_type] || row.adjustment_type }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="quantity_delta" label="数量增量" width="100">
            <template #default="{ row }">
              <span :style="{ color: row.quantity_delta > 0 ? 'green' : 'red', fontWeight: 'bold' }">
                {{ row.quantity_delta > 0 ? `+${row.quantity_delta}` : row.quantity_delta }}
              </span>
            </template>
          </el-table-column>
          <el-table-column prop="serial_no" label="设备序列号" width="140">
            <template #default="{ row }">{{ row.serial_no || '-' }}</template>
          </el-table-column>
          <el-table-column prop="batch_no" label="批次号" width="140">
            <template #default="{ row }">{{ row.batch_no || '-' }}</template>
          </el-table-column>
          <el-table-column prop="reason" label="调整原因" min-width="160" show-overflow-tooltip />
          <el-table-column prop="evidence_notes" label="审批证据说明" min-width="180" show-overflow-tooltip />
          <el-table-column prop="approved_by_account_name" label="审批人" width="110" />
          <el-table-column prop="created_at" label="时间" width="170" />
        </el-table>
      </el-tab-pane>

      <!-- Tab 4: 成本与多版本分摊 -->
      <el-tab-pane label="落地成本与费用分摊" name="cost">
        <div class="tab-toolbar">
          <el-button type="primary" :icon="Plus" @click="showCreateCostDialog = true">
            录入费用组件
          </el-button>
          <el-button :icon="Refresh" @click="loadCostComponents">刷新</el-button>
        </div>

        <el-table :data="costList" v-loading="costLoading" border style="width: 100%; margin-top: 16px">
          <el-table-column prop="id" label="ID" width="70" />
          <el-table-column prop="component_type" label="费用类型" width="140">
            <template #default="{ row }">
              <el-tag>{{ COST_COMPONENT_TYPE_LABELS[row.component_type] || row.component_type }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="原币金额" width="120">
            <template #default="{ row }">
              {{ row.currency }} {{ (row.amount_cents / 100).toFixed(2) }}
            </template>
          </el-table-column>
          <el-table-column label="人民币金额 (分)" width="140">
            <template #default="{ row }">
              ¥{{ (row.cny_amount_cents / 100).toFixed(2) }}
            </template>
          </el-table-column>
          <el-table-column prop="is_estimated" label="暂估" width="80">
            <template #default="{ row }">
              <el-tag :type="row.is_estimated ? 'warning' : 'success'">
                {{ row.is_estimated ? '暂估' : '确认' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="po_no" label="关联采购单" width="130" />
          <el-table-column prop="receipt_no" label="关联收货单" width="130" />
          <el-table-column prop="delivery_no" label="关联交付单" width="130" />
          <el-table-column prop="evidence_notes" label="凭证说明" min-width="160" show-overflow-tooltip />
        </el-table>
      </el-tab-pane>
    </el-tabs>

    <!-- 新建销售退回弹窗 -->
    <el-dialog v-model="showCreateSrDialog" title="新建销售退回申请" width="600px">
      <el-form label-width="120px">
        <el-form-item label="关联合同" required>
          <el-select
            v-model="srForm.contractId"
            filterable
            clearable
            placeholder="选择原交付所属合同"
            style="width: 100%"
            @change="handleSalesReturnContractChange"
          >
            <el-option
              v-for="contract in contractOptions"
              :key="contract.id"
              :label="`${contract.contractNo} · ${contract.title || '未填写主题'}`"
              :value="contract.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="原交付单" required>
          <el-select
            v-model="srForm.deliveryOrderId"
            filterable
            clearable
            placeholder="选择已发货或已签收的交付单"
            :disabled="!srForm.contractId"
            style="width: 100%"
            @change="handleSalesReturnDeliveryChange"
          >
            <el-option
              v-for="delivery in salesReturnDeliveryOptions"
              :key="delivery.id"
              :label="`${delivery.delivery_no} · ${delivery.recipient_name || '未填写收件人'}`"
              :value="delivery.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="退回日期" required>
          <el-date-picker v-model="srForm.returnDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" />
        </el-form-item>
        <el-form-item label="后续处理" required>
          <el-select v-model="srForm.actionAfterInspection" style="width: 100%">
            <el-option label="重新履约" value="refulfill" />
            <el-option label="取消订单" value="cancel_order" />
            <el-option label="待定" value="unsettled" />
          </el-select>
        </el-form-item>
        <el-form-item label="退回原因" required>
          <el-input v-model="srForm.reason" type="textarea" :rows="3" placeholder="填写退回原因" />
        </el-form-item>
        <el-divider>退回明细</el-divider>
        <el-form-item label="交付明细" required>
          <el-select
            v-model="srItemForm.deliveryItemId"
            placeholder="选择需要退回的交付明细"
            :disabled="!srForm.deliveryOrderId"
            style="width: 100%"
            @change="handleSalesReturnItemChange"
          >
            <el-option
              v-for="deliveryItem in salesReturnDeliveryItems"
              :key="deliveryItem.id"
              :label="salesReturnItemLabel(deliveryItem)"
              :value="deliveryItem.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="对应库存">
          <el-input :model-value="selectedSalesReturnInventoryLabel" disabled />
        </el-form-item>
        <el-form-item label="退回数量" required>
          <el-input-number
            v-model="srItemForm.quantity"
            :min="1"
            :max="selectedSalesReturnDeliveryItem?.quantity"
            :disabled="!srItemForm.deliveryItemId"
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showCreateSrDialog = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitCreateSr">提交</el-button>
      </template>
    </el-dialog>

    <!-- 新建库存调整弹窗 -->
    <el-dialog v-model="showCreateAdjDialog" title="管理员库存调整" width="600px">
      <el-alert
        title="高风险操作警示"
        type="warning"
        description="库存调整将直接产生不可逆审计流水与库存平衡变更，请确认证据充分。"
        show-icon
        :closable="false"
        style="margin-bottom: 16px"
      />
      <el-form label-width="120px">
        <el-form-item label="调整类型" required>
          <el-select v-model="adjForm.adjustmentType" style="width: 100%">
            <el-option label="盘盈入库" value="stock_in_found" />
            <el-option label="盘亏出库" value="stock_out_loss" />
            <el-option label="报废出库" value="stock_out_scrap" />
            <el-option label="数量纠偏" value="quantity_correction" />
            <el-option label="期初入库" value="stock_in_opening" />
          </el-select>
        </el-form-item>
        <el-form-item label="设备实物ID">
          <el-input-number v-model="adjForm.inventoryItemId" :min="1" style="width: 100%" placeholder="实物设备必填" />
        </el-form-item>
        <el-form-item label="批次ID">
          <el-input-number v-model="adjForm.inventoryBatchId" :min="1" style="width: 100%" placeholder="批次耗材必填" />
        </el-form-item>
        <el-form-item label="增量 (+/-)" required>
          <el-input-number v-model="adjForm.quantityDelta" style="width: 100%" placeholder="出库填负数，入库填正数" />
        </el-form-item>
        <el-form-item label="调整原因" required>
          <el-input v-model="adjForm.reason" placeholder="如：年度盘点实物盘盈" />
        </el-form-item>
        <el-form-item label="审批说明/证据" required>
          <el-input v-model="adjForm.evidenceNotes" type="textarea" :rows="3" placeholder="审批人意见及证据单号" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showCreateAdjDialog = false">取消</el-button>
        <el-button type="danger" :loading="submitting" @click="submitCreateAdj">确认调整</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted } from 'vue';
import { Plus, Refresh } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  SALES_RETURN_STATUS_LABELS,
  SALES_RETURN_ACTION_LABELS,
  PURCHASE_RETURN_STATUS_LABELS,
  INVENTORY_ADJUSTMENT_TYPE_LABELS,
  COST_COMPONENT_TYPE_LABELS,
  type ContractListItem,
} from '@ruiding/shared';
import {
  fetchSalesReturns,
  createSalesReturn,
  receiveSalesReturn,
  completeSalesReturn,
  fetchPurchaseReturns,
  shipPurchaseReturn,
  fetchInventoryAdjustments,
  createInventoryAdjustment,
  fetchCostComponents,
} from '@/api/returns-costs';
import { useAuthStore } from '@/stores/auth';
import { listContracts } from '@/api/contract';
import {
  getDeliveryOrder,
  listDeliveryOrders,
  type DeliveryOrderDetailData,
  type DeliveryOrderListItem,
} from '@/api/delivery';

const activeTab = ref('salesReturn');
const submitting = ref(false);
const authStore = useAuthStore();

// 1. 销售退回
const srLoading = ref(false);
const srList = ref<any[]>([]);
const showCreateSrDialog = ref(false);
const contractOptions = ref<ContractListItem[]>([]);
const salesReturnDeliveryOptions = ref<DeliveryOrderListItem[]>([]);
const salesReturnDeliveryItems = ref<DeliveryOrderDetailData['items']>([]);
const srForm = ref({
  contractId: undefined as number | undefined,
  deliveryOrderId: undefined as number | undefined,
  returnDate: new Date().toISOString().slice(0, 10),
  reason: '',
  actionAfterInspection: 'refulfill' as const,
});
const srItemForm = ref({
  deliveryItemId: undefined as number | undefined,
  inventoryItemId: undefined as number | undefined,
  quantity: 1,
});

const selectedSalesReturnDeliveryItem = computed(() =>
  salesReturnDeliveryItems.value.find((item) => item.id === srItemForm.value.deliveryItemId),
);

const selectedSalesReturnInventoryLabel = computed(() => {
  const item = selectedSalesReturnDeliveryItem.value;
  if (!item) return '选择交付明细后自动带出';
  if (item.inventory_item_id) return `序列号设备 #${item.inventory_item_id} · ${item.serial_no || '未录入序列号'}`;
  return `库存批次 #${item.inventory_batch_id} · ${item.batch_no || '未命名批次'}`;
});

async function loadContractOptions() {
  try {
    const result = await listContracts({ page: 1, pageSize: 100, archived: 'false' });
    contractOptions.value = result.items;
  } catch (err: any) {
    ElMessage.error(err.message || '加载合同选项失败');
  }
}

function resetSalesReturnItem() {
  srItemForm.value = {
    deliveryItemId: undefined,
    inventoryItemId: undefined,
    quantity: 1,
  };
  salesReturnDeliveryItems.value = [];
}

function openCreateSalesReturn() {
  srForm.value = {
    contractId: undefined,
    deliveryOrderId: undefined,
    returnDate: new Date().toISOString().slice(0, 10),
    reason: '',
    actionAfterInspection: 'refulfill',
  };
  salesReturnDeliveryOptions.value = [];
  resetSalesReturnItem();
  showCreateSrDialog.value = true;
}

async function handleSalesReturnContractChange(contractId?: number) {
  srForm.value.deliveryOrderId = undefined;
  salesReturnDeliveryOptions.value = [];
  resetSalesReturnItem();
  if (!contractId) return;

  try {
    const [shipped, delivered] = await Promise.all([
      listDeliveryOrders({ contractId, status: 'shipped', page: 1, pageSize: 100 }),
      listDeliveryOrders({ contractId, status: 'delivered', page: 1, pageSize: 100 }),
    ]);
    salesReturnDeliveryOptions.value = [...shipped.items, ...delivered.items];
  } catch (err: any) {
    ElMessage.error(err.message || '加载可退回交付单失败');
  }
}

async function handleSalesReturnDeliveryChange(deliveryOrderId?: number) {
  resetSalesReturnItem();
  if (!deliveryOrderId) return;

  try {
    const detail = await getDeliveryOrder(deliveryOrderId);
    salesReturnDeliveryItems.value = detail.items;
  } catch (err: any) {
    ElMessage.error(err.message || '加载交付明细失败');
  }
}

function handleSalesReturnItemChange() {
  const item = selectedSalesReturnDeliveryItem.value;
  srItemForm.value.inventoryItemId = item?.inventory_item_id ?? undefined;
  srItemForm.value.quantity = item?.inventory_item_id ? 1 : Math.min(srItemForm.value.quantity, item?.quantity ?? 1);
}

function salesReturnItemLabel(item: DeliveryOrderDetailData['items'][number]) {
  const source = item.inventory_item_id
    ? `序列号 ${item.serial_no || '未录入'}`
    : `批次 ${item.batch_no || '未命名'}`;
  return `#${item.id} · ${item.brand_snapshot || ''} ${item.model_snapshot || ''} · ${source} · 数量 ${item.quantity}`;
}

function getSrTag(status: string) {
  if (status === 'completed') return 'success';
  if (status === 'inspected') return 'warning';
  if (status === 'received') return 'primary';
  return 'info';
}

async function loadSalesReturns() {
  srLoading.value = true;
  try {
    const res = await fetchSalesReturns();
    srList.value = res.items || [];
  } catch (err: any) {
    ElMessage.error(err.message || '加载销售退回列表失败');
  } finally {
    srLoading.value = false;
  }
}

async function submitCreateSr() {
  if (!srForm.value.contractId || !srForm.value.deliveryOrderId || !srForm.value.reason) {
    ElMessage.warning('请填写完整的退回信息');
    return;
  }
  if (!srItemForm.value.deliveryItemId) {
    ElMessage.warning('请填写交付明细ID');
    return;
  }

  submitting.value = true;
  try {
    await createSalesReturn({
      contractId: srForm.value.contractId,
      deliveryOrderId: srForm.value.deliveryOrderId,
      returnDate: srForm.value.returnDate,
      reason: srForm.value.reason,
      actionAfterInspection: srForm.value.actionAfterInspection,
      items: [
        {
          deliveryItemId: srItemForm.value.deliveryItemId,
          inventoryItemId: srItemForm.value.inventoryItemId || undefined,
          quantity: srItemForm.value.quantity,
        },
      ],
    });
    ElMessage.success('销售退回创建成功');
    showCreateSrDialog.value = false;
    loadSalesReturns();
  } catch (err: any) {
    ElMessage.error(err.message || '创建销售退回失败');
  } finally {
    submitting.value = false;
  }
}

async function handleReceiveSr(row: any) {
  try {
    await ElMessageBox.confirm('确认已收到退回设备并入库至待检仓？', '收货确认', { type: 'warning' });
    await receiveSalesReturn(row.id);
    ElMessage.success('退回入库成功，设备已转为待检');
    loadSalesReturns();
  } catch {}
}

function openInspectDialog(row: any) {
  ElMessage.info(`退回单 ${row.return_no} 质检评定`);
}

async function handleCompleteSr(row: any) {
  try {
    await ElMessageBox.confirm('确认对该退回单结案？', '结案确认', { type: 'info' });
    await completeSalesReturn(row.id, { rowVersion: row.row_version });
    ElMessage.success('结案成功');
    loadSalesReturns();
  } catch {}
}

// 2. 采购退货
const prLoading = ref(false);
const prList = ref<any[]>([]);
const showCreatePrDialog = ref(false);

async function loadPurchaseReturns() {
  prLoading.value = true;
  try {
    const res = await fetchPurchaseReturns();
    prList.value = res.items || [];
  } catch (err: any) {
    ElMessage.error(err.message || '加载采购退货列表失败');
  } finally {
    prLoading.value = false;
  }
}

async function handleShipPr(row: any) {
  try {
    await ElMessageBox.confirm('确认执行退货出库？公司库存将相应减少。', '出库确认', { type: 'warning' });
    await shipPurchaseReturn(row.id, { rowVersion: row.row_version });
    ElMessage.success('退货出库成功');
    loadPurchaseReturns();
  } catch {}
}

// 3. 库存调整
const adjLoading = ref(false);
const adjList = ref<any[]>([]);
const showCreateAdjDialog = ref(false);
const adjForm = ref({
  adjustmentType: 'stock_in_found' as any,
  inventoryItemId: undefined as number | undefined,
  inventoryBatchId: undefined as number | undefined,
  quantityDelta: 1,
  reason: '',
  evidenceNotes: '',
});

async function loadAdjustments() {
  adjLoading.value = true;
  try {
    const res = await fetchInventoryAdjustments();
    adjList.value = res.items || [];
  } catch (err: any) {
    ElMessage.error(err.message || '加载库存调整列表失败');
  } finally {
    adjLoading.value = false;
  }
}

async function submitCreateAdj() {
  if (!adjForm.value.reason || !adjForm.value.evidenceNotes || !adjForm.value.quantityDelta) {
    ElMessage.warning('请完整填写调整原因、数量和审批证据');
    return;
  }

  submitting.value = true;
  try {
    await createInventoryAdjustment({
      adjustmentType: adjForm.value.adjustmentType,
      inventoryItemId: adjForm.value.inventoryItemId || undefined,
      inventoryBatchId: adjForm.value.inventoryBatchId || undefined,
      quantityDelta: adjForm.value.quantityDelta,
      reason: adjForm.value.reason,
      evidenceNotes: adjForm.value.evidenceNotes,
    });
    ElMessage.success('库存调整成功');
    showCreateAdjDialog.value = false;
    loadAdjustments();
  } catch (err: any) {
    ElMessage.error(err.message || '库存调整失败');
  } finally {
    submitting.value = false;
  }
}

// 4. 成本核算
const costLoading = ref(false);
const costList = ref<any[]>([]);
const showCreateCostDialog = ref(false);

async function loadCostComponents() {
  costLoading.value = true;
  try {
    const res = await fetchCostComponents();
    costList.value = res || [];
  } catch (err: any) {
    ElMessage.error(err.message || '加载成本组件列表失败');
  } finally {
    costLoading.value = false;
  }
}

onMounted(() => {
  loadContractOptions();
  loadSalesReturns();
  loadPurchaseReturns();
  loadAdjustments();
  loadCostComponents();
});
</script>

<style scoped>
.workbench-page {
  padding: 24px;
}
.page-header {
  margin-bottom: 20px;
}
.page-header h2 {
  font-size: 20px;
  font-weight: 600;
  margin: 0 0 6px 0;
}
.subtitle {
  color: #606266;
  font-size: 13px;
  margin: 0;
}
.tab-toolbar {
  display: flex;
  gap: 12px;
}
</style>
