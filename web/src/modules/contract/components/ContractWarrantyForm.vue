<script setup lang="ts">
import { Medal } from '@element-plus/icons-vue';

defineProps<{
  warrantyStart: string;
  warrantyEnd: string;
  canUpdate: boolean;
  saving: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:warrantyStart', val: string): void;
  (e: 'update:warrantyEnd', val: string): void;
  (e: 'save'): void;
}>();

function displayDate(value: string | null): string {
  if (!value) return '—';
  return value.replace(/-/g, '/');
}

function onSave() {
  emit('save');
}
</script>

<template>
  <div class="warranty-pane">
    <div class="pane-heading">
      <div>
        <span class="pane-heading__icon pane-heading__icon--warranty"><Medal /></span>
        <h2>质保信息</h2>
      </div>
    </div>

    <el-form v-if="canUpdate" label-position="top" class="warranty-form">
      <el-form-item label="质保起始">
        <el-date-picker
          :model-value="warrantyStart"
          type="date"
          format="YYYY/MM/DD"
          value-format="YYYY-MM-DD"
          placeholder="选择日期（可空）"
          popper-class="rd-date-popper"
          class="date-control"
          @update:model-value="emit('update:warrantyStart', $event ?? '')"
        />
      </el-form-item>
      <el-form-item label="质保截止">
        <el-date-picker
          :model-value="warrantyEnd"
          type="date"
          format="YYYY/MM/DD"
          value-format="YYYY-MM-DD"
          placeholder="选择日期（可空）"
          popper-class="rd-date-popper"
          class="date-control"
          @update:model-value="emit('update:warrantyEnd', $event ?? '')"
        />
      </el-form-item>
    </el-form>
    <dl v-else class="warranty-details">
      <div>
        <dt>质保起始</dt>
        <dd>{{ displayDate(warrantyStart) }}</dd>
      </div>
      <div>
        <dt>质保截止</dt>
        <dd>{{ displayDate(warrantyEnd) }}</dd>
      </div>
    </dl>
    <div v-if="canUpdate" class="warranty-pane__footer">
      <el-button
        size="small"
        type="primary"
        :loading="saving"
        :disabled="saving"
        @click="onSave"
      >
        更新质保
      </el-button>
    </div>
  </div>
</template>

<style scoped>
.warranty-pane {
  display: flex;
  min-width: 0;
  flex-direction: column;
  border-left: 1px solid var(--rd-line);
  background: #fcfdff;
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

.pane-heading__icon--warranty {
  background: #f1eaff;
  color: #7e32d7;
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

.warranty-form {
  display: grid;
  gap: 0;
  padding: 10px 14px 3px;
}

.warranty-form :deep(.el-form-item) {
  min-width: 0;
  margin-bottom: 7px;
}

.warranty-form :deep(.el-form-item__label) {
  margin-bottom: 3px;
  color: var(--rd-muted);
  font-size: 12px;
  line-height: 18px;
}

.warranty-details {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
  margin: 0;
  padding: 14px;
}

.warranty-details div {
  min-width: 0;
}

.warranty-details dt {
  margin-bottom: 4px;
  color: var(--rd-muted);
  font-size: 12px;
}

.warranty-details dd {
  margin: 0;
  overflow-wrap: anywhere;
  color: #26364f;
  font-size: 13px;
  line-height: 1.5;
}

.warranty-pane__footer {
  display: flex;
  min-height: 42px;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: auto;
  padding: 6px 10px 6px 14px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 62%, #fff);
  background: #fbfcfe;
}

.date-control {
  width: 100%;
}

@media (max-width: 760px) {
  .warranty-pane {
    border-top: 1px solid var(--rd-line);
    border-left: 0;
  }
}
</style>
