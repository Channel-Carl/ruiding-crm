<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  ORGANIZATION_IMPORTANCE,
  ORGANIZATION_IMPORTANCE_LABELS,
  ORGANIZATION_TYPES,
  ORGANIZATION_TYPE_LABELS,
  labelOf,
  type OrganizationImportance,
  type OrganizationType,
  type OrganizationUnitPublic,
} from '@ruiding/shared';
import { createOrg } from '../api/organization';
import { ApiClientError } from '../api/client';
import { formatApiError } from '../lib/api-error';

const props = defineProps<{
  modelValue: boolean;
  /** 弹窗标题里的业务上下文，例如"合同甲方"、"销售机会"。 */
  context?: string;
  initialName?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  created: [value: OrganizationUnitPublic];
}>();

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const saving = ref(false);
const errorMessage = ref('');
const form = ref({
  name: '',
  shortName: '',
  type: 'university' as OrganizationType,
  importance: 'normal' as OrganizationImportance,
  province: '',
  city: '',
  remark: '',
});

function reset() {
  form.value = {
    name: props.initialName?.trim() || '',
    shortName: '',
    type: 'university',
    importance: 'normal',
    province: '',
    city: '',
    remark: '',
  };
  errorMessage.value = '';
}

watch(open, (value) => {
  if (value) reset();
});

watch(
  () => props.initialName,
  (val) => {
    if (val && open.value && !form.value.name) {
      form.value.name = val.trim();
    }
  },
);

async function doCreate(confirmSimilar = false) {
  return createOrg({
    name: form.value.name.trim(),
    shortName: form.value.shortName.trim() || null,
    type: form.value.type,
    importance: form.value.importance,
    province: form.value.province.trim() || null,
    city: form.value.city.trim() || null,
    remark: form.value.remark.trim() || null,
    confirmSimilar,
  });
}

async function onSubmit() {
  const name = form.value.name.trim();
  if (!name) {
    errorMessage.value = '请填写机构名称';
    return;
  }

  saving.value = true;
  errorMessage.value = '';
  try {
    const created = await doCreate(false);
    emit('created', created);
    open.value = false;
    ElMessage.success('机构创建成功并已选用');
  } catch (error) {
    if (error instanceof ApiClientError && error.envelope.error.fields?.confirmSimilar) {
      try {
        await ElMessageBox.confirm(
          `系统检测到可能存在相似机构：${error.envelope.error.fields.similarNames}。仍要创建吗？`,
          '相似机构预警',
          { confirmButtonText: '继续创建', cancelButtonText: '取消' },
        );
        const created = await doCreate(true);
        emit('created', created);
        open.value = false;
        ElMessage.success('机构创建成功并已选用');
      } catch (retryError) {
        if (retryError instanceof ApiClientError) {
          errorMessage.value = formatApiError(retryError, '新建机构失败');
        }
      }
    } else {
      errorMessage.value = formatApiError(error, '新建机构失败');
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-dialog
    v-model="open"
    :title="context ? `${context} - 新建机构` : '新建机构'"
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
      <el-form-item label="机构名称" required>
        <el-input
          v-model="form.name"
          placeholder="例如：清华大学生命科学学院"
          maxlength="100"
          clearable
        />
      </el-form-item>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px">
        <el-form-item label="机构类型" required>
          <el-select v-model="form.type" style="width: 100%">
            <el-option
              v-for="item in ORGANIZATION_TYPES"
              :key="item"
              :label="labelOf(ORGANIZATION_TYPE_LABELS, item)"
              :value="item"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="客户级别" required>
          <el-select v-model="form.importance" style="width: 100%">
            <el-option
              v-for="item in ORGANIZATION_IMPORTANCE"
              :key="item"
              :label="labelOf(ORGANIZATION_IMPORTANCE_LABELS, item)"
              :value="item"
            />
          </el-select>
        </el-form-item>
      </div>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px">
        <el-form-item label="省份">
          <el-input v-model="form.province" placeholder="例如：北京" maxlength="50" />
        </el-form-item>
        <el-form-item label="城市">
          <el-input v-model="form.city" placeholder="例如：海淀区" maxlength="50" />
        </el-form-item>
      </div>
      <el-form-item label="备注">
        <el-input
          v-model="form.remark"
          type="textarea"
          :rows="2"
          maxlength="500"
          placeholder="选填"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="open = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="onSubmit">保存并选用</el-button>
    </template>
  </el-dialog>
</template>
