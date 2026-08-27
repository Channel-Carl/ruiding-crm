<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { ArrowLeft, Box, EditPen, MoreFilled } from '@element-plus/icons-vue';
import type { ServiceActionPublic } from '@ruiding/shared';
import {
  SERVICE_CASE_TYPE_LABELS,
  SERVICE_STATUS_LABELS,
  formatServiceCaseRegion,
  isServiceCaseDone,
  labelOf,
  serviceCaseDoneLabel,
} from '@ruiding/shared';
import { getAsset, type AssetDetail } from '../../api/asset';
import {
  closeServiceCase,
  getServiceCase,
  listServiceActions,
  patchServiceCase,
  resolveServiceCase,
} from '../../api/service-case';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

type ProgressStep = {
  key: string;
  label: string;
  time?: string;
  done: boolean;
  current?: boolean;
};

const ACTION_LABELS: Record<string, string> = {
  diagnosis: '远程诊断',
  communication: '电话确认',
  onsite: '上门排查',
  remote: '远程处理',
  repair: '维修处理',
  calibration: '校准处理',
  training: '培训服务',
  shipment: '配件发货',
  note: '备注记录',
  other: '其他处理',
};

const LIFECYCLE_LABELS: Record<string, string> = {
  planned: '计划中',
  delivering: '交付中',
  installing: '安装中',
  active: '在用',
  repairing: '维修中',
  idle: '闲置',
  transferred: '已调拨',
  retired: '已退役',
};

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('service'));

const detail = ref<Awaited<ReturnType<typeof getServiceCase>> | null>(null);
const asset = ref<AssetDetail | null>(null);
const actions = ref<ServiceActionPublic[]>([]);
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const notFound = ref(false);
const editingBasic = ref(false);
const editingDesc = ref(false);

const editForm = ref({
  subject: '',
  type: 'repair',
  problemDescription: '',
  scheduledAt: '',
  province: '',
  city: '',
  address: '',
  isOnline: false,
});

const isDone = computed(() => detail.value && isServiceCaseDone(detail.value.status));
const isCancelled = computed(() => detail.value?.status === 'cancelled');
const isEditable = computed(() => canEdit.value && detail.value && !isDone.value && !isCancelled.value);

const statusSummary = computed(() => {
  if (!detail.value) return { label: '—', tone: 'pending' as const };
  if (detail.value.status === 'cancelled') return { label: '已取消', tone: 'muted' as const };
  if (isServiceCaseDone(detail.value.status)) return { label: '已完成', tone: 'done' as const };
  if (detail.value.status === 'in_progress') return { label: '进行中', tone: 'active' as const };
  return { label: '未完成', tone: 'pending' as const };
});

const nextStepText = computed(() => {
  if (!detail.value || isDone.value || isCancelled.value) return '';
  if (detail.value.isOnline) return '本工单为线上服务，工程师将远程协助处理，无需现场到场。';
  if (detail.value.scheduledAt) {
    return `工程师将于预约时间 ${formatScheduledDisplay(detail.value.scheduledAt)} 上门排查，请提前确认实验室可进入。`;
  }
  const region = formatServiceCaseRegion(detail.value);
  if (region !== '—') return `请与客户确认到场时间，服务地点：${region}。`;
  return '请补充预约时间或服务地区，便于安排工程师上门。';
});

const progressSteps = computed<ProgressStep[]>(() => {
  if (!detail.value) return [];
  const steps: ProgressStep[] = [
    {
      key: 'created',
      label: '创建售后工单',
      time: detail.value.reportedAt,
      done: true,
    },
  ];
  const activeActions = actions.value.filter((item) => !item.voidedAt);
  for (const action of [...activeActions].reverse()) {
    steps.push({
      key: `action-${action.id}`,
      label: ACTION_LABELS[action.actionType] ?? action.description,
      time: action.actionAt,
      done: true,
    });
  }
  if (!isDone.value && !isCancelled.value) {
    steps.push({
      key: 'pending',
      label: detail.value.scheduledAt ? '待工程师处理' : '待安排服务',
      done: false,
      current: true,
    });
  }
  if (isDone.value) {
    steps.push({
      key: 'done',
      label: '完成处理',
      time: detail.value.closedAt ?? detail.value.resolvedAt ?? undefined,
      done: true,
      current: true,
    });
  }
  return steps;
});

