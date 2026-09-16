<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  CURRENCY_CONFIG,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
  type SupplierPublic,
} from '@ruiding/shared';
import { createSupplier } from '../api/supplier';
import { formatApiError } from '../lib/api-error';

const props = defineProps<{
  modelValue: boolean;
  /** 弹窗标题里的业务上下文，例如"采购单"。 */
  context?: string;
  initialName?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  created: [value: SupplierPublic];
}>();

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const saving = ref(false);
const errorMessage = ref('');
const form = ref({
  name: '',
  contactName: '',
  contactPhone: '',
  contactEmail: '',
  defaultCurrency: 'CNY' as CurrencyCode,
  remark: '',
});

function reset() {
  form.value = {
    name: props.initialName?.trim() || '',
    contactName: '',
    contactPhone: '',
    contactEmail: '',
    defaultCurrency: 'CNY',
    remark: '',
  };
  errorMessage.value = '';
}

watch(open, (value) => {
  if (value) reset();
});

async function onSubmit() {
  const name = form.value.name.trim();
  if (!name) {
    errorMessage.value = '请填写供应商名称';
    return;
  }

  saving.value = true;
  errorMessage.value = '';
  try {
    const created = await createSupplier({
      name,
      countryRegion: 'CN',
      contactName: form.value.contactName.trim() || null,
      contactPhone: form.value.contactPhone.trim() || null,
      contactEmail: form.value.contactEmail.trim() || null,
      defaultCurrency: form.value.defaultCurrency,
      remark: form.value.remark.trim() || null,
    });
    emit('created', created);
    open.value = false;
    ElMessage.success('供应商创建成功并已选中');
  } catch (error) {
    errorMessage.value = formatApiError(error, '新建供应商失败');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-dialog
    v-model="open"
    :title="context ? `${context} - 新建供应商` : '新建供应商'"
    append-to-body
    width="480px"
  >
    <el-alert
      v-if="errorMessage"
      type="error"
      :title="errorMessage"
      show-icon
      :closable="false"
      style="margin-bottom: 12px"
    />
    <el-form label-position="top">
      <el-form-item label="供应商名称" required>
        <el-input
          v-model="form.name"
          placeholder="例如：北京华仪科创仪器有限公司"
          maxlength="100"
          clearable
        />
      </el-form-item>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px">
        <el-form-item label="联系人姓名">
          <el-input v-model="form.contactName" placeholder="选填" maxlength="50" />
        </el-form-item>
        <el-form-item label="联系电话">
          <el-input v-model="form.contactPhone" placeholder="选填" maxlength="50" />
        </el-form-item>
      </div>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px">
        <el-form-item label="联系邮箱">
          <el-input v-model="form.contactEmail" placeholder="选填" maxlength="100" />
        </el-form-item>
        <el-form-item label="默认币种" required>
          <el-select v-model="form.defaultCurrency" style="width: 100%">
            <el-option
              v-for="code in SUPPORTED_CURRENCIES"
              :key="code"
              :label="`${code} - ${CURRENCY_CONFIG[code].name} (${CURRENCY_CONFIG[code].symbol})`"
              :value="code"
            />
          </el-select>
        </el-form-item>
      </div>
      <el-form-item label="备注">
        <el-input
          v-model="form.remark"
          type="textarea"
          :rows="2"
          maxlength="500"
          placeholder="选填，主营产品或合作背景"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="open = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="onSubmit">保存并选用</el-button>
    </template>
  </el-dialog>
</template>
