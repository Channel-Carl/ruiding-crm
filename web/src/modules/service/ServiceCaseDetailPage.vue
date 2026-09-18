<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, Box, EditPen, MoreFilled } from '@element-plus/icons-vue';
import type { ServiceActionPublic } from '@ruiding/shared';
import {
  SERVICE_CASE_TYPE_LABELS,
  SERVICE_STATUS_LABELS,
  formatServiceCaseRegion,
  isServiceCaseDone,
  labelOf,
  serviceCaseDoneLabel,
  serviceCaseMethodLabel,
} from '@ruiding/shared';
import { SERVICE_ACTION_TYPES } from '@ruiding/shared';
import {
  archiveServiceCase,
  changeServiceCaseStatus,
  closeServiceCase,
  createServiceAction,
  getServiceCase,
  listServiceCaseAssetOptions,
  listServiceActions,
  patchServiceCase,
  putServiceCaseAssets,
  resolveServiceCase,
  restoreServiceCase,
  voidServiceAction,
  type ServiceCaseAssetOption,
} from '../../api/service-case';
import { ApiClientError } from '../../api/client';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import {
  serviceScheduleDisplay as formatScheduledDisplay,
  serviceScheduleInput as formatScheduledInput,
  serviceScheduleUtc,
} from '../../lib/service-schedule';
import { beijingDateTimeInput, formatBeijingDateTime } from '../../lib/beijing-time';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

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

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('service'));
const canArchive = computed(
  () =>
    auth.isAdmin ||
    auth.account?.permissions.some((item) => item.module === 'service' && item.canArchive),
);

const detail = ref<Awaited<ReturnType<typeof getServiceCase>> | null>(null);
const actions = ref<ServiceActionPublic[]>([]);
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const notFound = ref(false);
const editingBasic = ref(false);
const editingDesc = ref(false);
const assetEditorOpen = ref(false);
const assetEditorLoading = ref(false);
const assetEditorSaving = ref(false);
const assetEditorIds = ref<number[]>([]);
const assetEditorResults = ref<ServiceCaseAssetOption[]>([]);
const assetEditorMap = ref(new Map<number, ServiceCaseAssetOption>());
const assetEditorRequestId = ref(0);
const actionDialogOpen = ref(false);
const actionSaving = ref(false);
const actionForm = ref({
  actionType: 'diagnosis',
  actionAt: '',
  description: '',
  result: '',
  nextAction: '',
});

const actionTypeOptions = SERVICE_ACTION_TYPES.map((key) => ({
  value: key,
  label: ACTION_LABELS[key] ?? key,
}));

const assetEditorOptions = computed(() => {
  const visible = new Map(assetEditorResults.value.map((item) => [item.assetId, item]));
  for (const assetId of assetEditorIds.value) {
    const selected = assetEditorMap.value.get(assetId);
    if (selected) visible.set(assetId, selected);
  }
  return [...visible.values()];
});

const editForm = ref({
  subject: '',
  type: 'repair',
  problemDescription: '',
  scheduledAt: '',
  province: '',
  city: '',
  address: '',
  isOnline: null as boolean | null,
});

const isDone = computed(() => detail.value && isServiceCaseDone(detail.value.status));
const isCancelled = computed(() => detail.value?.status === 'cancelled');
const isArchived = computed(() => Boolean(detail.value?.archivedAt));
const isEditable = computed(
  () => canEdit.value && detail.value && !isArchived.value && !isDone.value && !isCancelled.value,
);
const canComplete = computed(
  () =>
    canEdit.value &&
    detail.value &&
    !isArchived.value &&
    detail.value.status !== 'closed' &&
    detail.value.status !== 'cancelled',
);

const statusSummary = computed(() => {
  if (!detail.value) return { label: '暂无', tone: 'pending' as const };
  if (detail.value.status === 'cancelled') return { label: '已取消', tone: 'muted' as const };
  if (isServiceCaseDone(detail.value.status)) return { label: '已完成', tone: 'done' as const };
  if (detail.value.status === 'in_progress') return { label: '进行中', tone: 'active' as const };
  return { label: '未完成', tone: 'pending' as const };
});

