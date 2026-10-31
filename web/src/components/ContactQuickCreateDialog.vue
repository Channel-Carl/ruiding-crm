<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { createContact, type ContactDetail } from '../api/contact';
import { ApiClientError } from '../api/client';
import { formatApiError } from '../lib/api-error';
import { fetchOrganizationSuggestions } from '../lib/org-search';
import { createAutocompleteSelection } from '../lib/autocomplete-selection';

const props = defineProps<{
  submitContact?: typeof createContact;
  fetchOrganizations?: typeof fetchOrganizationSuggestions;
  modelValue: boolean;
  /** 弹窗标题里的业务上下文，例如"合同实际使用者"、"销售机会"。 */
  context?: string;
  initialName?: string;
  defaultOrgId?: number;
  defaultOrgLabel?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  created: [value: ContactDetail];
}>();

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const saving = ref(false);
const errorMessage = ref('');
const form = ref({
  name: '',
  title: '',
  wechat: '',
  phone: '',
  email: '',
  organizationUnitId: null as number | null,
  organizationLabel: '',
  remark: '',
});

const organizationSelection = createAutocompleteSelection(() => {
  form.value.organizationUnitId = null;
});

function reset() {
  form.value = {
    name: props.initialName?.trim() || '',
    title: '',
    wechat: '',
    phone: '',
    email: '',
    organizationUnitId: props.defaultOrgId ?? null,
    organizationLabel: props.defaultOrgLabel?.trim() || '',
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

function onPickOrganization(item: { value: string; id: number }) {
  form.value.organizationUnitId = item.id;
  form.value.organizationLabel = item.value;
}

async function doCreate(confirmDuplicate = false) {
  return (props.submitContact ?? createContact)({
    name: form.value.name.trim(),
    title: form.value.title.trim() || null,
    wechat: form.value.wechat.trim() || null,
    phone: form.value.phone.trim() || null,
    email: form.value.email.trim() || null,
    remark: form.value.remark.trim() || null,
    confirmDuplicate,
    affiliation: form.value.organizationUnitId
      ? {
          organizationUnitId: form.value.organizationUnitId,
          isPrimary: true,
        }
      : undefined,
  });
}

async function onSubmit() {
  const name = form.value.name.trim();
  if (!name) {
    errorMessage.value = '请填写联系人姓名';
    return;
  }

  saving.value = true;
  errorMessage.value = '';
  try {
    const created = await doCreate(false);
    emit('created', created);
    open.value = false;
    ElMessage.success('联系人创建成功并已选用');
  } catch (error) {
    if (error instanceof ApiClientError && error.envelope.error.fields?.confirmDuplicate) {
      try {
        await ElMessageBox.confirm(
          `系统检测到可能存在同名联系人：${error.envelope.error.fields.similarNames}。仍要创建吗？`,
          '同名联系人预警',
          { confirmButtonText: '继续创建', cancelButtonText: '取消' },
        );
        const created = await doCreate(true);
        emit('created', created);
        open.value = false;
        ElMessage.success('联系人创建成功并已选用');
      } catch (retryError) {
        if (retryError instanceof ApiClientError) {
          errorMessage.value = formatApiError(retryError, '新建联系人失败');
        }
      }
    } else {
      errorMessage.value = formatApiError(error, '新建联系人失败');
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-dialog
    v-model="open"
    :title="context ? `${context} - 新建联系人` : '新建联系人'"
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
      <el-form-item label="姓名" required>
        <el-input v-model="form.name" placeholder="例如：李教授、张老师" maxlength="50" clearable />
      </el-form-item>
      <el-form-item label="所属机构（选填）">
        <el-autocomplete
          v-model="form.organizationLabel"
          v-bind="organizationSelection.events"
          :fetch-suggestions="props.fetchOrganizations ?? fetchOrganizationSuggestions"
          placeholder="搜索机构名称"
          clearable
          style="width: 100%"
          @select="onPickOrganization"
        />
      </el-form-item>
      <div class="form-grid">
        <el-form-item label="联系电话">
          <el-input v-model="form.phone" placeholder="手机或座机" maxlength="50" />
        </el-form-item>
        <el-form-item label="电子邮箱">
          <el-input v-model="form.email" placeholder="业务邮箱" maxlength="100" />
        </el-form-item>
      </div>
      <el-form-item label="职称"><el-input v-model="form.title" maxlength="100" /></el-form-item>
      <el-form-item label="微信"><el-input v-model="form.wechat" maxlength="100" /></el-form-item>
      <el-form-item label="备注">
        <el-input
          v-model="form.remark"
          type="textarea"
          :rows="2"
          maxlength="500"
          placeholder="选填，职务、课题组、使用习惯等"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="open = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="onSubmit">保存并选用</el-button>
    </template>
  </el-dialog>
</template>
