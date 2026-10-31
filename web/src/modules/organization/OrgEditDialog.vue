<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { OrganizationUnitPublic } from '@ruiding/shared';
import {
  ORGANIZATION_IMPORTANCE,
  ORGANIZATION_IMPORTANCE_LABELS,
  ORGANIZATION_TYPES,
  ORGANIZATION_TYPE_LABELS,
  labelOf,
} from '@ruiding/shared';
import { patchOrg } from '../../api/organization';
import { ApiClientError } from '../../api/client';
import { formatApiError } from '../../lib/api-error';

type OrgDetail = OrganizationUnitPublic & {
  aliases: Array<{ id: number; alias: string }>;
  topicIds: number[];
  children: OrganizationUnitPublic[];
};

const props = defineProps<{ open: boolean; org: OrgDetail | null }>();
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'saved'): void }>();

const saving = ref(false);
const form = reactive({
  name: '',
  shortName: '',
  type: 'university' as OrganizationUnitPublic['type'],
  province: '',
  city: '',
  address: '',
  website: '',
  importance: 'normal' as OrganizationUnitPublic['importance'],
  isInternal: false,
  remark: '',
});

watch(
  () => props.open,
  (open) => {
    if (!open || !props.org) return;
    form.name = props.org.name;
    form.shortName = props.org.shortName ?? '';
    form.type = props.org.type;
    form.province = props.org.province ?? '';
    form.city = props.org.city ?? '';
    form.address = props.org.address ?? '';
    form.website = props.org.website ?? '';
    form.importance = props.org.importance;
    form.isInternal = props.org.isInternal;
    form.remark = props.org.remark ?? '';
  },
);

function close() {
  emit('update:open', false);
}

async function onSave(confirmSimilar = false) {
  if (!props.org || saving.value) return;
  saving.value = true;
  try {
    await patchOrg(props.org.id, {
      name: form.name.trim() || undefined,
      shortName: form.shortName.trim() || null,
      type: form.type,
      province: form.province.trim() || null,
      city: form.city.trim() || null,
      address: form.address.trim() || null,
      website: form.website.trim() || null,
      importance: form.importance,
      isInternal: form.isInternal,
      remark: form.remark.trim() || null,
      rowVersion: props.org.rowVersion,
      confirmSimilar: confirmSimilar || undefined,
    });
    ElMessage.success('机构已更新');
    close();
    emit('saved');
  } catch (error) {
    if (
      error instanceof ApiClientError &&
      error.envelope.error.fields?.confirmSimilar &&
      !confirmSimilar
    ) {
      try {
        await ElMessageBox.confirm(
          `同级已有：${error.envelope.error.fields.similarNames}。仍要保存吗？`,
          '近似名称',
        );
        await onSave(true);
      } catch {
        /* cancelled */
      }
    } else {
      ElMessage.error(formatApiError(error, '保存失败'));
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-dialog
    :model-value="open"
    title="编辑机构"
    width="520px"
    append-to-body
    @update:model-value="emit('update:open', $event)"
  >
    <el-form label-position="top">
      <el-form-item label="名称"
        ><el-input v-model="form.name" data-testid="org-edit-name"
      /></el-form-item>
      <div class="form-grid">
        <el-form-item label="简称"
          ><el-input v-model="form.shortName" placeholder="可空"
        /></el-form-item>
        <el-form-item label="类型">
          <el-select v-model="form.type">
            <el-option
              v-for="item in ORGANIZATION_TYPES"
              :key="item"
              :label="labelOf(ORGANIZATION_TYPE_LABELS, item)"
              :value="item"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="省份"
          ><el-input v-model="form.province" placeholder="可空"
        /></el-form-item>
        <el-form-item label="城市"
          ><el-input v-model="form.city" placeholder="可空"
        /></el-form-item>
        <el-form-item label="客户级别">
          <el-select v-model="form.importance">
            <el-option
              v-for="item in ORGANIZATION_IMPORTANCE"
              :key="item"
              :label="labelOf(ORGANIZATION_IMPORTANCE_LABELS, item)"
              :value="item"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="网站"
          ><el-input v-model="form.website" placeholder="可空"
        /></el-form-item>
      </div>
      <el-form-item label="地址"
        ><el-input v-model="form.address" placeholder="可空"
      /></el-form-item>
      <el-form-item label="备注"
        ><el-input v-model="form.remark" type="textarea" :rows="2" placeholder="可空"
      /></el-form-item>
      <el-checkbox v-model="form.isInternal">内部机构（自己公司，不算客户）</el-checkbox>
    </el-form>
    <template #footer>
      <el-button @click="close">取消</el-button>
      <el-button type="primary" :loading="saving" data-testid="org-edit-save" @click="onSave()"
        >保存</el-button
      >
    </template>
  </el-dialog>
</template>

<style scoped>
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}
@media (max-width: 640px) {
  .form-grid { grid-template-columns: 1fr; }
}
</style>