function formatScheduledInput(value: string | null): string {
  if (!value) return '';
  return value.replace('T', ' ').slice(0, 16);
}

function formatScheduledDisplay(value: string | null): string {
  if (!value) return '—';
  return value.replace('T', ' ').slice(0, 16);
}

function formatDateTime(value: string | null | undefined): string {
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
    province: detail.value.province ?? '',
    city: detail.value.city ?? '',
    address: detail.value.address ?? '',
    isOnline: detail.value.isOnline === true,
  };
}

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  try {
    const id = Number(route.params.id);
    detail.value = await getServiceCase(id);
    syncEditForm();
    const [assetData, actionData] = await Promise.all([
      getAsset(detail.value.assetId).catch(() => null),
      listServiceActions(id).catch(() => ({ items: [] as ServiceActionPublic[] })),
    ]);
    asset.value = assetData;
    actions.value = actionData.items;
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

function cancelBasicEdit() {
  syncEditForm();
  editingBasic.value = false;
}

function cancelDescEdit() {
  syncEditForm();
  editingDesc.value = false;
}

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
      province: editForm.value.isOnline ? null : editForm.value.province.trim() || null,
      city: editForm.value.isOnline ? null : editForm.value.city.trim() || null,
      address: editForm.value.isOnline ? null : editForm.value.address.trim() || null,
      isOnline: editForm.value.isOnline || null,
      rowVersion: detail.value.rowVersion,
    }) as Awaited<ReturnType<typeof getServiceCase>> & { schedulingWarnings?: string[] };
    if (updated.schedulingWarnings?.length) {
      ElMessage.warning(updated.schedulingWarnings.join('；'));
    }
    detail.value = updated;
    syncEditForm();
    editingBasic.value = false;
    editingDesc.value = false;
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
    await load();
    ElMessage.success('已标记完成');
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}
</script>