const nextStepText = computed(() => {
  if (!detail.value || isDone.value || isCancelled.value) return '';
  if (detail.value.isOnline === true) return '本工单为远程指导，工程师将在线协助处理。';
  if (detail.value.isOnline === null) return '请补充服务方式和预约时间，便于安排工程师。';
  if (detail.value.scheduledAt) {
    return `工程师将于预约时间 ${formatScheduledDisplay(detail.value.scheduledAt)} 上门排查，请提前确认实验室可进入。`;
  }
  const region = formatServiceCaseRegion(detail.value);
  if (region !== '未填写') return `请与客户确认到场时间，服务地点：${region}。`;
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

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '未填写';
  return formatBeijingDateTime(value, 'minute') || '未填写';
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
    isOnline: detail.value.isOnline ?? null,
  };
}

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const id = Number(route.params.id);
    detail.value = await getServiceCase(id);
    syncEditForm();
    const [actionData] = await Promise.all([
      listServiceActions(id).catch(() => ({ items: [] as ServiceActionPublic[] })),
    ]);
    actions.value = actionData.items;
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) notFound.value = true;
    else {
      const failure = parseContentLoadFailure(error, '无法加载售后详情');
      errorMessage.value = failure.errorMessage;
      forbiddenEmpty.value = failure.forbiddenEmpty;
    }
  } finally {
    loading.value = false;
  }
}

onMounted(load);

function invalidateServiceViews() {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['service-cases'] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
  ]);
}

function cancelBasicEdit() {
  syncEditForm();
  editingBasic.value = false;
}

function cancelDescEdit() {
  syncEditForm();
  editingDesc.value = false;
}

async function onSave() {
  if (!detail.value || !isEditable.value || saving.value) return;
  saving.value = true;
  try {
    const updated = (await patchServiceCase(detail.value.id, {
      subject: editForm.value.subject.trim() || detail.value.subject,
      type: editForm.value.type,
      problemDescription:
        editForm.value.problemDescription.trim() || detail.value.problemDescription,
      scheduledAt: serviceScheduleUtc(editForm.value.scheduledAt),
      province: editForm.value.isOnline ? null : editForm.value.province.trim() || null,
      city: editForm.value.isOnline ? null : editForm.value.city.trim() || null,
      address: editForm.value.isOnline ? null : editForm.value.address.trim() || null,
      isOnline: editForm.value.isOnline ?? null,
      rowVersion: detail.value.rowVersion,
    })) as Awaited<ReturnType<typeof getServiceCase>> & { schedulingWarnings?: string[] };
    if (updated.schedulingWarnings?.length) {
      ElMessage.warning(updated.schedulingWarnings.join('；'));
    }
    detail.value = updated;
    syncEditForm();
    editingBasic.value = false;
    editingDesc.value = false;
    await invalidateServiceViews();
    ElMessage.success('已保存');
  } catch (error) {
    ElMessage.error(formatApiError(error, '保存失败'));
  } finally {
    saving.value = false;
  }
}

async function onMarkDone() {
  if (!detail.value || !canComplete.value || saving.value) return;
  saving.value = true;
  try {
    let current = detail.value;
    if (current.status !== 'in_progress' && current.status !== 'resolved') {
      current = await changeServiceCaseStatus(current.id, {
        toStatus: 'in_progress',
        rowVersion: current.rowVersion,
      });
      detail.value = current;
    }
    if (current.status !== 'resolved') {
      current = await resolveServiceCase(current.id, {
        resolution: '已完成',
        rowVersion: current.rowVersion,
      });
      detail.value = current;
    }
    detail.value = await closeServiceCase(current.id, current.rowVersion);
    syncEditForm();
    await invalidateServiceViews();
    await load();
    ElMessage.success('已标记完成');
  } catch (error) {
    await load();
    ElMessage.error(formatApiError(error, '操作失败'));
  } finally {
    saving.value = false;
  }
}

