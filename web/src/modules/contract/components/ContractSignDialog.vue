<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{
  modelValue: boolean;
  initialDate: string;
  loading?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'confirm', signDate: string | null): void;
}>();

// Element Plus clears the picker to `null`, so the cleared state must stay
// distinct from "no value supplied" and reach the parent as an explicit null.
const date = ref<string | null>(props.initialDate);

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      date.value = props.initialDate;
    }
  },
);

function onConfirm() {
  emit('confirm', date.value);
}
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    title="确认签署日期"
    width="420px"
    append-to-body
    class="date-action-dialog"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <p class="date-dialog-note">选择合同正式签署日期，保存后将进入已签署状态。</p>
    <el-form label-position="top">
      <el-form-item label="签署日期">
        <el-date-picker
          v-model="date"
          type="date"
          format="YYYY/MM/DD"
          value-format="YYYY-MM-DD"
          placeholder="选择签署日期"
          popper-class="rd-date-popper"
          class="date-control date-control--large"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button type="primary" :loading="loading" @click="onConfirm">确认签署</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.date-dialog-note {
  margin: 0 0 16px;
  color: var(--rd-ink-soft);
  font-size: 13px;
  line-height: 1.5;
}

.date-control {
  width: 100%;
}

.date-control--large {
  width: 100%;
}
</style>
