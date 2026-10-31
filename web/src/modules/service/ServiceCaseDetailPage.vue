<script setup lang="ts">
import {
  listServiceContacts,
  fetchServiceOrganizationSuggestions,
  createServiceContact,
} from '../../api/service-case';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  ArrowRight,
  Box,
  Calendar,
  Check,
  Compass,
  CopyDocument,
  Document,
  EditPen,
  Message,
  Monitor,
  MoreFilled,
  Phone,
  Reading,
} from '@element-plus/icons-vue';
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
import { getAsset, patchAsset, type AssetDetail } from '../../api/asset';
import type { OrgSearchOption } from '../../lib/org-search';
import ContactPicker from '../../components/ContactPicker.vue';
import ContactQuickCreateDialog from '../../components/ContactQuickCreateDialog.vue';
import type { ContactDetail } from '../../api/contact';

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
const actionsLoading = ref(false);
const actionsError = ref('');
let detailToken = 0;
let actionsToken = 0;

const editingBasic = ref(false);
const editingDesc = ref(false);
const activeAssetTab = ref<'assets' | 'contracts'>('assets');

const assetEditorOpen = ref(false);
const assetEditorLoading = ref(false);
const assetEditorSaving = ref(false);
const assetEditorIds = ref<number[]>([]);
const assetEditorResults = ref<ServiceCaseAssetOption[]>([]);
const assetEditorMap = ref(new Map<number, ServiceCaseAssetOption>());
const assetEditorRequestId = ref(0);

const customerEditorOpen = ref(false);
const customerEditorSaving = ref(false);
const customerEditorError = ref('');
const customerAsset = ref<AssetDetail | null>(null);
const customerId = ref<number | null>(null);
const customerLabel = ref('');

const quickContactOpen = ref(false);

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
  legacyContractNo: '',
  type: 'repair',
  reportedByContactId: null as number | null,
  contactLabel: '',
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

const effectiveCustomerName = computed(() => {
  if (!detail.value) return '未填写';
  const fromAsset = detail.value.assets.find((item) => item.customerName)?.customerName;
  if (fromAsset) return fromAsset;
  const fromContract = detail.value.contracts[0]?.buyerName || detail.value.contracts[0]?.endUserName;
  return fromContract || '未填写';
});

const effectiveOrgId = computed(() => {
  if (!detail.value) return null;
  return detail.value.assets[0]?.customerOrganizationUnitId ?? null;
});

const effectiveOrgLabel = computed(() => {
  return effectiveCustomerName.value === '未填写' ? '' : effectiveCustomerName.value;
});