async function onArchive() {
  if (!detail.value || !canArchive.value || isArchived.value) return;
  try {
    const { value: reason } = await ElMessageBox.prompt('归档原因：', '归档售后工单', {
      confirmButtonText: '归档',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写归档原因',
    });
    detail.value = await archiveServiceCase(detail.value.id, detail.value.rowVersion, reason);
    editingBasic.value = false;
    editingDesc.value = false;
    await invalidateServiceViews();
    ElMessage.success('已归档');
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '归档失败'));
    }
  }
}

async function onRestore() {
  if (!detail.value || !canArchive.value || !isArchived.value) return;
  try {
    const { value: reason } = await ElMessageBox.prompt('恢复原因：', '恢复售后工单', {
      confirmButtonText: '恢复',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写恢复原因',
    });
    detail.value = await restoreServiceCase(detail.value.id, detail.value.rowVersion, reason);
    syncEditForm();
    await invalidateServiceViews();
    ElMessage.success('已恢复');
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '恢复失败'));
    }
  }
}

function rememberAssetOptions(items: ServiceCaseAssetOption[]) {
  const next = new Map(assetEditorMap.value);
  for (const item of items) next.set(item.assetId, item);
  assetEditorMap.value = next;
}

function assetOptionLabel(item: ServiceCaseAssetOption): string {
  return `${item.contractNo ?? '无合同设备'}｜${item.brand} ${item.model}｜${item.serialNo || '序列号未填写'}`;
}

async function searchAssetOptions(query = '') {
  const requestId = ++assetEditorRequestId.value;
  const keyword = query.trim();
  assetEditorLoading.value = true;
  try {
    const data = await listServiceCaseAssetOptions({ q: keyword || undefined, pageSize: 100 });
    if (requestId !== assetEditorRequestId.value) return;
    rememberAssetOptions(data.items);
    assetEditorResults.value = data.items;
  } catch (error) {
    if (requestId === assetEditorRequestId.value) {
      ElMessage.error(formatApiError(error, '无法加载设备'));
    }
  } finally {
    if (requestId === assetEditorRequestId.value) assetEditorLoading.value = false;
  }
}

async function openAssetEditor() {
  if (!detail.value || !isEditable.value) return;
  const contractById = new Map(detail.value.contracts.map((item) => [item.contractId, item]));
  assetEditorMap.value = new Map();
  assetEditorResults.value = [];
  rememberAssetOptions(
    detail.value.assets.map((item) => {
      const contract = item.contractId ? contractById.get(item.contractId) : undefined;
      return {
        ...item,
        buyerName: contract?.buyerName ?? null,
        endUserName: contract?.endUserName ?? null,
      };
    }),
  );
  assetEditorIds.value = detail.value.assets.map((item) => item.assetId);
  assetEditorOpen.value = true;
  await searchAssetOptions();
}

async function saveAssets() {
  if (!detail.value || !isEditable.value) return;
  if (!assetEditorIds.value.length) {
    ElMessage.warning('请至少保留一台设备');
    return;
  }
  assetEditorSaving.value = true;
  try {
    detail.value = await putServiceCaseAssets(
      detail.value.id,
      assetEditorIds.value,
      detail.value.rowVersion,
    );
    assetEditorOpen.value = false;
    await invalidateServiceViews();
    await load();
    ElMessage.success('关联设备已更新');
  } catch (error) {
    ElMessage.error(formatApiError(error, '更新关联设备失败'));
  } finally {
    assetEditorSaving.value = false;
  }
}

function openActionDialog() {
  actionForm.value = {
    actionType: 'diagnosis',
    actionAt: beijingDateTimeInput(new Date().toISOString()),
    description: '',
    result: '',
    nextAction: '',
  };
  actionDialogOpen.value = true;
}

