<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Box, Check, Document, Setting, Van, Warning } from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  beijingToday,
  type CreateDeliveryOrderInput,
  type DeliveryContractOption,
  type DeliveryItemInput,
  DELIVERY_ORDER_STATUS_LABELS,
} from '@ruiding/shared';
import DeliveryRecordCreateDialog from '../../delivery/components/DeliveryRecordCreateDialog.vue';
import { createDeliveryOrder, getDeliveryOptions, updateDeliveryOrder } from '../../../api/delivery';
import { formatApiError } from '../../../lib/api-error';

export interface ShipmentRow {
  id: number;
  deliveryNo: string;
  status: string;
  carrierName: string;
  trackingNo: string;
  shippedAt: string;
  recipientAddress: string;
  recipientContact: string;
  recipientPhone: string;
  remark: string;
  rowVersion: number;
}

const props = defineProps<{
  modelValue: ShipmentRow[];
  contractId: number;
  contractLabel: string;
  contractStatus?: string;
  parties?: Array<{
    role: string;
    nameSnapshot: string;
    contactSnapshot?: string | null;
    addressSnapshot?: string | null;
  }>;
  canCreate: boolean;
  canEdit?: boolean;
}>();

const emit = defineEmits<{
  (event: 'created'): void;
  (event: 'updated'): void;
}>();

const router = useRouter();

// 模式：'ship' 办理发货出库 / 'history' 查看修改发货记录
const viewMode = ref<'ship' | 'history'>('ship');
const shipmentPage = ref(1);
const createDialogOpen = ref(false);

// 待发选项与探测状态
const deliveryOptions = ref<DeliveryContractOption[]>([]);
const loadingOptions = ref(false);
const submittingShip = ref(false);
const savingLogistics = ref(false);

// 常用快递快捷选项
const COMMON_CARRIERS = ['顺丰速运', '德邦快递', '京东快运', '送货上门'];

// 1. 新建发货表单
const newShipForm = ref({
  shippedDate: beijingToday(),
  carrierName: '',
  trackingNo: '',
  recipientContact: '',
  recipientPhone: '',
  recipientAddress: '',
  remark: '',
});

// 2. 历史发货物流修改表单
const editForm = ref({
  carrierName: '',
  trackingNo: '',
  shippedAt: '',
  recipientContact: '',
  recipientPhone: '',
  recipientAddress: '',
  remark: '',
});

// 计算待发产品列表
const pendingOptions = computed(() =>
  deliveryOptions.value.filter((opt) => opt.remainingQuantity > 0),
);

const hasPendingItems = computed(() => pendingOptions.value.length > 0);

// 探测未指定序列号的仪器明细
const unreadyItems = computed(() => {
  const list: string[] = [];
  for (const opt of pendingOptions.value) {
    if (opt.createsCustomerAsset) {
      const readyCount = opt.recommendedAssetIds?.length ?? 0;
      if (readyCount < opt.remainingQuantity) {
        const title = opt.modelSnapshot || opt.description || '设备';
        list.push(`${title} (待发 ${opt.remainingQuantity} 台，已指定 ${readyCount} 台)`);
      }
    }
  }
  return list;
});

// 是否满足整单一键直接出库
const canOneClickShip = computed(() => {
  return hasPendingItems.value && unreadyItems.value.length === 0;
});

// 待发清单摘要
const pendingSummaryText = computed(() => {
  if (pendingOptions.value.length === 0) return '暂无待发货物';
  return pendingOptions.value
    .map((opt) => {
      const name = opt.modelSnapshot || opt.description || '商品';
      return `${name} × ${opt.remainingQuantity}`;
    })
    .join('，');
});

// 当前查看的历史单据
const activeShipment = computed(() => props.modelValue[shipmentPage.value - 1] ?? null);