function scheduledRelativeTag(
  scheduledAt: string | null | undefined,
): { label: string; type: 'info' | 'primary' | 'warning' | 'danger' } | null {
  if (!scheduledAt) return null;
  const target = new Date(scheduledAt);
  const now = new Date();
  if (isNaN(target.getTime())) return null;
  const targetDate = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  const nowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((targetDate.getTime() - nowDate.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return { label: '已逾期', type: 'danger' };
  if (diffDays === 0) return { label: '今天', type: 'warning' };
  if (diffDays === 1) return { label: '明天', type: 'primary' };
  if (diffDays === 2) return { label: '后天', type: 'info' };
  return null;
}

const primaryAssetName = computed(() => {
  if (!detail.value) return '未关联设备';
  if (detail.value.assets.length > 0) {
    const first = detail.value.assets[0]!;
    return `${first.brand} ${first.model}`;
  }
  return detail.value.assetName || '未关联设备';
});

const timelineSteps = computed(() => {
  if (!detail.value) return [];
  const status = detail.value.status;

  const isPendingStage = [
    'new',
    'diagnosing',
    'waiting_customer',
    'waiting_part',
    'scheduled',
  ].includes(status);
  const isServiceStage = status === 'in_progress';
  const isResolvedOrClosed = ['resolved', 'closed'].includes(status);

  return [
    {
      key: 'create',
      label: '创建工单',
      time: detail.value.createdAt,
      done: true,
      current: false,
    },
    {
      key: 'pending',
      label: '工程师待处理',
      hint: isPendingStage && !isCancelled.value ? `当前状态：${labelOf(SERVICE_STATUS_LABELS, status)}` : undefined,
      done: ['in_progress', 'resolved', 'closed'].includes(status),
      current: isPendingStage && !isCancelled.value,
    },
    {
      key: 'in_progress',
      label: '处理中',
      done: isResolvedOrClosed,
      current: isServiceStage,
    },
    {
      key: 'resolved',
      label: '处理完成',
      time: detail.value.closedAt ?? detail.value.resolvedAt ?? undefined,
      done: isResolvedOrClosed,
      current: status === 'resolved',
    },
  ];
});

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '未填写';
  return formatBeijingDateTime(value, 'minute') || '未填写';
}

function copyCaseNo() {
  if (!detail.value?.caseNo) return;
  navigator.clipboard.writeText(detail.value.caseNo);
  ElMessage.success('工单编号已复制到剪贴板');
}

function callPhone(phone: string) {
  window.open(`tel:${phone}`);
}

function sendEmail(email: string) {
  window.open(`mailto:${email}`);
}

function syncEditForm() {
  if (!detail.value) return;
  editForm.value = {
    subject: detail.value.subject,
    legacyContractNo: detail.value.legacyContractNo ?? '',
    type: detail.value.type,
    reportedByContactId: detail.value.reportedByContactId ?? null,
    contactLabel: detail.value.contactName ?? '',
    problemDescription: detail.value.problemDescription,
    scheduledAt: formatScheduledInput(detail.value.scheduledAt),
    province: detail.value.province ?? '',
    city: detail.value.city ?? '',
    address: detail.value.address ?? '',
    isOnline: detail.value.isOnline ?? null,
  };
}

function onContactCreated(contact: ContactDetail) {
  editForm.value.reportedByContactId = contact.id;
  editForm.value.contactLabel = contact.name;
}

async function loadActions(id: number) {
  const token = ++actionsToken;
  actionsLoading.value = true;
  actionsError.value = '';
  try {
    const actionData = await listServiceActions(id);
    if (token !== actionsToken) return;
    actions.value = actionData.items;
  } catch (error) {
    if (token !== actionsToken) return;
    actions.value = [];
    actionsError.value = formatApiError(error, '无法加载处理记录');
  } finally {
    if (token === actionsToken) actionsLoading.value = false;
  }
}

async function loadDetail() {
  const id = Number(route.params.id);
  const token = ++detailToken;
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const result = await getServiceCase(id);
    if (token !== detailToken) return;
    detail.value = result;
    syncEditForm();
    void loadActions(id);
  } catch (error) {
    if (token !== detailToken) return;
    detail.value = null;
    if (error instanceof ApiClientError && error.status === 404) notFound.value = true;
    else {
      const failure = parseContentLoadFailure(error, '无法加载售后详情');
      errorMessage.value = failure.errorMessage;
      forbiddenEmpty.value = failure.forbiddenEmpty;
    }
  } finally {
    if (token === detailToken) loading.value = false;
  }
}

async function refreshAfterPartialWrite() {
  invalidateServiceViewsInBackground();
  const id = Number(route.params.id);
  try {
    const result = await getServiceCase(id);
    if (id !== Number(route.params.id)) return;
    detail.value = result;
    void loadActions(id);
  } catch (error) {
    ElMessage.warning(
      formatApiError(error, '操作可能已部分生效，但最新状态刷新失败，请刷新页面重试'),
    );
  }
}

watch(
  () => route.params.id,
  () => {
    actionsToken += 1;
    actions.value = [];
    actionsError.value = '';
    actionsLoading.value = false;
    editingBasic.value = false;
    editingDesc.value = false;
    void loadDetail();
  },
  { immediate: true },
);

function invalidateServiceViews() {
  queryClient.removeQueries({ queryKey: ['service-cases'] });
  queryClient.removeQueries({ queryKey: ['dashboard'] });
}

function invalidateServiceViewsInBackground() {
  invalidateServiceViews();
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
      legacyContractNo: editForm.value.legacyContractNo.trim() || null,
      reportedByContactId: editForm.value.reportedByContactId ?? null,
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
    ElMessage.success('已保存');
    invalidateServiceViewsInBackground();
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
    ElMessage.success('已标记完成');
    invalidateServiceViewsInBackground();
  } catch (error) {
    void refreshAfterPartialWrite();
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
    ElMessage.success('已归档');
    invalidateServiceViewsInBackground();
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
    ElMessage.success('已恢复');
    invalidateServiceViewsInBackground();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '恢复失败'));
    }
  }
}

async function openCustomerEditor(assetId: number) {
  customerEditorError.value = '';
  try {
    customerAsset.value = await getAsset(assetId);
    customerId.value = null;
    customerLabel.value = '';
    customerEditorOpen.value = true;
  } catch (error) {
    ElMessage.error(formatApiError(error, '无法读取设备客户'));
  }
}

function pickCustomer(item: OrgSearchOption) {
  customerId.value = item.id;
  customerLabel.value = item.value;
}