async function onCreateAction() {
  if (!detail.value || !isEditable.value || actionSaving.value) return;
  if (!actionForm.value.description.trim()) {
    ElMessage.warning('请填写处理说明');
    return;
  }
  actionSaving.value = true;
  try {
    const actionData = await createServiceAction(detail.value.id, {
      rowVersion: detail.value.rowVersion,
      actionType: actionForm.value.actionType,
      actionAt: serviceScheduleUtc(actionForm.value.actionAt),
      description: actionForm.value.description.trim(),
      result: actionForm.value.result.trim() || null,
      nextAction: actionForm.value.nextAction.trim() || null,
    });
    actions.value = actionData.items;
    detail.value = await getServiceCase(detail.value.id);
    actionDialogOpen.value = false;
    await invalidateServiceViews();
    ElMessage.success('处理记录已添加');
  } catch (error) {
    ElMessage.error(formatApiError(error, '添加失败'));
  } finally {
    actionSaving.value = false;
  }
}

async function onVoidAction(action: ServiceActionPublic) {
  if (!detail.value || !isEditable.value || action.voidedAt) return;
  try {
    const { value: reason } = await ElMessageBox.prompt('作废原因：', '作废处理记录', {
      confirmButtonText: '作废',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写作废原因',
    });
    const actionData = await voidServiceAction(action.id, detail.value.rowVersion, reason);
    actions.value = actionData.items;
    detail.value = await getServiceCase(detail.value.id);
    await invalidateServiceViews();
    ElMessage.success('处理记录已作废');
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '作废失败'));
    }
  }
}
</script>