// 加载发货选项
async function loadOptions() {
  if (!props.contractId) return;
  if (props.contractStatus && !['signed', 'performing'].includes(props.contractStatus)) {
    deliveryOptions.value = [];
    return;
  }
  loadingOptions.value = true;
  try {
    deliveryOptions.value = await getDeliveryOptions(props.contractId);
    // 自动决定初始视图模式
    if (pendingOptions.value.length > 0) {
      viewMode.value = 'ship';
    } else if (props.modelValue.length > 0) {
      viewMode.value = 'history';
    }
  } catch {
    /* ignore */
  } finally {
    loadingOptions.value = false;
  }
}

// 从合同买方初始化新发货收件信息
function initNewShipRecipient() {
  const buyer = props.parties?.find((p) => p.role === 'buyer') || props.parties?.[0];
  if (buyer) {
    if (!newShipForm.value.recipientContact && buyer.contactSnapshot) {
      newShipForm.value.recipientContact = buyer.contactSnapshot;
    }
    if (!newShipForm.value.recipientAddress && buyer.addressSnapshot) {
      newShipForm.value.recipientAddress = buyer.addressSnapshot;
    }
  }
}

// 同步编辑表单
function syncEditForm(shipment: ShipmentRow | null) {
  if (!shipment) {
    editForm.value = {
      carrierName: '',
      trackingNo: '',
      shippedAt: '',
      recipientContact: '',
      recipientPhone: '',
      recipientAddress: '',
      remark: '',
    };
    return;
  }
  editForm.value = {
    carrierName: shipment.carrierName || '',
    trackingNo: shipment.trackingNo || '',
    shippedAt: shipment.shippedAt || '',
    recipientContact: shipment.recipientContact || '',
    recipientPhone: shipment.recipientPhone || '',
    recipientAddress: shipment.recipientAddress || '',
    remark: shipment.remark || '',
  };
}

watch(activeShipment, (curr) => syncEditForm(curr), { immediate: true });

watch(
  () => props.modelValue.length,
  (length) => {
    if (shipmentPage.value > length) {
      shipmentPage.value = Math.max(1, length);
    }
  },
);

watch(
  () => [props.contractId, props.contractStatus],
  () => {
    void loadOptions();
    initNewShipRecipient();
  },
  { immediate: true },
);

// 快捷选择物流公司
function selectCarrier(name: string) {
  newShipForm.value.carrierName = name;
}

// 一键发货并扣减库存
async function confirmOneClickShip() {
  if (!props.canCreate) {
    ElMessage.warning('暂无发货权限');
    return;
  }
  if (!hasPendingItems.value) {
    ElMessage.info('当前合同所有商品已发货完毕');
    return;
  }
  if (!canOneClickShip.value) {
    ElMessage.warning({
      message: `以下商品尚未指定设备序列号，无法一键出库：\n${unreadyItems.value.join('；')}\n请先在合同明细中选择设备序列号，或点击【按明细发货】`,
      duration: 5000,
    });
    return;
  }
  if (!newShipForm.value.shippedDate) {
    ElMessage.warning('请选择发货日期');
    return;
  }

  // 组装 items
  const items: DeliveryItemInput[] = [];
  for (const opt of pendingOptions.value) {
    if (opt.createsCustomerAsset) {
      const targetCount = opt.remainingQuantity;
      const candidateKeys = opt.recommendedAssetIds?.slice(0, targetCount) ?? [];
      for (const assetKey of candidateKeys) {
        const matched = opt.assets.find((a) => a.id === assetKey || a.serialNo === String(assetKey));
        items.push({
          contractItemId: opt.contractItemId,
          targetAssetId: matched?.assetId ?? (matched?.source === 'asset' ? matched.id : undefined),
          inventoryItemId: matched?.inventoryItemId ?? (matched?.source === 'inventory' ? matched.id : undefined),
          serialNo: matched?.serialNo,
          quantity: 1,
        });
      }
    } else {
      items.push({
        contractItemId: opt.contractItemId,
        quantity: opt.remainingQuantity,
      });
    }
  }

  if (items.length === 0) {
    ElMessage.warning('未解析到有效的待发货明细');
    return;
  }

  submittingShip.value = true;
  try {
    const payload: CreateDeliveryOrderInput = {
      contractId: props.contractId,
      shippedDate: newShipForm.value.shippedDate,
      carrierName: newShipForm.value.carrierName.trim() || undefined,
      trackingNo: newShipForm.value.trackingNo.trim() || undefined,
      recipientName: newShipForm.value.recipientContact.trim() || undefined,
      recipientPhone: newShipForm.value.recipientPhone.trim() || undefined,
      shippingAddress: newShipForm.value.recipientAddress.trim() || undefined,
      isDirectShip: false,
      remark: newShipForm.value.remark.trim() || undefined,
      idempotencyKey: crypto.randomUUID(),
      items,
    };

    await createDeliveryOrder(payload);
    ElMessage.success('发货出库成功，已自动扣减实物库存');
    emit('created');
    await loadOptions();
    viewMode.value = 'history';
    shipmentPage.value = 1;
  } catch (err: any) {
    ElMessage.error(formatApiError(err, '发货出库失败'));
  } finally {
    submittingShip.value = false;
  }
}

