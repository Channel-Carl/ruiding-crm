<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Van } from '@element-plus/icons-vue';

export interface ShipmentRow {
  trackingNo: string;
  shippedAt: string;
  recipientAddress: string;
  recipientContact: string;
  remark: string;
}

const props = defineProps<{
  modelValue: ShipmentRow[];
  isEditable: boolean;
  saving: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', val: ShipmentRow[]): void;
  (e: 'save'): void;
}>();

const shipmentPage = ref(1);

watch(
  () => props.modelValue.length,
  (len) => {
    if (shipmentPage.value > len) {
      shipmentPage.value = Math.max(1, len);
    }
  },
);

const activeShipment = computed(() => props.modelValue[shipmentPage.value - 1] ?? null);

function displayDate(value: string | null): string {
  if (!value) return '—';
  return value.replace(/-/g, '/');
}

function addShipmentRow() {
  const next = [
    ...props.modelValue,
    {
      trackingNo: '',
      shippedAt: '',
      recipientAddress: '',
      recipientContact: '',
      remark: '',
    },
  ];
  emit('update:modelValue', next);
  shipmentPage.value = next.length;
}

function onSave() {
  emit('save');
}
</script>

<template>
  <div class="delivery-pane">
    <div class="pane-heading">
      <div>
        <span class="pane-heading__icon"><Van /></span>
        <h2>发货信息</h2>
      </div>
      <span v-if="modelValue.length" class="pane-heading__meta">
        {{ shipmentPage }} / {{ modelValue.length }} 条
      </span>
    </div>

    <template v-if="activeShipment">
      <el-form v-if="isEditable" label-position="top" class="shipment-form">
        <el-form-item label="快递单号">
          <el-input v-model="activeShipment.trackingNo" size="small" placeholder="可空" />
        </el-form-item>
        <el-form-item label="发货时间">
          <el-date-picker
            v-model="activeShipment.shippedAt"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            size="small"
            placeholder="选择日期"
            popper-class="rd-date-popper"
            class="date-control"
          />
        </el-form-item>
        <el-form-item label="收件地址" class="span-2">
          <el-input v-model="activeShipment.recipientAddress" size="small" placeholder="可空" />
        </el-form-item>
        <el-form-item label="收件联系人">
          <el-input
            v-model="activeShipment.recipientContact"
            size="small"
            placeholder="姓名或联系方式"
          />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="activeShipment.remark" size="small" placeholder="可空" />
        </el-form-item>
      </el-form>

      <dl v-else class="delivery-details">
        <div>
          <dt>快递单号</dt>
          <dd>{{ activeShipment.trackingNo || '—' }}</dd>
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
          <dd>{{ activeShipment.recipientContact || '—' }}</dd>
        </div>
        <div>
          <dt>备注</dt>
          <dd>{{ activeShipment.remark || '—' }}</dd>
        </div>
      </dl>
    </template>
    <p v-else class="empty-copy">暂无发货记录</p>

    <div v-if="isEditable || modelValue.length > 1" class="delivery-pane__footer">
      <div>
        <el-button v-if="isEditable" size="small" @click="addShipmentRow">添加发货记录</el-button>
        <el-button
          v-if="isEditable && modelValue.length"
          size="small"
          type="primary"
          :loading="saving"
          :disabled="saving"
          @click="onSave"
        >
          保存发货信息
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

.pane-heading > div {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
}

.pane-heading__icon {
  display: grid;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 6px;
  background: #e9f2ff;
  color: var(--rd-accent);
}

.pane-heading__icon :deep(svg) {
  width: 15px;
  height: 15px;
}

.pane-heading h2 {
  margin: 0;
  color: var(--rd-ink);
  font-size: 14px;
  font-weight: 680;
}

.pane-heading__meta {
  color: var(--rd-muted);
  font-size: 12px;
  white-space: nowrap;
}

.shipment-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 12px;
  padding: 10px 14px 3px;
}

.shipment-form .span-2 {
  grid-column: span 2;
}

.shipment-form :deep(.el-form-item) {
  min-width: 0;
  margin-bottom: 7px;
}

.shipment-form :deep(.el-form-item__label) {
  margin-bottom: 3px;
  color: var(--rd-muted);
  font-size: 12px;
  line-height: 18px;
}

.delivery-details {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 20px;
  margin: 0;
  padding: 14px;
}

.delivery-details .span-2 {
  grid-column: span 2;
}

.delivery-details div {
  min-width: 0;
}

.delivery-details dt {
  margin-bottom: 4px;
  color: var(--rd-muted);
  font-size: 12px;
}

.delivery-details dd {
  margin: 0;
  overflow-wrap: anywhere;
  color: #26364f;
  font-size: 13px;
  line-height: 1.5;
}

.empty-copy {
  margin: 0;
  padding: 24px 16px;
  color: var(--rd-muted);
  font-size: 13px;
  text-align: center;
}

.delivery-pane__footer {
  display: flex;
  min-height: 42px;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: auto;
  padding: 6px 10px 6px 14px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 62%, #fff);
  background: #fbfcfe;
}

.delivery-pane__footer > div {
  display: flex;
  align-items: center;
  gap: 8px;
}

.date-control {
  width: 100%;
}

@media (max-width: 520px) {
  .shipment-form {
    grid-template-columns: 1fr;
  }

  .shipment-form .span-2 {
    grid-column: auto;
  }
}
</style>