async function saveCustomer() {
  if (!customerAsset.value || !customerId.value) {
    customerEditorError.value = '请从下拉列表选择要补录的客户';
    return;
  }
  customerEditorSaving.value = true;
  customerEditorError.value = '';
  try {
    await patchAsset(customerAsset.value.id, {
      ownerOrganizationUnitId: customerId.value,
      installedOrganizationUnitId: customerId.value,
      rowVersion: customerAsset.value.rowVersion,
    });
  } catch (error) {
    customerEditorError.value = formatApiError(error, '客户保存失败，请关闭后重试');
    return;
  } finally {
    customerEditorSaving.value = false;
  }
  customerEditorOpen.value = false;
  ElMessage.success('客户已保存');
  queryClient.removeQueries({ queryKey: ['assets'] });
  await refreshAfterPartialWrite();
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
    ElMessage.success('关联设备已更新');
    invalidateServiceViewsInBackground();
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
    ElMessage.success('处理记录已添加');
    invalidateServiceViewsInBackground();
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
    ElMessage.success('处理记录已作废');
    invalidateServiceViewsInBackground();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '作废失败'));
    }
  }
}
</script>

<template>
  <el-dialog
    v-model="customerEditorOpen"
    title="补录/修改客户"
    width="480px"
    append-to-body
    :close-on-click-modal="false"
  >
    <p>为这台无合同设备填写客户，售后列表和设备台账会同步更新。</p>
    <el-alert
      v-if="customerEditorError"
      :title="customerEditorError"
      type="error"
      :closable="false"
    />
    <el-form label-position="top">
      <el-form-item label="客户" required>
        <el-autocomplete
          v-model="customerLabel"
          :fetch-suggestions="fetchServiceOrganizationSuggestions"
          placeholder="搜索客户名称"
          clearable
          style="width: 100%"
          @input="customerId = null"
          @select="pickCustomer"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button :disabled="customerEditorSaving" @click="customerEditorOpen = false"
        >取消</el-button
      >
      <el-button type="primary" :loading="customerEditorSaving" @click="saveCustomer"
        >保存客户</el-button
      >
    </template>
  </el-dialog>

  <ContactQuickCreateDialog
    v-model="quickContactOpen"
    :submit-contact="createServiceContact"
    :fetch-organizations="fetchServiceOrganizationSuggestions"
    context="售后联系人"
    :initial-name="editForm.contactLabel"
    :default-org-id="effectiveOrgId ?? undefined"
    :default-org-label="effectiveOrgLabel"
    @created="onContactCreated"
  />

  <div class="svc-detail-page">
    <!-- 面包屑导航 -->
    <div class="breadcrumb-bar">
      <router-link to="/service" class="breadcrumb-link">服务工单</router-link>
      <span class="breadcrumb-sep">&gt;</span>
      <span class="breadcrumb-current">{{ detail?.caseNo || '工单详情' }}</span>
    </div>

    <el-alert
      v-if="notFound"
      title="找不到这条售后，可能已归档或链接失效。请返回售后列表。"
      type="warning"
      :closable="false"
      show-icon
    />
    <div v-else-if="errorMessage" class="detail-load-error">
      <el-alert :title="errorMessage" type="error" :closable="false" show-icon />
      <el-button @click="loadDetail">重新加载</el-button>
    </div>
    <el-empty v-else-if="forbiddenEmpty" description="暂无" />
    <MotionReveal :content-key="loading ? 'loading' : (detail?.id ?? 'empty')">
      <el-skeleton v-if="loading" :rows="10" animated />

      <template v-else-if="detail">
        <!-- 页面标头 -->
        <header class="detail-head">
          <div class="detail-head__main">
            <div class="detail-head__title-row">
              <h1 class="case-title">{{ detail.subject }}</h1>
              <span class="case-no-badge" @click="copyCaseNo" title="点击复制编号">
                {{ detail.caseNo }}
                <el-icon class="copy-icon"><CopyDocument /></el-icon>
              </span>
              <span class="status-pill" :class="`pill-${statusSummary.tone}`">
                <span class="status-pill__dot" />
                {{ statusSummary.label }}
              </span>
            </div>
            <p class="detail-head__meta">
              创建于 {{ formatDateTime(detail.createdAt) }}
              <span class="meta-sep">|</span>
              最后更新 {{ formatDateTime(detail.updatedAt) }}
            </p>
          </div>

          <div v-if="isEditable || canComplete || canArchive" class="detail-head__actions">
            <el-dropdown trigger="click">
              <el-button :icon="MoreFilled" circle plain />
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item @click="router.push(`/assets/${detail.assetId}`)">
                    查看关联设备
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <el-button
              v-if="isEditable && !editingBasic && !editingDesc"
              type="primary"
              plain
              :icon="EditPen"
              @click="editingBasic = true"
            >
              编辑
            </el-button>
            <el-button
              v-if="isEditable && (editingBasic || editingDesc)"
              type="primary"
              :loading="saving"
              @click="onSave"
            >
              保存
            </el-button>
            <el-button v-if="canComplete" type="success" :loading="saving" @click="onMarkDone">
              {{ detail.status === 'resolved' ? '完成结案' : '标记完成' }}
            </el-button>
            <el-button
              v-if="canArchive && !isArchived"
              type="danger"
              plain
              class="archive-btn"
              @click="onArchive"
            >
              归档
            </el-button>
            <el-button v-else-if="canArchive" @click="onRestore">恢复</el-button>
          </div>
        </header>

        <!-- 3 个核心指标卡片（无负责人） -->
        <section class="summary-strip" aria-label="核心指标">
          <div class="summary-card">
            <div class="summary-card__icon-box icon-purple">
              <el-icon :size="20"><Reading /></el-icon>
            </div>
            <div class="summary-card__content">
              <span class="summary-card__label">售后类型</span>
              <strong class="summary-card__value">
                {{ labelOf(SERVICE_CASE_TYPE_LABELS, detail.type) }}
              </strong>
            </div>
          </div>

          <div class="summary-card">
            <div class="summary-card__icon-box icon-blue">
              <el-icon :size="20"><Calendar /></el-icon>
            </div>
            <div class="summary-card__content">
              <span class="summary-card__label">预约时间</span>
              <div class="summary-card__value-row">
                <strong class="summary-card__value">
                  {{ formatScheduledDisplay(detail.scheduledAt) }}
                </strong>
                <el-tag
                  v-if="scheduledRelativeTag(detail.scheduledAt)"
                  :type="scheduledRelativeTag(detail.scheduledAt)?.type"
                  size="small"
                  effect="light"
                  class="relative-tag"
                >
                  {{ scheduledRelativeTag(detail.scheduledAt)?.label }}
                </el-tag>
              </div>
            </div>
          </div>

          <div class="summary-card">
            <div class="summary-card__icon-box icon-cyan">
              <el-icon :size="20"><Monitor /></el-icon>
            </div>
            <div class="summary-card__content">
              <span class="summary-card__label">服务方式</span>
              <strong class="summary-card__value">
                {{ serviceCaseMethodLabel(detail.isOnline) }}
              </strong>
            </div>
          </div>

          <div class="summary-card">
            <div class="summary-card__icon-box icon-orange">
              <el-icon :size="20"><Box /></el-icon>
            </div>
            <div class="summary-card__content">
              <span class="summary-card__label">设备</span>
              <strong class="summary-card__value asset-name-value" :title="primaryAssetName">
                {{ primaryAssetName }}
              </strong>
            </div>
          </div>
        </section>

        <!-- 主体网格：左侧主栏 + 右侧副栏 -->
        <div class="detail-grid">
          <!-- 左主栏：基础信息 + 问题描述（无附件） -->
          <div class="detail-main">
            <!-- 卡片 1：基础信息 -->
            <section class="panel">
              <div class="panel__head">
                <div class="panel__title">
                  <el-icon class="panel__title-icon"><Document /></el-icon>
                  <h2>基础信息</h2>
                </div>
                <el-button
                  v-if="isEditable && !editingBasic"
                  size="small"
                  plain
                  :icon="EditPen"
                  @click="editingBasic = true"
                >
                  编辑
                </el-button>
                <div v-else-if="isEditable && editingBasic" class="panel__head-actions">
                  <el-button size="small" @click="cancelBasicEdit">取消</el-button>
                  <el-button size="small" type="primary" :loading="saving" @click="onSave">保存</el-button>
                </div>
              </div>

              <!-- 展示态 -->
              <div v-if="!editingBasic || !isEditable" class="info-columns">
                <div class="info-col">
                  <div class="info-row">
                    <span class="info-row__label">工单主题</span>
                    <span class="info-row__value">{{ detail.subject }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-row__label">工单编号</span>
                    <span class="info-row__value">{{ detail.caseNo }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-row__label">售后类型</span>
                    <span class="info-row__value">{{ labelOf(SERVICE_CASE_TYPE_LABELS, detail.type) }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-row__label">预约时间</span>
                    <span class="info-row__value">{{ formatScheduledDisplay(detail.scheduledAt) }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-row__label">服务方式</span>
                    <span class="info-row__value">{{ serviceCaseMethodLabel(detail.isOnline) }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-row__label">当前状态</span>
                    <span class="info-row__value status-inline" :class="`tone-${statusSummary.tone}`">
                      <span class="status-dot" />
                      {{ serviceCaseDoneLabel(detail.status) }}
                    </span>
                  </div>
                </div>

                <div class="info-col">
                  <div class="info-row">
                    <span class="info-row__label">服务地区</span>
                    <span class="info-row__value">{{ formatServiceCaseRegion(detail) }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-row__label">客户单位</span>
                    <span class="info-row__value">{{ effectiveCustomerName }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-row__label">联系人</span>
                    <div class="info-row__value contact-field">
                      <template v-if="detail.contactName">
                        <span>{{ detail.contactName }}</span>
                        <span v-if="detail.contactPhone" class="contact-phone">{{ detail.contactPhone }}</span>
                        <span v-if="detail.contactPhone" class="contact-action" title="拨打电话" @click="callPhone(detail.contactPhone!)">
                          <el-icon><Phone /></el-icon>
                        </span>
                        <span v-if="detail.contactEmail" class="contact-action" title="发送邮件" @click="sendEmail(detail.contactEmail!)">
                          <el-icon><Message /></el-icon>
                        </span>
                      </template>
                      <span v-else class="text-muted">—</span>
                    </div>
                  </div>
                  <div class="info-row">
                    <span class="info-row__label">创建时间</span>
                    <span class="info-row__value">{{ formatDateTime(detail.createdAt) }}</span>
                  </div>
                  <div class="info-row">
                    <span class="info-row__label">备注</span>
                    <span class="info-row__value">{{ detail.legacyContractNo || '—' }}</span>
                  </div>
                </div>
              </div>

              <!-- 编辑态 -->
              <el-form v-else label-position="top" class="edit-grid">
                <el-form-item label="工单主题">
                  <el-input v-model="editForm.subject" placeholder="主题" />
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
                <el-form-item label="联系人（选填）">
                  <div class="contact-edit-line">
                    <ContactPicker
                      v-model="editForm.reportedByContactId"
                      v-model:label="editForm.contactLabel"
                      :search-contacts="listServiceContacts"
                      :organization-unit-id="effectiveOrgId"
                      allow-global
                      placeholder="搜索或输入联系人姓名"
                      style="flex: 1"
                    />
                    <el-button size="small" @click="quickContactOpen = true">新建</el-button>
                  </div>
                </el-form-item>
                <el-form-item label="历史合同号/备注">
                  <el-input
                    v-model="editForm.legacyContractNo"
                    maxlength="200"
                    placeholder="选填，例如 2025 年原合同号"
                  />
                </el-form-item>
                <template v-if="!editForm.isOnline">
                  <el-form-item label="省份">
                    <el-input v-model="editForm.province" placeholder="省份" />
                  </el-form-item>
                  <el-form-item label="城市">
                    <el-input v-model="editForm.city" placeholder="城市" />
                  </el-form-item>
                  <el-form-item label="详细服务地址" class="full">
                    <el-input v-model="editForm.address" placeholder="街道门牌详细地址" />
                  </el-form-item>
                </template>
              </el-form>
            </section>

            <!-- 卡片 2：关联设备与合同 -->
            <section class="panel">
              <div class="panel__head">
                <div class="panel__title">
                  <el-icon class="panel__title-icon"><Box /></el-icon>
                  <h2>关联设备与合同</h2>
                </div>
                <el-button v-if="isEditable" size="small" link type="primary" @click="openAssetEditor">
                  管理
                </el-button>
              </div>

              <!-- 微型切换 Tab -->
              <div class="mini-tabs">
                <button
                  type="button"
                  class="mini-tab-btn"
                  :class="{ active: activeAssetTab === 'assets' }"
                  @click="activeAssetTab = 'assets'"
                >
                  关联设备 ({{ detail.assets.length }})
                </button>
                <button
                  type="button"
                  class="mini-tab-btn"
                  :class="{ active: activeAssetTab === 'contracts' }"
                  @click="activeAssetTab = 'contracts'"
                >
                  关联合同 ({{ detail.contracts.length }})
                </button>
              </div>

              <!-- 设备列表 -->
              <div v-if="activeAssetTab === 'assets'" class="asset-card-list">
                <div
                  v-for="item in detail.assets"
                  :key="item.assetId"
                  class="linked-card"
                  @click="router.push(`/assets/${item.assetId}`)"
                >
                  <div class="linked-card__icon-box">
                    <el-icon :size="20"><Box /></el-icon>
                  </div>
                  <div class="linked-card__meta">
                    <strong class="linked-card__title">{{ item.brand }} {{ item.model }}</strong>
                    <span class="linked-card__sub">
                      {{ item.contractNo ? `${item.contractNo} / ` : '无合同设备 / ' }}{{ item.serialNo || '无序列号' }}
                    </span>
                  </div>
                  <el-icon class="linked-card__arrow"><ArrowRight /></el-icon>
                </div>
                <div v-if="detail.assets.length === 0" class="empty-hint">暂无关联设备</div>
              </div>

              <!-- 合同列表 -->
              <div v-else class="contract-card-list">
                <div
                  v-for="contract in detail.contracts"
                  :key="contract.contractId"
                  class="linked-card"
                  @click="router.push(`/contracts/${contract.contractId}`)"
                >
                  <div class="linked-card__icon-box icon-contract">
                    <el-icon :size="20"><Document /></el-icon>
                  </div>
                  <div class="linked-card__meta">
                    <strong class="linked-card__title">{{ contract.contractNo }}</strong>
                    <span class="linked-card__sub">
                      {{ contract.buyerName || '甲方未填' }} · {{ contract.endUserName || '使用者未填' }}
                    </span>
                  </div>
                  <el-icon class="linked-card__arrow"><ArrowRight /></el-icon>
                </div>
                <div v-if="detail.contracts.length === 0" class="empty-hint">暂无关联合同</div>
              </div>
            </section>

            <!-- 卡片 3：问题描述 -->
            <section class="panel">
              <div class="panel__head">
                <div class="panel__title">
                  <el-icon class="panel__title-icon"><EditPen /></el-icon>
                  <h2>问题描述</h2>
                </div>
                <el-button
                  v-if="isEditable && !editingDesc"
                  size="small"
                  plain
                  :icon="EditPen"
                  @click="editingDesc = true"
                >
                  编辑
                </el-button>
                <div v-else-if="isEditable && editingDesc" class="panel__head-actions">
                  <el-button size="small" @click="cancelDescEdit">取消</el-button>
                  <el-button size="small" type="primary" :loading="saving" @click="onSave">保存</el-button>
                </div>
              </div>
              <p v-if="!editingDesc || !isEditable" class="problem-text">
                {{ detail.problemDescription || '未填写' }}
              </p>
              <el-input
                v-else
                v-model="editForm.problemDescription"
                type="textarea"
                :rows="5"
                placeholder="问题描述"
              />
            </section>
          </div>

          <!-- 右副栏：处理进度 + 关联设备与合同 + 处理记录 -->
          <aside class="detail-side">
            <!-- 卡片 1：处理进度 -->
            <section class="panel">
              <div class="panel__head">
                <div class="panel__title">
                  <el-icon class="panel__title-icon"><Compass /></el-icon>
                  <h2>处理进度</h2>
                </div>
              </div>
              <ol class="stepper">
                <li
                  v-for="step in timelineSteps"
                  :key="step.key"
                  class="stepper__item"
                  :class="{ 'is-done': step.done, 'is-current': step.current }"
                >
                  <div class="stepper__node">
                    <span v-if="step.done" class="stepper__icon-done">
                      <el-icon><Check /></el-icon>
                    </span>
                    <span v-else-if="step.current" class="stepper__dot-current" />
                    <span v-else class="stepper__dot-empty" />
                  </div>
                  <div class="stepper__content">
                    <strong class="stepper__label">{{ step.label }}</strong>
                    <span v-if="step.time" class="stepper__time">{{ formatDateTime(step.time) }}</span>
                    <span v-if="step.hint" class="stepper__hint">{{ step.hint }}</span>
                  </div>
                </li>
              </ol>
            </section>

            <!-- 卡片 2：处理记录 -->
            <section class="panel">
              <div class="panel__head">
                <div class="panel__title">
                  <el-icon class="panel__title-icon"><Document /></el-icon>
                  <h2>处理记录</h2>
                </div>
                <el-button v-if="isEditable" size="small" type="primary" @click="openActionDialog">
                  添加处理记录
                </el-button>
              </div>

              <el-skeleton v-if="actionsLoading" :rows="3" animated />
              <el-alert
                v-else-if="actionsError"
                :title="actionsError"
                type="error"
                :closable="false"
                show-icon
              >
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="loadActions(Number(route.params.id))"
                  >重试</el-button
                >
              </el-alert>
              <div v-else-if="actions.length === 0" class="action-empty">
                <div class="action-empty__icon">
                  <el-icon :size="40"><Document /></el-icon>
                </div>
                <strong>暂无处理记录</strong>
                <p>记录工程师的处理过程、沟通情况及解决方案</p>
              </div>
              <ul v-else class="action-list">
                <li
                  v-for="action in actions"
                  :key="action.id"
                  class="action-list__item"
                  :class="{ 'is-voided': action.voidedAt }"
                >
                  <div class="action-list__main">
                    <div class="action-list__top">
                      <strong class="action-type-tag">{{ ACTION_LABELS[action.actionType] ?? action.actionType }}</strong>
                      <span class="action-time">{{ formatDateTime(action.actionAt) }}</span>
                    </div>
                    <p class="action-desc">{{ action.description }}</p>
                    <p v-if="action.result" class="action-list__meta">结果：{{ action.result }}</p>
                    <p v-if="action.nextAction" class="action-list__meta">下一步：{{ action.nextAction }}</p>
                    <p v-if="action.voidedAt" class="action-list__void">已作废：{{ action.voidReason }}</p>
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
          </aside>
        </div>
      </template>
    </MotionReveal>

    <!-- 调整关联设备弹窗 -->
    <el-dialog v-model="assetEditorOpen" title="调整关联设备" width="640px" append-to-body>
      <p class="asset-editor-note">
        可搜索其他合同或无合同设备；保存后，关联设备与售后中心会同步更新。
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
        <el-button type="primary" :loading="assetEditorSaving" @click="saveAssets">
          保存设备
        </el-button>
      </template>
    </el-dialog>

    <!-- 添加处理记录弹窗 -->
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
        <el-form-item label="说明" required>
          <el-input v-model="actionForm.description" type="textarea" :rows="3" placeholder="详细处理说明" />
        </el-form-item>
        <el-form-item label="结果">
          <el-input v-model="actionForm.result" type="textarea" :rows="2" placeholder="排查结果/解决方案" />
        </el-form-item>
        <el-form-item label="下一步">
          <el-input v-model="actionForm.nextAction" maxlength="500" placeholder="后续跟踪事项" />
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
  color: var(--rd-ink, #1d2129);
}

/* 面包屑 */
.breadcrumb-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--rd-muted);
}
.breadcrumb-link {
  color: var(--rd-muted);
  text-decoration: none;
}
.breadcrumb-link:hover {
  color: var(--rd-accent, #165dff);
}
.breadcrumb-sep {
  color: var(--rd-line-strong);
}
.breadcrumb-current {
  color: var(--rd-ink-soft);
}

/* 标头 */
.detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.detail-head__main {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.detail-head__title-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.case-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
}
.case-no-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  font-size: 13px;
  font-weight: 500;
  color: var(--rd-ink-soft);
  background: var(--rd-surface-subtle);
  border-radius: 4px;
  cursor: pointer;
}
.case-no-badge:hover {
  background: var(--rd-line);
  color: var(--rd-accent, #165dff);
}
.copy-icon {
  font-size: 13px;
}
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 12px;
}
.status-pill__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.pill-pending {
  background: #fff7e8;
  color: #ff7d00;
}
.pill-pending .status-pill__dot {
  background: #ff7d00;
}
.pill-active {
  background: #e8f3ff;
  color: #165dff;
}
.pill-active .status-pill__dot {
  background: #165dff;
}
.pill-done {
  background: #e8ffea;
  color: #00b42a;
}
.pill-done .status-pill__dot {
  background: #00b42a;
}
.pill-muted {
  background: var(--rd-surface-subtle);
  color: var(--rd-muted);
}
.pill-muted .status-pill__dot {
  background: var(--rd-muted);
}

.detail-head__meta {
  margin: 0;
  font-size: 13px;
  color: var(--rd-muted);
}
.meta-sep {
  margin: 0 8px;
  color: var(--rd-line);
}

.detail-head__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.archive-btn {
  color: #f53f3f !important;
  border-color: #f53f3f !important;
}

/* 核心指标卡片 */
.summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 12px;
}
.summary-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 20px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 10px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}
.summary-card__icon-box {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 10px;
  flex-shrink: 0;
}
.icon-purple {
  background: #f2edfe;
  color: #722ed1;
}
.icon-blue {
  background: #e8f3ff;
  color: #165dff;
}
.icon-cyan {
  background: #e8fffb;
  color: #0fc6c2;
}
.icon-orange {
  background: #fff7e8;
  color: #ff7d00;
}
.asset-name-value {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 180px;
}
.summary-card__content {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.summary-card__label {
  font-size: 12px;
  color: var(--rd-muted);
}
.summary-card__value-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.summary-card__value {
  font-size: 16px;
  font-weight: 600;
  color: var(--rd-ink);
}
.relative-tag {
  border-radius: 4px;
  font-weight: 500;
}

/* 主网格 */
.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(320px, 0.9fr);
  gap: 16px;
  align-items: start;
}
.detail-main,
.detail-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 卡片基类 */
.panel {
  padding: 18px 20px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 10px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.02);
}
.panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}
.panel__title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.panel__title-icon {
  font-size: 16px;
  color: #165dff;
}
.panel h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--rd-ink);
}