// 历史物流修改
const isTerminalStatus = computed(() => {
  if (!activeShipment.value) return true;
  return ['cancelled', 'reversed'].includes(activeShipment.value.status);
});

const isLogisticsEditable = computed(() => {
  return Boolean(props.canEdit) && !isTerminalStatus.value;
});

const hasLogisticsChanges = computed(() => {
  if (!activeShipment.value) return false;
  const s = activeShipment.value;
  return (
    editForm.value.carrierName.trim() !== (s.carrierName || '').trim() ||
    editForm.value.trackingNo.trim() !== (s.trackingNo || '').trim() ||
    (editForm.value.shippedAt || '') !== (s.shippedAt || '') ||
    editForm.value.recipientContact.trim() !== (s.recipientContact || '').trim() ||
    editForm.value.recipientPhone.trim() !== (s.recipientPhone || '').trim() ||
    editForm.value.recipientAddress.trim() !== (s.recipientAddress || '').trim() ||
    editForm.value.remark.trim() !== (s.remark || '').trim()
  );
});

async function saveLogistics() {
  if (!activeShipment.value || !hasLogisticsChanges.value) return;

  savingLogistics.value = true;
  try {
    await updateDeliveryOrder(activeShipment.value.id, {
      carrierName: editForm.value.carrierName.trim() || null,
      trackingNo: editForm.value.trackingNo.trim() || null,
      shippedDate: editForm.value.shippedAt || undefined,
      recipientName: editForm.value.recipientContact.trim() || null,
      recipientPhone: editForm.value.recipientPhone.trim() || null,
      shippingAddress: editForm.value.recipientAddress.trim() || null,
      remark: editForm.value.remark.trim() || null,
      rowVersion: activeShipment.value.rowVersion,
    });
    ElMessage.success('物流跟踪信息已保存');
    emit('updated');
  } catch (err: any) {
    ElMessage.error(formatApiError(err, '保存物流信息失败'));
  } finally {
    savingLogistics.value = false;
  }
}

function resetLogistics() {
  syncEditForm(activeShipment.value);
}

function openRecord(id: number) {
  void router.push(`/deliveries/${id}`);
}

function handleDialogCreated() {
  createDialogOpen.value = false;
  emit('created');
  void loadOptions();
}

onMounted(() => {
  void loadOptions();
  initNewShipRecipient();
});
</script>