<template>
  <div class="svc-detail-page">
    <button type="button" class="back-link" @click="router.push('/service-cases')">
      <el-icon><ArrowLeft /></el-icon>
      返回列表
    </button>

    <el-alert v-if="notFound" title="售后记录不存在" type="warning" :closable="false" show-icon />
    <el-alert v-else-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="10" animated />

    <template v-else-if="detail">
      <header class="detail-head">
        <div class="detail-head__main">
          <h1>{{ detail.subject }}</h1>
          <p class="detail-head__meta">
            创建于 {{ formatDateTime(detail.createdAt) }} · {{ detail.caseNo }}
          </p>
        </div>
        <div v-if="isEditable" class="detail-head__actions">
          <el-button type="success" @click="onMarkDone">标记完成</el-button>
          <el-button type="primary" :loading="saving" @click="onSave">保存</el-button>
          <el-dropdown trigger="click">
            <el-button :icon="MoreFilled" />
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item @click="router.push(`/assets/${detail.assetId}`)">
                  查看关联设备
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>

      <section class="summary-strip" aria-label="工单摘要">
        <div class="summary-card">
          <span class="summary-card__label">状态</span>
          <strong class="summary-card__value" :class="`tone-${statusSummary.tone}`">
            <span class="status-dot" :class="`tone-${statusSummary.tone}`" />
            {{ statusSummary.label }}
          </strong>
        </div>
        <div class="summary-card">
          <span class="summary-card__label">售后类型</span>
          <strong class="summary-card__value">{{ labelOf(SERVICE_CASE_TYPE_LABELS, detail.type) }}</strong>
        </div>
        <div class="summary-card">
          <span class="summary-card__label">预约时间</span>
          <strong class="summary-card__value">{{ formatScheduledDisplay(detail.scheduledAt) }}</strong>
        </div>
        <div class="summary-card">
          <span class="summary-card__label">地区</span>
          <strong class="summary-card__value">{{ formatServiceCaseRegion(detail) }}</strong>
        </div>
      </section>

      <div class="detail-grid">
        <div class="detail-main">
          <section class="panel">
            <div class="panel__head">
              <h2>基础信息</h2>
              <el-button
                v-if="isEditable && !editingBasic"
                link
                type="primary"
                :icon="EditPen"
                @click="editingBasic = true"
              >
                编辑
              </el-button>
              <div v-else-if="isEditable && editingBasic" class="panel__head-actions">
                <el-button link @click="cancelBasicEdit">取消</el-button>
                <el-button link type="primary" :loading="saving" @click="onSave">保存</el-button>
              </div>
            </div>

            <div v-if="!editingBasic || !isEditable" class="info-grid">
              <div class="info-item">
                <span class="info-item__label">主题</span>
                <span class="info-item__value">{{ detail.subject }}</span>
              </div>
              <div class="info-item">
                <span class="info-item__label">产品序列号</span>
                <span class="info-item__value">{{ detail.serialNo ?? '—' }}</span>
              </div>
              <div class="info-item">
                <span class="info-item__label">售后类型</span>
                <span class="info-item__value">{{ labelOf(SERVICE_CASE_TYPE_LABELS, detail.type) }}</span>
              </div>
              <div class="info-item">
                <span class="info-item__label">状态</span>
                <span class="info-item__value">{{ serviceCaseDoneLabel(detail.status) }}</span>
              </div>
              <div class="info-item">
                <span class="info-item__label">预约时间</span>
                <span class="info-item__value">{{ formatScheduledDisplay(detail.scheduledAt) }}</span>
              </div>
              <div class="info-item">
                <span class="info-item__label">地区</span>
                <span class="info-item__value">{{ formatServiceCaseRegion(detail) }}</span>
              </div>
            </div>

            <el-form v-else label-position="top" class="edit-grid">
              <el-form-item label="主题">
                <el-input v-model="editForm.subject" />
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
              <el-form-item label="预约时间">
                <el-input v-model="editForm.scheduledAt" placeholder="年-月-日 时:分，可空" />
              </el-form-item>
              <el-form-item label="服务方式">
                <el-switch v-model="editForm.isOnline" active-text="线上（无需到场）" />
              </el-form-item>
              <template v-if="!editForm.isOnline">
                <el-form-item label="省份">
                  <el-input v-model="editForm.province" placeholder="可空" />
                </el-form-item>
                <el-form-item label="城市">
                  <el-input v-model="editForm.city" placeholder="可空" />
                </el-form-item>
                <el-form-item label="详细地址" class="full">
                  <el-input v-model="editForm.address" placeholder="可空" />
                </el-form-item>
              </template>
            </el-form>
          </section>

          <section class="panel">
            <div class="panel__head">
              <h2>问题描述</h2>
              <el-button
                v-if="isEditable && !editingDesc"
                link
                type="primary"
                :icon="EditPen"
                @click="editingDesc = true"
              >
                编辑
              </el-button>
              <div v-else-if="isEditable && editingDesc" class="panel__head-actions">
                <el-button link @click="cancelDescEdit">取消</el-button>
                <el-button link type="primary" :loading="saving" @click="onSave">保存</el-button>
              </div>
            </div>
            <p v-if="!editingDesc || !isEditable" class="problem-text">{{ detail.problemDescription }}</p>
            <el-input
              v-else
              v-model="editForm.problemDescription"
              type="textarea"
              :rows="5"
              placeholder="问题描述"
            />
          </section>

          <el-alert
            v-if="nextStepText"
            class="next-step"
            :title="`下一步：${nextStepText}`"
            type="info"
            :closable="false"
            show-icon
          />
        </div>

        <aside class="detail-side">
          <section class="panel asset-card">
            <h2>关联设备</h2>
            <router-link :to="`/assets/${detail.assetId}`" class="asset-link">
              <span class="asset-thumb">
                <el-icon :size="28"><Box /></el-icon>
              </span>
              <div class="asset-meta">
                <strong>{{ detail.assetName ?? '设备' }}</strong>
                <span>{{ detail.serialNo ?? '无序列号' }}</span>
                <el-tag v-if="asset" size="small" effect="plain">
                  {{ LIFECYCLE_LABELS[asset.lifecycleStatus] ?? asset.lifecycleStatus }}
                </el-tag>
              </div>
            </router-link>
          </section>

          <section class="panel">
            <h2>处理进度</h2>
            <ol class="timeline">
              <li
                v-for="step in progressSteps"
                :key="step.key"
                class="timeline__item"
                :class="{ 'is-done': step.done, 'is-current': step.current }"
              >
                <span class="timeline__dot" />
                <div class="timeline__body">
                  <strong>{{ step.label }}</strong>
                  <span v-if="step.time" class="timeline__time">{{ formatDateTime(step.time) }}</span>
                </div>
              </li>
            </ol>
            <p v-if="!isDone && !isCancelled" class="timeline-hint">
              当前状态：{{ labelOf(SERVICE_STATUS_LABELS, detail.status) }}
            </p>
          </section>
        </aside>
      </div>
    </template>
  </div>