/* 基础信息双列 */
.info-columns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px 28px;
}
.info-col {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.info-row {
  display: grid;
  grid-template-columns: 80px 1fr;
  align-items: flex-start;
  gap: 12px;
  font-size: 13px;
  line-height: 1.6;
}
.info-row__label {
  color: var(--rd-muted);
  flex-shrink: 0;
}
.info-row__value {
  color: var(--rd-ink);
  word-break: break-word;
}
.status-inline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
}
.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.tone-pending .status-dot {
  background: #ff7d00;
}
.tone-pending {
  color: #ff7d00;
}
.tone-active .status-dot {
  background: #165dff;
}
.tone-active {
  color: #165dff;
}
.tone-done .status-dot {
  background: #00b42a;
}
.tone-done {
  color: #00b42a;
}
.tone-muted {
  color: var(--rd-muted);
}

.contact-field {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.contact-phone {
  color: var(--rd-ink-soft);
}
.contact-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #165dff;
  cursor: pointer;
  padding: 2px;
}
.contact-action:hover {
  color: #0e42d2;
}
.text-muted {
  color: var(--rd-line-strong);
}

/* 编辑表单 */
.edit-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}
.edit-grid .full {
  grid-column: 1 / -1;
}
.contact-edit-line {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

/* 问题描述 */
.problem-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--rd-ink-soft);
  white-space: pre-wrap;
}

