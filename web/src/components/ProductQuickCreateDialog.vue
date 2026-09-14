<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { ProductPublic } from '@ruiding/shared';
import { createProduct } from '../api/catalog';
import { formatApiError } from '../lib/api-error';

const props = defineProps<{
  modelValue: boolean;
  /** 弹窗标题里的业务上下文，例如"采购""期初建账"。 */
  context?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  created: [value: ProductPublic];
}>();

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const saving = ref(false);
const errorMessage = ref('');
const form = ref({
  brand: '',
  model: '',
  name: '',
  unit: '',
  inventoryMode: '' as '' | 'serial' | 'batch',
  createsCustomerAsset: true,
});

function reset() {
  form.value = {
    brand: '',
    model: '',
    name: '',
    unit: '',
    inventoryMode: '',
    createsCustomerAsset: true,
  };
  errorMessage.value = '';
}

watch(open, (value) => {
  if (value) reset();
});

async function onSubmit() {
  const brand = form.value.brand.trim();
  const model = form.value.model.trim();
  if (!brand || !model) {
    errorMessage.value = '请填写品牌与型号';
    return;
  }
  if (!form.value.inventoryMode) {
    errorMessage.value = '请选择库存管理方式';
    return;
  }

  saving.value = true;
  errorMessage.value = '';
  try {
    const created = await createProduct({
      brand,
      model,
      name: form.value.name.trim() || `${brand} ${model}`,
      category: 'instrument',
      inventoryMode: form.value.inventoryMode,
      unit: form.value.unit.trim() || null,
      createsCustomerAsset: form.value.createsCustomerAsset,
    });
    emit('created', created);
    open.value = false;
    ElMessage.success('产品已加入产品库');
  } catch (error) {
    errorMessage.value = formatApiError(error, '新建产品失败');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-dialog
    v-model="open"
    :title="context ? `${context} - 新建产品` : '新建产品'"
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
      <el-form-item label="品牌" required>
        <el-input v-model="form.brand" maxlength="100" placeholder="例如：EcoFlux" />
      </el-form-item>
      <el-form-item label="型号" required>
        <el-input v-model="form.model" maxlength="100" placeholder="例如：EF-100" />
      </el-form-item>
      <el-form-item label="名称">
        <el-input v-model="form.name" maxlength="200" placeholder="可空，默认品牌 + 型号" />
      </el-form-item>
      <el-form-item label="库存管理方式" required>
        <el-select v-model="form.inventoryMode" placeholder="请选择模式" style="width: 100%">
          <el-option label="序列号实物 (一台一档、跟踪SN)" value="serial" />
          <el-option label="数量批次 (按数量收发，无SN)" value="batch" />
        </el-select>
      </el-form-item>
      <el-form-item label="计量单位">
        <el-input v-model="form.unit" maxlength="20" placeholder="例如：台、套、件、包、支" />
      </el-form-item>
      <el-form-item label="合同设备台账">
        <div style="display: flex; align-items: center; gap: 10px">
          <el-switch v-model="form.createsCustomerAsset" />
          <span style="color: var(--rd-muted); font-size: 13px">
            合同签署后是否在设备台账中自动生成客户设备占位
          </span>
        </div>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="open = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="onSubmit">保存</el-button>
    </template>
  </el-dialog>
</template>
