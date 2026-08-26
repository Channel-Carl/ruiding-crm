<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  SERVICE_CASE_TYPE_LABELS,
  isServiceCaseDone,
  labelOf,
  serviceCaseDoneLabel,
} from '@ruiding/shared';
import {
  closeServiceCase,
  getServiceCase,
  patchServiceCase,
  resolveServiceCase,
} from '../../api/service-case';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('service'));

const detail = ref<Awaited<ReturnType<typeof getServiceCase>> | null>(null);
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const notFound = ref(false);

const editForm = ref({
  subject: '',
  type: 'repair',
  problemDescription: '',
  scheduledAt: '',
});

const isDone = computed(() => detail.value && isServiceCaseDone(detail.value.status));
const isCancelled = computed(() => detail.value?.status === 'cancelled');
const isEditable = computed(() => canEdit.value && detail.value && !isDone.value && !isCancelled.value);

function formatScheduledInput(value: string | null): string {
  if (!value) return '';
  return value.replace('T', ' ').slice(0, 16);
}

function formatScheduledDisplay(value: string | null): string {
  if (!value) return '—';
  return value.replace('T', ' ').slice(0, 16);
}

function syncEditForm() {
  if (!detail.value) return;
  editForm.value = {
    subject: detail.value.subject,
    type: detail.value.type,
    problemDescription: detail.value.problemDescription,
    scheduledAt: formatScheduledInput(detail.value.scheduledAt),
  };
}

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  try {
    detail.value = await getServiceCase(Number(route.params.id));
    syncEditForm();
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) notFound.value = true;
    else
      errorMessage.value =
        error instanceof ApiClientError ? error.envelope.error.message : '无法加载售后详情';
  } finally {
    loading.value = false;
  }
}

onMounted(load);

async function onSave() {
  if (!detail.value || !isEditable.value) return;
  saving.value = true;
  try {
    const updated = await patchServiceCase(detail.value.id, {
      subject: editForm.value.subject.trim() || detail.value.subject,
      type: editForm.value.type,
      problemDescription: editForm.value.problemDescription.trim() || detail.value.problemDescription,
      scheduledAt: editForm.value.scheduledAt
        ? new Date(editForm.value.scheduledAt).toISOString()
        : null,
      rowVersion: detail.value.rowVersion,
    }) as Awaited<ReturnType<typeof getServiceCase>> & { schedulingWarnings?: string[] };
    if (updated.schedulingWarnings?.length) {
      ElMessage.warning(updated.schedulingWarnings.join('；'));
    }
    detail.value = updated;
    syncEditForm();
    ElMessage.success('已保存');
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '保存失败');
  } finally {
    saving.value = false;
  }
}

async function onMarkDone() {
  if (!detail.value || !isEditable.value) return;
  try {
    const resolved = await resolveServiceCase(detail.value.id, {
      resolution: '已完成',
      rowVersion: detail.value.rowVersion,
    });
    detail.value = await closeServiceCase(resolved.id, resolved.rowVersion);
    syncEditForm();
    ElMessage.success('已标记完成');
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}
</script>

<template>
  <div>
    <el-button link @click="router.push('/service-cases')">← 返回列表</el-button>
    <el-alert v-if="notFound" title="售后记录不存在" type="warning" :closable="false" show-icon />
    <el-alert v-else-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="8" animated />
    <template v-else-if="detail">
      <el-card>
        <template #header>
          <div class="header-row">
            <span>{{ detail.subject }}</span>
            <div v-if="isEditable" class="actions">
              <el-button size="small" type="success" @click="onMarkDone">标记完成</el-button>
              <el-button size="small" type="primary" :loading="saving" @click="onSave">保存</el-button>
            </div>
          </div>
        </template>

        <el-form v-if="isEditable" label-position="top" class="form-grid">
          <el-form-item label="主题">
            <el-input v-model="editForm.subject" />
          </el-form-item>
          <el-form-item label="设备名称">
            <el-input :model-value="detail.assetName ?? '—'" disabled />
          </el-form-item>
          <el-form-item label="产品序列号">
            <el-input :model-value="detail.serialNo ?? '—'" disabled />
            <router-link v-if="detail.assetId" class="asset-link" :to="`/assets/${detail.assetId}`">
              查看设备台账
            </router-link>
          </el-form-item>
          <el-form-item label="售后类型">
            <el-select v-model="editForm.type" style="width: 100%">
              <el-option
                v-for="(label, key) in SERVICE_CASE_TYPE_LABELS"
                :key="key"
                :label="label"
                :value="key"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="状态">
            <el-input :model-value="serviceCaseDoneLabel(detail.status)" disabled />
          </el-form-item>
          <el-form-item label="预约时间">
            <el-input v-model="editForm.scheduledAt" placeholder="年-月-日 时:分，可空" />
          </el-form-item>
          <el-form-item label="问题描述" class="full">
            <el-input v-model="editForm.problemDescription" type="textarea" :rows="5" />
          </el-form-item>
        </el-form>

        <el-descriptions v-else :column="2" border>
          <el-descriptions-item label="主题">{{ detail.subject }}</el-descriptions-item>
          <el-descriptions-item label="设备名称">{{ detail.assetName ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="产品序列号">
            <router-link v-if="detail.assetId" :to="`/assets/${detail.assetId}`">
              {{ detail.serialNo ?? '—' }}
            </router-link>
            <span v-else>{{ detail.serialNo ?? '—' }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="售后类型">
            {{ labelOf(SERVICE_CASE_TYPE_LABELS, detail.type) }}
          </el-descriptions-item>
          <el-descriptions-item label="状态">
            {{ serviceCaseDoneLabel(detail.status) }}
          </el-descriptions-item>
          <el-descriptions-item label="预约时间">
            {{ formatScheduledDisplay(detail.scheduledAt) }}
          </el-descriptions-item>
          <el-descriptions-item label="问题描述" :span="2">
            {{ detail.problemDescription }}
          </el-descriptions-item>
        </el-descriptions>
      </el-card>
    </template>
  </div>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}
.form-grid .full {
  grid-column: 1 / -1;
}
.asset-link {
  display: inline-block;
  margin-top: 6px;
  font-size: 13px;
}
@media (max-width: 720px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