/* 处理进度垂直步骤条 */
.stepper {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.stepper__item {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding-bottom: 22px;
}
.stepper__item:not(:last-child)::before {
  content: '';
  position: absolute;
  left: 9px;
  top: 18px;
  bottom: 0;
  width: 2px;
  background: var(--rd-line);
}
.stepper__item.is-done:not(:last-child)::before {
  background: #165dff;
}
.stepper__node {
  position: relative;
  z-index: 1;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.stepper__icon-done {
  width: 18px;
  height: 18px;
  background: #165dff;
  color: var(--rd-paper-raised);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
}
.stepper__dot-current {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #ff7d00;
  box-shadow: 0 0 0 4px #ffece8;
}
.stepper__dot-empty {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid var(--rd-line-strong);
  background: var(--rd-paper-raised);
}
.stepper__content {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.stepper__label {
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink);
}
.stepper__time {
  font-size: 12px;
  color: var(--rd-muted);
}
.stepper__hint {
  font-size: 12px;
  color: #ff7d00;
}

/* 微型 Tabs */
.mini-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--rd-surface-subtle);
  padding-bottom: 6px;
}
.mini-tab-btn {
  border: 0;
  background: transparent;
  padding: 4px 10px;
  font-size: 12px;
  color: var(--rd-ink-soft);
  border-radius: 4px;
  cursor: pointer;
}
.mini-tab-btn:hover {
  background: var(--rd-surface-subtle);
}
.mini-tab-btn.active {
  background: #e8f3ff;
  color: #165dff;
  font-weight: 600;
}

