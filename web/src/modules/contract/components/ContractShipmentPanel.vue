<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Van } from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';

export interface ShipmentRow {
  id?: number;
  trackingNo: string;
  shippedAt: string;
  recipientAddress: string;
  recipientContact: string;
  remark: string;
}

const props = defineProps<{
  modelValue: ShipmentRow[];
  contractId?: number;
}>();

const router = useRouter();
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

function goToDeliveries() {
  if (props.contractId) {
    router.push({ path: '/deliveries', query: { contractId: String(props.contractId) } });
  } else {
    router.push('/deliveries');
  }
}
</script>

<template>
  <div class="delivery-pane">
    <div class="pane-heading">
      <div>
        <span class="pane-heading__icon"><Van /></span>
        <h2>交付履约与发货记录</h2>
      </div>
      <div class="heading-actions">
        <span v-if="modelValue.length" class="pane-heading__meta">
          {{ shipmentPage }} / {{ modelValue.length }} 条
        </span>
        <el-button type="primary" link size="small" @click="goToDeliveries">
          交付单管理
        </el-button>
      </div>
    </div>

    <template v-if="activeShipment">
      <dl class="delivery-details">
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
          <dt>备注说明</dt>
          <dd>{{ activeShipment.remark || '—' }}</dd>
        </div>
      </dl>
    </template>
    <div v-else class="empty-copy">
      <p>暂无交付发货记录</p>
      <el-button size="small" @click="goToDeliveries">前往交付管理创建交付单</el-button>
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

.heading-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.pane-heading h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--rd-text);
}

.pane-heading__icon {
  display: inline-flex;
  font-size: 16px;
  color: var(--rd-primary);
}

.pane-heading__meta {
  font-size: 12px;
  color: var(--rd-text-muted);
}

.delivery-details {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px 16px;
  padding: 14px;
  margin: 0;
}

.delivery-details dt {
  font-size: 12px;
  color: var(--rd-text-muted);
  margin-bottom: 3px;
}

.delivery-details dd {
  font-size: 13px;
  color: var(--rd-text);
  margin: 0;
  font-weight: 500;
}

.span-2 {
  grid-column: span 2;
}

.empty-copy {
  padding: 24px;
  text-align: center;
  color: var(--rd-text-muted);
  font-size: 13px;
}

.empty-copy p {
  margin: 0 0 12px 0;
}

.delivery-pane__footer {
  display: flex;
  justify-content: flex-end;
  padding: 8px 14px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
}
</style>
