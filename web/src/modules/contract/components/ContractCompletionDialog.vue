<script setup lang="ts">
import { ref, watch } from 'vue';
import type { ContractCompletionCheck } from '@ruiding/shared';

const props = defineProps<{
  modelValue: boolean;
  completionCheck: ContractCompletionCheck | null;
  completionSaving: boolean;
  isAdmin: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'confirm', payload: { note: string; override: boolean }): void;
}>();

const note = ref('');
const override = ref(false);

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      note.value = '';
      override.value = false;
    }
  },
);

function onConfirm() {
  emit('confirm', {
    note: note.value,
    override: override.value,
  });
}
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    title="完成前检查"
    width="520px"
    append-to-body
    class="completion-check-dialog"
    :close-on-click-modal="!completionSaving"
    :close-on-press-escape="!completionSaving"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-alert
      :title="
        completionCheck?.isComplete
          ? '已检查完成，合同信息已填写完整。'
          : `发现 ${completionCheck?.missingItems.length ?? 0} 项待补充信息，请确认后继续。`
      "
      :type="completionCheck?.isComplete ? 'success' : 'warning'"
      :closable="false"
      show-icon
    />
    <ul v-if="completionCheck?.missingItems.length" class="completion-check-list">
      <li v-for="item in completionCheck.missingItems" :key="`${item.key}-${item.label}`">
        {{ item.label }}
      </li>
    </ul>
    <p v-else class="completion-check-complete">所有本次检查项均已填写。</p>

    <el-alert
      v-if="completionCheck && !completionCheck.payment.settled"
      title="款项未结清：普通用户不能完成；管理员可填写说明后提前完成。"
      type="warning"
      :closable="false"
      show-icon
      class="completion-payment-warning"
    />
    <el-form label-position="top" class="completion-check-form">
      <el-form-item
        :label="
          completionCheck && !completionCheck.payment.settled
            ? '提前完成说明'
            : '完成说明（可空）'
        "
      >
        <el-input
          v-model="note"
          type="textarea"
          :rows="3"
          :maxlength="2000"
          show-word-limit
          :placeholder="
            completionCheck && !completionCheck.payment.settled
              ? '请说明提前完成的原因'
              : '可记录本次完成说明'
          "
        />
      </el-form-item>
      <el-checkbox
        v-if="completionCheck && !completionCheck.payment.settled && isAdmin"
        v-model="override"
      >
        我已确认款项未结清，以管理员身份提前完成
      </el-checkbox>
    </el-form>
    <template #footer>
      <el-button :disabled="completionSaving" @click="emit('update:modelValue', false)"
        >返回检查</el-button
      >
      <el-button
        type="primary"
        :loading="completionSaving"
        :disabled="Boolean(completionCheck && !completionCheck.payment.settled && !isAdmin)"
        @click="onConfirm"
      >
        {{ completionCheck && !completionCheck.payment.settled ? '确认提前完成' : '确认完成' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.completion-check-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}

.completion-check-list li {
  position: relative;
  padding: 8px 10px 8px 27px;
  border: 1px solid #f1dfba;
  border-radius: var(--rd-radius);
  background: #fffaf0;
  color: #73531c;
  font-size: 13px;
  line-height: 1.5;
}

.completion-check-list li::before {
  position: absolute;
  top: 10px;
  left: 11px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #d28a11;
  content: '';
}

.completion-check-complete {
  margin: 14px 0;
  color: #197348;
  font-size: 13px;
}

.completion-payment-warning {
  margin: 14px 0 0;
}

.completion-check-form {
  margin-top: 14px;
}

.completion-check-form :deep(.el-form-item) {
  margin-bottom: 10px;
}
</style>
