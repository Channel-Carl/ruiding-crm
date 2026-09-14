<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Van } from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';
import { DELIVERY_ORDER_STATUS_LABELS } from '@ruiding/shared';
import DeliveryRecordCreateDialog from '../../delivery/components/DeliveryRecordCreateDialog.vue';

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
}

const props = defineProps<{
  modelValue: ShipmentRow[];
  contractId: number;
  contractLabel: string;
  canCreate: boolean;
}>();

const emit = defineEmits<{
  (event: 'created'): void;
}>();

const router = useRouter();
const shipmentPage = ref(1);
const createDialogOpen = ref(false);

watch(
  () => props.modelValue.length,
  (length) => {
    if (shipmentPage.value > length) {
      shipmentPage.value = Math.max(1, length);
    }
  },
);

const activeShipment = computed(() => props.modelValue[shipmentPage.value - 1] ?? null);

function displayDate(value: string | null): string {
  return value ? value.replace(/-/g, '/') : '—';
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
      <dl class="delivery-details">
        <div>
          <dt>物流信息</dt>
          <dd>
            {{ activeShipment.carrierName || '' }}
            {{ activeShipment.trackingNo || '—' }}
          </dd>
        </div>
        <div>
          <dt>发货时间</dt>
          <dd>{{ displayDate(activeShipment.shippedAt) }}</dd>
        </div>
        <div class="span-2">
          <dt>收件地址</dt>
          <dd>{{ activeShipment.recipientAddress || '—' }}</dd>
        </div>
        <div>
          <dt>收件联系人</dt>
          <dd>
            {{ activeShipment.recipientContact || '—' }}
            {{ activeShipment.recipientPhone || '' }}
          </dd>
        </div>
        <div>
          <dt>备注</dt>
          <dd>{{ activeShipment.remark || '—' }}</dd>
        </div>
      </dl>
    </template>
    <div v-else class="empty-copy">
      <p>暂无发货记录</p>
      <el-button v-if="canCreate" size="small" @click="createDialogOpen = true">
        添加发货记录
      </el-button>
    </div>

    <div v-if="modelValue.length > 1" class="delivery-pane__footer">
      <el-pagination
        v-model:current-page="shipmentPage"
        :page-size="1"
        :total="modelValue.length"
        layout="prev, next"
        small
        background
      />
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
  padding: 10px 14px 0;
}

.record-number {
  color: var(--rd-text);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
}

.delivery-details {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  margin: 0;
  padding: 14px;
}

.delivery-details dt {
  margin-bottom: 3px;
  color: var(--rd-text-muted);
  font-size: 12px;
}

.delivery-details dd {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--rd-text);
  font-size: 13px;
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
  justify-content: flex-end;
  padding: 8px 14px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
}

@media (max-width: 520px) {
  .delivery-details {
    grid-template-columns: 1fr;
  }

  .span-2 {
    grid-column: auto;
  }
}
</style>
