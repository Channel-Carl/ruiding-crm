<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Van } from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { DELIVERY_ORDER_STATUS_LABELS } from '@ruiding/shared';
import DeliveryRecordCreateDialog from '../../delivery/components/DeliveryRecordCreateDialog.vue';
import { updateDeliveryOrder } from '../../../api/delivery';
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
  canCreate: boolean;
  canEdit?: boolean;
}>();

const emit = defineEmits<{
  (event: 'created'): void;
  (event: 'updated'): void;
}>();

const router = useRouter();
const shipmentPage = ref(1);
const createDialogOpen = ref(false);
const saving = ref(false);

const editForm = ref({
  carrierName: '',
  trackingNo: '',
  shippedAt: '',
  recipientContact: '',
  recipientPhone: '',
  recipientAddress: '',
  remark: '',
});

watch(
  () => props.modelValue.length,
  (length) => {
    if (shipmentPage.value > length) {
      shipmentPage.value = Math.max(1, length);
    }
  },
);

const activeShipment = computed(() => props.modelValue[shipmentPage.value - 1] ?? null);

function syncForm(shipment: ShipmentRow | null) {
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

watch(
  activeShipment,
  (curr) => {
    syncForm(curr);
  },
  { immediate: true },
);

const isTerminalStatus = computed(() => {
  if (!activeShipment.value) return true;
  return ['cancelled', 'reversed'].includes(activeShipment.value.status);
});

const isEditable = computed(() => {
  return Boolean(props.canEdit) && !isTerminalStatus.value;
});

const hasChanges = computed(() => {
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

function resetChanges() {
  syncForm(activeShipment.value);
}

async function saveShipment() {
  if (!activeShipment.value) return;
  if (!hasChanges.value) return;

  saving.value = true;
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
    ElMessage.success('发货信息已保存');
    emit('updated');
  } catch (err: any) {
    ElMessage.error(formatApiError(err, '保存发货信息失败'));
  } finally {
    saving.value = false;
  }
}

function openRecord(id: number) {
  void router.push(`/deliveries/${id}`);
}

function handleCreated() {
  emit('created');
}
</script>

<template>
  <div class="delivery-pane">
    <div class="pane-heading">
      <div>
        <span class="pane-heading__icon"><Van /></span>
        <h2>发货记录</h2>
      </div>
      <div class="heading-actions">
        <span v-if="modelValue.length" class="pane-heading__meta">
          {{ shipmentPage }} / {{ modelValue.length }} 条
        </span>
        <el-button v-if="canCreate" type="primary" link size="small" @click="createDialogOpen = true">
          新增发货记录
        </el-button>
      </div>
    </div>

    <template v-if="activeShipment">
      <div class="record-bar">
        <div>
          <span class="record-number">{{ activeShipment.deliveryNo }}</span>
          <el-tag size="small" effect="plain">
            {{ DELIVERY_ORDER_STATUS_LABELS[activeShipment.status] || activeShipment.status }}
          </el-tag>
        </div>
        <el-button link type="primary" size="small" @click="openRecord(activeShipment.id)">
          查看 / 办理
        </el-button>
      </div>

      <div class="shipment-form">
        <div class="form-item">
          <label class="form-label">物流公司</label>
          <el-input
            v-model="editForm.carrierName"
            :disabled="!isEditable"
            size="small"
            placeholder="如顺丰速运"
          />
        </div>
        <div class="form-item">
          <label class="form-label">物流单号</label>
          <el-input
            v-model="editForm.trackingNo"
            :disabled="!isEditable"
            size="small"
            placeholder="快递单号"
          />
        </div>

        <div class="form-item">
          <label class="form-label">发货时间</label>
          <el-date-picker
            v-model="editForm.shippedAt"
            :disabled="!isEditable"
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
            :disabled="!isEditable"
            size="small"
            placeholder="姓名"
          />
        </div>

        <div class="form-item span-2">
          <label class="form-label">联系电话</label>
          <el-input
            v-model="editForm.recipientPhone"
            :disabled="!isEditable"
            size="small"
            placeholder="收件联系电话"
          />
        </div>

        <div class="form-item span-2">
          <label class="form-label">收件地址</label>
          <el-input
            v-model="editForm.recipientAddress"
            :disabled="!isEditable"
            size="small"
            placeholder="收件地址"
          />
        </div>

        <div class="form-item span-2">
          <label class="form-label">备注</label>
          <el-input
            v-model="editForm.remark"
            :disabled="!isEditable"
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
            v-if="isEditable"
            type="primary"
            size="small"
            :loading="saving"
            :disabled="saving || !hasChanges"
            @click="saveShipment"
          >
            保存发货信息
          </el-button>
          <el-button
            v-if="isEditable && hasChanges"
            size="small"
            :disabled="saving"
            @click="resetChanges"
          >
            还原
          </el-button>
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
    <div v-else class="empty-copy">
      <p>暂无发货记录</p>
      <el-button v-if="canCreate" size="small" @click="createDialogOpen = true">
        添加发货记录
      </el-button>
    </div>

    <DeliveryRecordCreateDialog
      v-model="createDialogOpen"
      :contract-id="contractId"
      :contract-label="contractLabel"
      @created="handleCreated"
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
  padding: 9px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
}

.pane-heading > div,
.heading-actions,
.record-bar > div {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
}

.heading-actions {
  gap: 12px;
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

.record-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px 4px;
}

.record-number {
  color: var(--rd-text);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
}

.shipment-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
  padding: 10px 14px 14px;
}

.form-item {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 4px;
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
  padding: 24px;
  color: var(--rd-text-muted);
  font-size: 13px;
  text-align: center;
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
  padding: 8px 14px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
  background: #fbfcfe;
}

.footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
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