<template>
  <div class="svc-detail-page">
    <button type="button" class="back-link" @click="router.push('/service-cases')">
      <el-icon><ArrowLeft /></el-icon>
      返回列表
    </button>

    <el-alert
      v-if="notFound"
      title="找不到这条售后，可能已归档或链接失效。请返回售后列表。"
      type="warning"
      :closable="false"
      show-icon
    />
    <el-alert
      v-else-if="errorMessage"
      :title="errorMessage"
      type="error"
      :closable="false"
      show-icon
    />
    <el-empty v-else-if="forbiddenEmpty" description="暂无" />
    <MotionReveal :content-key="loading ? 'loading' : (detail?.id ?? 'empty')">
      <el-skeleton v-if="loading" :rows="10" animated />

      <template v-else-if="detail">
        <header class="detail-head">
          <div class="detail-head__main">
            <h1>{{ detail.subject }}</h1>
            <p class="detail-head__meta">
              创建于 {{ formatDateTime(detail.createdAt) }} · {{ detail.caseNo }}
            </p>
          </div>
          <div v-if="isEditable || canComplete || canArchive" class="detail-head__actions">
            <el-tag v-if="isArchived" type="info" effect="plain">已归档</el-tag>
            <el-button v-if="canComplete" type="success" :loading="saving" @click="onMarkDone">{{
              detail.status === 'resolved' ? '完成结案' : '标记完成'
            }}</el-button>
            <el-button v-if="isEditable" type="primary" :loading="saving" @click="onSave"
              >保存</el-button
            >
            <el-button v-if="canArchive && !isArchived" type="danger" plain @click="onArchive"
              >归档</el-button
            >
            <el-button v-else-if="canArchive" @click="onRestore">恢复</el-button>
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
            <strong class="summary-card__value">{{
              labelOf(SERVICE_CASE_TYPE_LABELS, detail.type)
            }}</strong>
          </div>
          <div class="summary-card">
            <span class="summary-card__label">预约时间</span>
            <strong class="summary-card__value">{{
              formatScheduledDisplay(detail.scheduledAt)
            }}</strong>
          </div>
          <div class="summary-card">
            <span class="summary-card__label">服务方式</span>
            <strong class="summary-card__value">{{
              serviceCaseMethodLabel(detail.isOnline)
            }}</strong>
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
                  <span class="info-item__label">服务方式</span>
                  <span class="info-item__value">{{
                    serviceCaseMethodLabel(detail.isOnline)
                  }}</span>
                </div>
                <div class="info-item">
                  <span class="info-item__label">售后类型</span>
                  <span class="info-item__value">{{
                    labelOf(SERVICE_CASE_TYPE_LABELS, detail.type)
                  }}</span>
                </div>
                <div class="info-item">
                  <span class="info-item__label">状态</span>
                  <span class="info-item__value">{{ serviceCaseDoneLabel(detail.status) }}</span>
                </div>
                <div class="info-item">
                  <span class="info-item__label">预约时间</span>
                  <span class="info-item__value">{{
                    formatScheduledDisplay(detail.scheduledAt)
                  }}</span>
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
                  <el-date-picker
                    v-model="editForm.scheduledAt"
                    type="datetime"
                    format="YYYY/MM/DD HH:mm"
                    value-format="YYYY-MM-DDTHH:mm:ss"
                    placeholder="选择日期和时间（可空）"
                    popper-class="rd-date-popper"
                    style="width: 100%"
                  />
                </el-form-item>
                <el-form-item label="服务方式">
                  <el-select
                    v-model="editForm.isOnline"
                    clearable
                    placeholder="未填写"
                    style="width: 100%"
                  >
                    <el-option label="远程指导" :value="true" />
                    <el-option label="现场服务" :value="false" />
                  </el-select>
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
              <p v-if="!editingDesc || !isEditable" class="problem-text">
                {{ detail.problemDescription }}
              </p>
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
              <div class="panel__head asset-card__head">
                <div>
                  <h2>关联设备与合同</h2>
                  <span
                    >{{ detail.assets.length }} 台设备 · {{ detail.contracts.length }} 份合同</span
                  >
                </div>
                <el-button v-if="isEditable" link type="primary" @click="openAssetEditor"
                  >调整设备</el-button
                >
              </div>
              <div class="contract-asset-groups">
                <section
                  v-for="contract in detail.contracts"
                  :key="contract.contractId"
                  class="contract-asset-group"
                >
                  <router-link :to="`/contracts/${contract.contractId}`" class="contract-link">
                    {{ contract.contractNo }}
                  </router-link>
                  <span
                    >{{ contract.buyerName || '甲方未填写' }} ·
                    {{ contract.endUserName || '实际使用者未填写' }}</span
                  >
                  <router-link
                    v-for="item in detail.assets.filter(
                      (assetItem) => assetItem.contractId === contract.contractId,
                    )"
                    :key="item.assetId"
                    :to="`/assets/${item.assetId}`"
                    class="asset-link"
                  >
                    <span class="asset-thumb"
                      ><el-icon :size="22"><Box /></el-icon
                    ></span>
                    <div class="asset-meta">
                      <strong>{{ item.brand }} {{ item.model }}</strong>
                      <span>{{ item.serialNo || '序列号未填写' }}</span>
                    </div>
                  </router-link>
                </section>
                <section
                  v-if="detail.assets.some((item) => item.contractId === null)"
                  class="contract-asset-group"
                >
                  <strong>无合同设备</strong>
                  <router-link
                    v-for="item in detail.assets.filter(
                      (assetItem) => assetItem.contractId === null,
                    )"
                    :key="item.assetId"
                    :to="`/assets/${item.assetId}`"
                    class="asset-link"
                  >
                    <span class="asset-thumb"
                      ><el-icon :size="22"><Box /></el-icon
                    ></span>
                    <div class="asset-meta">
                      <strong>{{ item.brand }} {{ item.model }}</strong>
                      <span>{{ item.serialNo || '序列号未填写' }}</span>
                    </div>
                  </router-link>
                </section>
              </div>
            </section>

            <section class="panel">
              <div class="panel__head">
                <h2>处理记录</h2>
                <el-button v-if="isEditable" size="small" type="primary" @click="openActionDialog">
                  添加处理记录
                </el-button>
              </div>
              <el-empty v-if="actions.length === 0" description="暂无处理记录" />
              <ul v-else class="action-list">
                <li
                  v-for="action in actions"
                  :key="action.id"
                  class="action-list__item"
                  :class="{ 'is-voided': action.voidedAt }"
                >
                  <div class="action-list__main">
                    <strong>{{ ACTION_LABELS[action.actionType] ?? action.actionType }}</strong>
                    <span>{{ formatDateTime(action.actionAt) }}</span>
                    <p>{{ action.description }}</p>
                    <p v-if="action.result" class="action-list__meta">结果：{{ action.result }}</p>
                    <p v-if="action.nextAction" class="action-list__meta">
                      下一步：{{ action.nextAction }}
                    </p>
                    <p v-if="action.voidedAt" class="action-list__void">
                      已作废：{{ action.voidReason }}
                    </p>
                  </div>
                  <el-button
                    v-if="isEditable && !action.voidedAt"
                    size="small"
                    type="danger"
                    link
                    @click="onVoidAction(action)"
                  >
                    作废
                  </el-button>
                </li>
              </ul>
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
                    <span v-if="step.time" class="timeline__time">{{
                      formatDateTime(step.time)
                    }}</span>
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
    </MotionReveal>

    <el-dialog v-model="assetEditorOpen" title="调整关联设备" width="640px" append-to-body>
      <p class="asset-editor-note">
        可搜索其他合同或无合同设备；保存后，合同卡片与售后中心会同步更新。
      </p>
      <el-select
        v-model="assetEditorIds"
        multiple
        filterable
        remote
        collapse-tags
        collapse-tags-tooltip
        :remote-method="searchAssetOptions"
        :loading="assetEditorLoading"
        placeholder="搜索合同号、甲方、实际使用者、型号或序列号"
        style="width: 100%"
      >
        <el-option
          v-for="item in assetEditorOptions"
          :key="item.assetId"
          :label="assetOptionLabel(item)"
          :value="item.assetId"
        />
      </el-select>
      <template #footer>
        <el-button @click="assetEditorOpen = false">取消</el-button>
        <el-button type="primary" :loading="assetEditorSaving" @click="saveAssets"
          >保存设备</el-button
        >
      </template>
    </el-dialog>

    <el-dialog v-model="actionDialogOpen" title="添加处理记录" width="520px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="类型">
          <el-select v-model="actionForm.actionType" style="width: 100%">
            <el-option
              v-for="item in actionTypeOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="处理时间">
          <el-date-picker
            v-model="actionForm.actionAt"
            type="datetime"
            format="YYYY/MM/DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm:ss"
            placeholder="选择时间"
            popper-class="rd-date-popper"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="说明">
          <el-input v-model="actionForm.description" type="textarea" :rows="3" />
        </el-form-item>
        <el-form-item label="结果">
          <el-input v-model="actionForm.result" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item label="下一步">
          <el-input v-model="actionForm.nextAction" maxlength="500" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="actionDialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="actionSaving" @click="onCreateAction">保存</el-button>
      </template>
    </el-dialog>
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
}

.action-list {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.action-list__item {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-md);
  background: var(--rd-paper);
}

.action-list__item.is-voided {
  opacity: 0.65;
}

.action-list__main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.action-list__main p {
  margin: 0;
  color: var(--rd-text);
}

.action-list__meta {
  color: var(--rd-muted);
  font-size: 13px;
}

.action-list__void {
  color: var(--rd-danger);
  font-size: 13px;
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

.asset-card__head {
  align-items: flex-start;
}

.asset-card__head > div {
  display: grid;
  gap: 4px;
}

.asset-card__head span,
.contract-asset-group > span,
.asset-editor-note {
  color: var(--rd-muted);
  font-size: 12px;
}

.contract-asset-groups {
  display: grid;
  gap: 12px;
}

.contract-asset-group {
  display: grid;
  gap: 5px;
  padding-top: 10px;
  border-top: 1px solid var(--rd-line);
}

.contract-link {
  color: var(--rd-accent);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
}

.asset-editor-note {
  margin: -2px 0 12px;
  line-height: 1.6;
}

.asset-link {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 4px;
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