<template>
  <div class="delivery-pane" v-loading="loadingOptions">
    <!-- 头部导航与模式切换 -->
    <div class="pane-heading">
      <div class="pane-heading__left">
        <span class="pane-heading__icon"><Van /></span>
        <h2>发货管理</h2>
        <!-- 模式切换开关（当既有待发货物又有历史发货单时展示） -->
        <div v-if="hasPendingItems && modelValue.length > 0" class="mode-tabs">
          <button
            type="button"
            class="mode-tab"
            :class="{ active: viewMode === 'ship' }"
            @click="viewMode = 'ship'"
          >
            办理出库
          </button>
          <button
            type="button"
            class="mode-tab"
            :class="{ active: viewMode === 'history' }"
            @click="viewMode = 'history'"
          >
            发货记录 ({{ modelValue.length }})
          </button>
        </div>
      </div>

      <div class="heading-actions">
        <el-button
          v-if="canCreate && hasPendingItems"
          type="primary"
          link
          size="small"
          @click="createDialogOpen = true"
        >
          <el-icon style="margin-right: 2px"><Setting /></el-icon>
          按明细分批
        </el-button>
        <span v-if="viewMode === 'history' && modelValue.length" class="pane-heading__meta">
          {{ shipmentPage }} / {{ modelValue.length }} 条
        </span>
      </div>
    </div>

    <!-- 模式 A：办理发货出库（有待发商品时呈现） -->
    <div v-if="viewMode === 'ship' && hasPendingItems" class="ship-operation-view">
      <!-- 待发摘要与就绪提示条 -->
      <div class="pending-banner" :class="{ 'pending-banner--warning': !canOneClickShip }">
        <div class="pending-banner__info">
          <span class="pending-banner__title">待出库商品：</span>
          <span class="pending-banner__content">{{ pendingSummaryText }}</span>
        </div>
        <div v-if="!canOneClickShip" class="pending-banner__hint">
          <el-icon><Warning /></el-icon>
          <span>有设备未选定序列号，请先在合同明细选号，或点右上方【按明细分批】发货。</span>
        </div>
        <div v-else class="pending-banner__ready">
          <el-icon><Check /></el-icon>
          <span>设备与库存已备齐，填写快递单号后点击下方按钮即可一键扣减库存出库。</span>
        </div>
      </div>

      <!-- 发货出库表单 -->
      <div class="shipment-form">
        <div class="form-item span-2">
          <div class="carrier-header">
            <label class="form-label">物流公司</label>
            <div class="quick-carriers">
              <span
                v-for="c in COMMON_CARRIERS"
                :key="c"
                class="quick-carrier-tag"
                :class="{ active: newShipForm.carrierName === c }"
                @click="selectCarrier(c)"
              >
                {{ c }}
              </span>
            </div>
          </div>
          <el-input
            v-model="newShipForm.carrierName"
            size="small"
            placeholder="如顺丰速运、德邦快递或送货上门"
          />
        </div>

        <div class="form-item">
          <label class="form-label">物流单号</label>
          <el-input
            v-model="newShipForm.trackingNo"
            size="small"
            placeholder="填写快递运单号"
          />
        </div>

        <div class="form-item">
          <label class="form-label">发货时间 <span class="required-star">*</span></label>
          <el-date-picker
            v-model="newShipForm.shippedDate"
            type="date"
            value-format="YYYY-MM-DD"
            size="small"
            placeholder="选择发货日期"
            style="width: 100%"
          />
        </div>

        <div class="form-item">
          <label class="form-label">收件人</label>
          <el-input
            v-model="newShipForm.recipientContact"
            size="small"
            placeholder="收件联系人"
          />
        </div>

        <div class="form-item">
          <label class="form-label">联系电话</label>
          <el-input
            v-model="newShipForm.recipientPhone"
            size="small"
            placeholder="收件电话"
          />
        </div>

        <div class="form-item span-2">
          <label class="form-label">收件地址</label>
          <el-input
            v-model="newShipForm.recipientAddress"
            size="small"
            placeholder="送货或快递详细地址"
          />
        </div>

        <div class="form-item span-2">
          <label class="form-label">发货备注</label>
          <el-input
            v-model="newShipForm.remark"
            type="textarea"
            :rows="2"
            size="small"
            placeholder="选填，如送货要求、注意事项等"
          />
        </div>
      </div>

      <!-- 底部出库按钮 -->
      <div class="delivery-pane__footer">
        <div class="footer-actions">
          <el-button
            type="primary"
            size="small"
            :loading="submittingShip"
            :disabled="submittingShip"
            @click="confirmOneClickShip"
          >
            <el-icon style="margin-right: 4px"><Box /></el-icon>
            确认发货并出库
          </el-button>
          <span class="footer-tip">点击将自动扣减在库台数并生成出库单</span>
        </div>
        <el-button
          v-if="modelValue.length > 0"
          link
          size="small"
          @click="viewMode = 'history'"
        >
          查看已有发货记录 ({{ modelValue.length }})
        </el-button>
      </div>
    </div>

    <!-- 模式 B：历史发货记录（查看与修改物流跟踪信息） -->
    <template v-else-if="activeShipment">
      <div class="record-bar">
        <div>
          <span class="record-number">{{ activeShipment.deliveryNo }}</span>
          <el-tag
            size="small"
            :type="activeShipment.status === 'shipped' ? 'success' : activeShipment.status === 'delivered' ? 'info' : 'warning'"
            effect="plain"
          >
            {{ DELIVERY_ORDER_STATUS_LABELS[activeShipment.status] || activeShipment.status }}
          </el-tag>
          <span v-if="hasPendingItems" class="pending-tip-badge" @click="viewMode = 'ship'">
            尚有商品未发，点此继续出库
          </span>
        </div>
        <el-button link type="primary" size="small" @click="openRecord(activeShipment.id)">
          详情 / 单据
        </el-button>
      </div>

      <div class="shipment-form">
        <div class="form-item">
          <label class="form-label">物流公司</label>
          <el-input
            v-model="editForm.carrierName"
            :disabled="!isLogisticsEditable"
            size="small"
            placeholder="如顺丰速运"
          />
        </div>
        <div class="form-item">
          <label class="form-label">物流单号</label>
          <el-input
            v-model="editForm.trackingNo"
            :disabled="!isLogisticsEditable"
            size="small"
            placeholder="快递单号"
          />
        </div>

        <div class="form-item">
          <label class="form-label">发货时间</label>
          <el-date-picker
            v-model="editForm.shippedAt"
            :disabled="!isLogisticsEditable"
            type="date"
            value-format="YYYY-MM-DD"
            size="small"
            placeholder="选择日期"
            style="width: 100%"
          />
        </div>
        <div class="form-item">
          <label class="form-label">收件联系人</label>
          <el-input
            v-model="editForm.recipientContact"
            :disabled="!isLogisticsEditable"
            size="small"
            placeholder="姓名"
          />
        </div>

        <div class="form-item span-2">
          <label class="form-label">联系电话</label>
          <el-input
            v-model="editForm.recipientPhone"
            :disabled="!isLogisticsEditable"
            size="small"
            placeholder="收件联系电话"
          />
        </div>

        <div class="form-item span-2">
          <label class="form-label">收件地址</label>
          <el-input
            v-model="editForm.recipientAddress"
            :disabled="!isLogisticsEditable"
            size="small"
            placeholder="收件地址"
          />
        </div>

        <div class="form-item span-2">
          <label class="form-label">备注</label>
          <el-input
            v-model="editForm.remark"
            :disabled="!isLogisticsEditable"
            type="textarea"
            :rows="2"
            size="small"
            placeholder="发货备注"
          />
        </div>
      </div>

      <div class="delivery-pane__footer">
        <div class="footer-actions">
          <el-button
            v-if="isLogisticsEditable"
            type="primary"
            size="small"
            :loading="savingLogistics"
            :disabled="savingLogistics || !hasLogisticsChanges"
            @click="saveLogistics"
          >
            保存物流修改
          </el-button>
          <el-button
            v-if="isLogisticsEditable && hasLogisticsChanges"
            size="small"
            :disabled="savingLogistics"
            @click="resetLogistics"
          >
            还原
          </el-button>
          <span class="footer-tip">修改物流单号不影响库存扣减</span>
        </div>

        <el-pagination
          v-if="modelValue.length > 1"
          v-model:current-page="shipmentPage"
          :page-size="1"
          :total="modelValue.length"
          layout="prev, next"
          small
          background
        />
      </div>
    </template>

    <!-- 模式 C：无发货记录且已无待发货物（已全部结单） -->
    <div v-else class="empty-copy">
      <el-icon style="font-size: 24px; color: #a8abb2; margin-bottom: 8px"><Document /></el-icon>
      <p>当前合同暂无可办理发货的商品</p>
      <el-button v-if="canCreate" size="small" @click="createDialogOpen = true">
        新建补录发货记录
      </el-button>
    </div>

    <!-- 高级 / 分批发货对话框 -->
    <DeliveryRecordCreateDialog
      v-model="createDialogOpen"
      :contract-id="contractId"
      :contract-label="contractLabel"
      @created="handleDialogCreated"
    />
  </div>