/* 设备/合同小卡片 */
.asset-card-list,
.contract-card-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.linked-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: #f7f8fa;
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.2s ease;
}
.linked-card:hover {
  background: var(--rd-paper-raised);
  border-color: #165dff;
  box-shadow: 0 2px 6px rgba(22, 93, 255, 0.08);
}
.linked-card__icon-box {
  width: 36px;
  height: 36px;
  border-radius: 6px;
  background: #e8f3ff;
  color: #165dff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.icon-contract {
  background: #e8fffb;
  color: #0fc6c2;
}
.linked-card__meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.linked-card__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.linked-card__sub {
  font-size: 12px;
  color: var(--rd-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.linked-card__arrow {
  color: var(--rd-line-strong);
  font-size: 14px;
}
.empty-hint {
  font-size: 12px;
  color: var(--rd-muted);
  text-align: center;
  padding: 16px 0;
}

/* 处理记录 */
.action-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 24px 12px;
  color: var(--rd-muted);
}
.action-empty__icon {
  width: 60px;
  height: 60px;
  border-radius: 12px;
  background: var(--rd-surface-subtle);
  color: var(--rd-line-strong);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 10px;
}
.action-empty strong {
  font-size: 14px;
  color: var(--rd-ink-soft);
  margin-bottom: 4px;
}
.action-empty p {
  margin: 0;
  font-size: 12px;
}

.action-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.action-list__item {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--rd-line);
  border-radius: 6px;
  background: var(--rd-surface-subtle);
}
.action-list__item.is-voided {
  opacity: 0.6;
}
.action-list__main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.action-list__top {
  display: flex;
  align-items: center;
  gap: 8px;
}
.action-type-tag {
  font-size: 12px;
  font-weight: 600;
  color: #165dff;
}
.action-time {
  font-size: 12px;
  color: var(--rd-muted);
}
.action-desc {
  margin: 0;
  font-size: 13px;
  color: var(--rd-ink);
}
.action-list__meta {
  margin: 0;
  font-size: 12px;
  color: var(--rd-muted);
}
.action-list__void {
  margin: 0;
  font-size: 12px;
  color: #f53f3f;
}

@media (max-width: 1200px) {
  .summary-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 960px) {
  .summary-strip {
    grid-template-columns: 1fr;
  }
  .detail-grid {
    grid-template-columns: 1fr;
  }
  .info-columns {
    grid-template-columns: 1fr;
  }
}
</style>