</template>

<style scoped>
.svc-detail-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.back-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--rd-muted);
  font-size: 13px;
  cursor: pointer;
}

.back-link:hover {
  color: var(--rd-accent);
}

.detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.detail-head h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 600;
  color: var(--rd-ink);
}

.detail-head__meta {
  margin: 6px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.detail-head__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.summary-card {
  padding: 14px 16px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}

.summary-card__label {
  display: block;
  margin-bottom: 6px;
  color: var(--rd-muted);
  font-size: 12px;
}

.summary-card__value {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 16px;
  color: var(--rd-ink);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.tone-pending .status-dot,
.tone-pending {
  color: #ff7d00;
}

.tone-pending.status-dot {
  background: #ff7d00;
}

.tone-active .status-dot,
.tone-active {
  color: #165dff;
}

.tone-active.status-dot {
  background: #165dff;
}

.tone-done .status-dot,
.tone-done {
  color: #00b42a;
}

.tone-done.status-dot {
  background: #00b42a;
}

.tone-muted {
  color: var(--rd-muted);
}

.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(280px, 0.8fr);
  gap: 16px;
  align-items: start;
}

.detail-main,
.detail-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.panel {
  padding: 16px 18px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}

.panel h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--rd-ink);
}

.panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 14px;
}

.panel__head-actions {
  display: flex;
  gap: 4px;
}

.info-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 20px;
}

.info-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.info-item__label {
  color: var(--rd-muted);
  font-size: 12px;
}

.info-item__value {
  color: var(--rd-ink);
  font-size: 14px;
  word-break: break-word;
}

.edit-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}

.edit-grid .full {
  grid-column: 1 / -1;
}

.problem-text {
  margin: 0;
  color: var(--rd-ink-soft);
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.next-step {
  --el-alert-padding: 12px 14px;
}

.asset-link {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
  padding: 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: var(--rd-paper);
  color: inherit;
  text-decoration: none;
}

.asset-link:hover {
  border-color: color-mix(in srgb, var(--rd-accent) 35%, var(--rd-line));
}

.asset-thumb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--rd-accent) 8%, var(--rd-paper));
  color: var(--rd-accent);
}

.asset-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.asset-meta strong {
  color: var(--rd-ink);
  font-size: 14px;
}

.asset-meta span {
  color: var(--rd-muted);
  font-size: 12px;
}

.timeline {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
}

.timeline__item {
  position: relative;
  display: flex;
  gap: 10px;
  padding-bottom: 18px;
}

.timeline__item:not(:last-child)::before {
  content: '';
  position: absolute;
  left: 5px;
  top: 14px;
  bottom: 0;
  width: 2px;
  background: var(--rd-line);
}

.timeline__item.is-done:not(:last-child)::before {
  background: color-mix(in srgb, var(--rd-accent) 35%, var(--rd-line));
}

.timeline__dot {
  position: relative;
  z-index: 1;
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
  margin-top: 3px;
  border-radius: 50%;
  border: 2px solid var(--rd-line);
  background: var(--rd-paper-raised);
}

.timeline__item.is-done .timeline__dot {
  border-color: var(--rd-accent);
  background: var(--rd-accent);
}

.timeline__item.is-current .timeline__dot {
  border-color: #ff7d00;
  background: #ff7d00;
  box-shadow: 0 0 0 4px color-mix(in srgb, #ff7d00 18%, transparent);
}

.timeline__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.timeline__body strong {
  font-size: 13px;
  color: var(--rd-ink);
}

.timeline__time {
  color: var(--rd-muted);
  font-size: 12px;
}

.timeline-hint {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 12px;
}

@media (max-width: 960px) {
  .summary-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .detail-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
  .summary-strip,
  .info-grid,
  .edit-grid {
    grid-template-columns: 1fr;
  }
}
</style>