</template>

<style scoped>
.delivery-pane {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.pane-heading {
  display: flex;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
}

.pane-heading__left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.heading-actions,
.record-bar > div {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
}

.pane-heading h2 {
  margin: 0;
  color: var(--rd-text);
  font-size: 14px;
  font-weight: 600;
}

.pane-heading__icon {
  display: inline-flex;
  color: var(--rd-primary);
  font-size: 16px;
}

.pane-heading__meta {
  color: var(--rd-text-muted);
  font-size: 12px;
}

/* 顶部微型 Tab */
.mode-tabs {
  display: inline-flex;
  padding: 2px;
  background: #f0f2f5;
  border-radius: 4px;
  gap: 2px;
}

.mode-tab {
  border: none;
  background: transparent;
  padding: 3px 8px;
  font-size: 12px;
  color: #606266;
  border-radius: 3px;
  cursor: pointer;
  transition: all 0.2s;
}

.mode-tab.active {
  background: #fff;
  color: var(--rd-primary);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

/* 待发提示 Banner */
.pending-banner {
  padding: 8px 14px;
  background: #f0f9eb;
  border-bottom: 1px solid #e1f3d8;
  font-size: 12px;
}

.pending-banner--warning {
  background: #fdf6ec;
  border-bottom-color: #faecd8;
}

.pending-banner__info {
  margin-bottom: 4px;
  color: #303133;
}

.pending-banner__title {
  font-weight: 600;
  color: #606266;
}

.pending-banner__content {
  font-weight: 600;
  color: var(--rd-primary);
}

.pending-banner__ready {
  display: flex;
  align-items: center;
  gap: 4px;
  color: #67c23a;
  font-size: 12px;
}

.pending-banner__hint {
  display: flex;
  align-items: center;
  gap: 4px;
  color: #e6a23c;
  font-size: 12px;
}

/* 快捷快递标签 */
.carrier-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 2px;
}

.quick-carriers {
  display: flex;
  gap: 6px;
}

.quick-carrier-tag {
  font-size: 11px;
  padding: 1px 6px;
  background: #f4f4f5;
  color: #606266;
  border-radius: 3px;
  cursor: pointer;
  border: 1px solid #e4e7ed;
  transition: all 0.15s;
}

.quick-carrier-tag:hover {
  color: var(--rd-primary);
  border-color: var(--rd-primary);
}

.quick-carrier-tag.active {
  background: color-mix(in srgb, var(--rd-primary) 12%, #fff);
  color: var(--rd-primary);
  border-color: var(--rd-primary);
  font-weight: 500;
}

.required-star {
  color: #f56c6c;
}

.record-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px 4px;
}

.record-number {
  color: var(--rd-text);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
}

.pending-tip-badge {
  font-size: 11px;
  color: #e6a23c;
  background: #fdf6ec;
  padding: 1px 6px;
  border-radius: 3px;
  cursor: pointer;
}

.pending-tip-badge:hover {
  text-decoration: underline;
}

.shipment-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 14px;
  padding: 8px 14px 12px;
}

.form-item {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 3px;
}

.form-label {
  color: var(--rd-text-muted);
  font-size: 12px;
  font-weight: 500;
}

.span-2 {
  grid-column: span 2;
}

.empty-copy {
  padding: 28px 14px;
  color: var(--rd-text-muted);
  font-size: 13px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.empty-copy p {
  margin: 0 0 12px;
}

.delivery-pane__footer {
  display: flex;
  min-height: 42px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 14px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
  background: #fbfcfe;
}

.footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.footer-tip {
  font-size: 11px;
  color: #909399;
}

@media (max-width: 520px) {
  .shipment-form {
    grid-template-columns: 1fr;
  }

  .span-2 {
    grid-column: auto;
  }
}
</style>


