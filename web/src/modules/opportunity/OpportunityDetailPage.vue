<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft } from '@element-plus/icons-vue';
import type { ActivityPublic, ContractListItem, OpportunityDetail } from '@ruiding/shared';
import { TRACKING_STATUS_PRESETS } from '@ruiding/shared';
import { archiveOpp, getOpp, patchOpp, reopenOpp } from '../../api/opportunity';
import { listAccountOptions, type AccountOption } from '../../api/auth';
import { listContracts } from '../../api/contract';
import { createActivity, listActivities } from '../../api/work';
import { ApiClientError } from '../../api/client';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { fetchOrganizationSuggestions } from '../../lib/org-search';
import { useAuthStore } from '../../stores/auth';
import ContactPicker from '../../components/ContactPicker.vue';
import MotionReveal from '../../components/MotionReveal.vue';
import EntityTimeline from '../../components/EntityTimeline.vue';

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const auth = useAuthStore();
// slice-06 §2.4: legacy `research` permission keeps working for sales opportunities.
const canEdit = computed(() => auth.canEdit('opportunity') || auth.canEdit('research'));
const canContract = computed(() => auth.canView('contract'));
const canContractEdit = computed(() => auth.canEdit('contract'));

const detail = ref<OpportunityDetail | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const notFound = ref(false);

const editTitle = ref('');
const editOrganizationUnitId = ref(0);
const editOrganizationLabel = ref('');
const editPrimaryContactId = ref<number | null>(null);
const editPrimaryContactLabel = ref('');
const editOwnerAccountId = ref(0);
const trackingStatus = ref('');
const customStatus = ref('');
const sourceChoice = ref('');
const customSourceLabel = ref('');
const editAmountYuan = ref('');
const editExpectedDate = ref('');
const editProjectName = ref('');
const editProjectCode = ref('');
const editFundingSource = ref('');
const editRemark = ref('');
const saving = ref(false);
const owners = ref<AccountOption[]>([]);

const isArchived = computed(() => Boolean(detail.value?.archivedAt));
const isOpen = computed(() => detail.value?.status === 'open' && !isArchived.value);
const isEditable = computed(() => canEdit.value && !isArchived.value);
const isCoreEditable = computed(() => isEditable.value && isOpen.value);

const SOURCE_OPTIONS = [
  { label: '展会', value: 'exhibition' },
  { label: '转介绍', value: 'referral' },
  { label: '主动开发', value: 'outbound' },
  { label: '老客户', value: 'existing_customer' },
  { label: '官网', value: 'website' },
  { label: '其他', value: 'other' },
] as const;
const LABEL_BY_SOURCE_ENUM: Record<string, string> = {
  exhibition: '展会',
  referral: '转介绍',
  outbound: '主动开发',
  existing_customer: '老客户',
  website: '官网',
};
const activities = ref<ActivityPublic[]>([]);
const contracts = ref<ContractListItem[]>([]);
const activitiesLoading = ref(false);
const activitiesError = ref('');
const contractsLoading = ref(false);
const contractsError = ref('');
const trackForm = ref({ content: '', nextFollowUpAt: '' });
let detailToken = 0;
let activitiesToken = 0;
let contractsToken = 0;

function sourceLabelOf(row: OpportunityDetail): string {
  if (row.sourceLabel) return row.sourceLabel;
  return LABEL_BY_SOURCE_ENUM[row.source] ?? '未填写';
}

async function loadActivities(expectedId = detail.value?.id) {
  if (!expectedId) return;
  const token = ++activitiesToken;
  activitiesLoading.value = true;
  activitiesError.value = '';
  try {
    const feed = await listActivities({
      opportunityId: expectedId,
      pageSize: 20,
    });
    if (token !== activitiesToken || detail.value?.id !== expectedId) return;
    activities.value = feed.items;
  } catch (error) {
    if (token !== activitiesToken) return;
    activities.value = [];
    activitiesError.value = formatApiError(error, '无法加载跟进动态');
  } finally {
    if (token === activitiesToken) activitiesLoading.value = false;
  }
}

async function loadContracts(expectedId = detail.value?.id) {
  const token = ++contractsToken;
  contractsError.value = '';
  if (!expectedId || !canContract.value) {
    contracts.value = [];
    contractsLoading.value = false;
    return;
  }
  contractsLoading.value = true;
  try {
    const data = await listContracts({ opportunityId: expectedId, pageSize: 20 });
    if (token !== contractsToken || detail.value?.id !== expectedId) return;
    contracts.value = data.items;
  } catch (error) {
    if (token !== contractsToken) return;
    contracts.value = [];
    contractsError.value = formatApiError(error, '无法加载关联合同');
  } finally {
    if (token === contractsToken) contractsLoading.value = false;
  }
}

async function load() {
  const id = Number(route.params.id);
  const token = ++detailToken;
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const result = await getOpp(id);
    if (token !== detailToken) return;
    detail.value = result;
    hydrateForm(result);
    void loadActivities(id);
    void loadContracts(id);
  } catch (error) {
    if (token !== detailToken) return;
    detail.value = null;
    if (error instanceof ApiClientError && error.status === 404) {
      notFound.value = true;
    } else {
      const failure = parseContentLoadFailure(error, '无法加载销售机会详情');
      errorMessage.value = failure.errorMessage;
      forbiddenEmpty.value = failure.forbiddenEmpty;
    }
  } finally {
    if (token === detailToken) loading.value = false;
  }
}

watch(
  () => route.params.id,
  () => {
    activitiesToken += 1;
    contractsToken += 1;
    activities.value = [];
    contracts.value = [];
    activitiesError.value = '';
    contractsError.value = '';
    activitiesLoading.value = false;
    contractsLoading.value = false;
    void load();
  },
  { immediate: true },
);

function hydrateForm(row: OpportunityDetail) {
  editTitle.value = row.title ?? '';
  editOrganizationUnitId.value = row.organizationUnitId;
  editOrganizationLabel.value = row.organizationName;
  editPrimaryContactId.value = row.primaryContactId;
  editPrimaryContactLabel.value = row.primaryContactName ?? '';
  editOwnerAccountId.value = row.ownerAccountId;
  const blocker = row.currentBlocker ?? '';
  if ((TRACKING_STATUS_PRESETS as readonly string[]).includes(blocker)) {
    trackingStatus.value = blocker;
    customStatus.value = '';
  } else {
    trackingStatus.value = blocker ? 'custom' : '';
    customStatus.value = blocker;
  }
  if (row.sourceLabel) {
    sourceChoice.value = 'other';
    customSourceLabel.value = row.sourceLabel;
  } else if (row.source === 'other') {
    sourceChoice.value = '';
    customSourceLabel.value = '';
  } else {
    sourceChoice.value = row.source;
    customSourceLabel.value = '';
  }
  editAmountYuan.value =
    row.amountCents === null || row.amountCents === undefined
      ? ''
      : row.amountCents === 0
        ? ''
        : String(row.amountCents / 100);
  editExpectedDate.value = row.expectedCloseDate ?? '';
  editProjectName.value = row.projectName ?? '';
  editProjectCode.value = row.projectCode ?? '';
  editFundingSource.value = row.fundingSource ?? '';
  editRemark.value = row.remark ?? '';
}

function ownerName(ownerAccountId: number): string {
  return owners.value.find((owner) => owner.id === ownerAccountId)?.displayName ?? `账号 ${ownerAccountId}`;
}

onMounted(() => {
  void listAccountOptions()
    .then((data) => {
      owners.value = data;
    })
    .catch((error) => {
      ElMessage.warning(formatApiError(error, '负责人列表加载失败，稍后可刷新页面重试'));
    });
});

function onPickOrganization(item: { id: number; value: string }) {
  if (editOrganizationUnitId.value !== item.id) {
    editPrimaryContactId.value = null;
    editPrimaryContactLabel.value = '';
  }
  editOrganizationUnitId.value = item.id;
  editOrganizationLabel.value = item.value;
}

function onOrganizationInput() {
  if (editOrganizationUnitId.value) {
    editOrganizationUnitId.value = 0;
    editPrimaryContactId.value = null;
    editPrimaryContactLabel.value = '';
  }
}

function onOrganizationClear() {
  editOrganizationUnitId.value = 0;
  editPrimaryContactId.value = null;
  editPrimaryContactLabel.value = '';
}

function invalidateOpportunityViews() {
  queryClient.removeQueries({ queryKey: ['opportunities'] });
  queryClient.removeQueries({ queryKey: ['dashboard'] });
}

function invalidateOpportunityViewsInBackground() {
  invalidateOpportunityViews();
}

async function promptReason(title: string): Promise<string | null> {
  const { value } = await ElMessageBox.prompt('请填写原因：', title, {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    inputPattern: /.+/,
    inputErrorMessage: '必须填写原因',
  });
  return value;
}

async function onSave() {
  if (!detail.value || !isEditable.value || saving.value) return;
  saving.value = true;
  try {
    const payload: Record<string, unknown> = {
      rowVersion: detail.value.rowVersion,
    };

    const trimmedTitle = editTitle.value?.trim();
    if (trimmedTitle && trimmedTitle !== detail.value.title) {
      payload.title = trimmedTitle;
    }

    if (editOwnerAccountId.value && editOwnerAccountId.value !== detail.value.ownerAccountId) {
      payload.ownerAccountId = editOwnerAccountId.value;
    }

    const nextRemark = editRemark.value.trim() || null;
    if (nextRemark !== detail.value.remark) {
      payload.remark = nextRemark;
    }

    if (isOpen.value) {
      if (!editOrganizationUnitId.value) {
        ElMessage.warning('请选择所属机构');
        return;
      }
      if (editOrganizationUnitId.value !== detail.value.organizationUnitId) {
        payload.organizationUnitId = editOrganizationUnitId.value;
      }
      if (editPrimaryContactId.value !== detail.value.primaryContactId) {
        payload.primaryContactId = editPrimaryContactId.value;
      }

      const nextBlocker =
        trackingStatus.value === 'custom'
          ? customStatus.value?.trim() || null
          : trackingStatus.value || null;
      if (nextBlocker !== detail.value.currentBlocker) {
        payload.currentBlocker = nextBlocker;
      }

      if (!sourceChoice.value) {
        payload.source = 'other';
        payload.sourceLabel = null;
      } else if (sourceChoice.value === 'other') {
        const trimmedCustomSource = customSourceLabel.value?.trim() || '';
        if (!trimmedCustomSource) {
          ElMessage.warning('请填写其他来源');
          return;
        }
        payload.source = 'other';
        payload.sourceLabel = trimmedCustomSource;
      } else {
        payload.source = sourceChoice.value;
        payload.sourceLabel = null;
      }

      const trimmedAmount = editAmountYuan.value?.trim() ?? '';
      let nextAmountCents = 0;
      if (trimmedAmount) {
        const val = Number(trimmedAmount);
        if (Number.isFinite(val) && val >= 0) {
          nextAmountCents = Math.round(val * 100);
        }
      }
      payload.amountCents = nextAmountCents;

      if (detail.value.products?.length) {
        const productSum = detail.value.products.reduce(
          (sum, p) => sum + p.quantity * p.estimatedUnitPriceCents,
          0,
        );
        if (nextAmountCents !== productSum && nextAmountCents !== detail.value.amountCents) {
          const reason = await promptReason('金额与产品明细合计不一致，请填写原因');
          if (reason === null) {
            saving.value = false;
            return;
          }
          payload.amountOverrideReason = reason;
        }
      }

      payload.expectedCloseDate = editExpectedDate.value?.trim() || null;
      payload.projectName = editProjectName.value?.trim() || null;
      payload.projectCode = editProjectCode.value?.trim() || null;
      payload.fundingSource = editFundingSource.value?.trim() || null;
    }

    detail.value = await patchOpp(detail.value.id, payload);
    hydrateForm(detail.value);
    ElMessage.success('已保存');
    invalidateOpportunityViewsInBackground();
  } catch (error) {
    ElMessage.error(formatApiError(error, '保存失败'));
  } finally {
    saving.value = false;
  }
}

function goCreateContract() {
  if (!detail.value) return;
  void router.push({
    path: '/contracts',
    query: {
      create: '1',
      opportunityId: String(detail.value.id),
      organizationUnitId: String(detail.value.organizationUnitId),
    },
  });
}

async function onAddTracking() {
  if (!detail.value) return;
  try {
    await createActivity({
      type: 'note',
      occurredAt: new Date().toISOString(),
      opportunityId: detail.value.id,
      organizationUnitId: detail.value.organizationUnitId,
      contactId: detail.value.primaryContactId ?? undefined,
      subject: '跟踪记录',
      content: trackForm.value.content.trim() || '未填写',
      createTask: trackForm.value.nextFollowUpAt
        ? {
            title: `回访：${detail.value.title}`,
            dueAt: new Date(trackForm.value.nextFollowUpAt).toISOString(),
          }
        : null,
    });
    trackForm.value = { content: '', nextFollowUpAt: '' };
    ElMessage.success('已记录');
    invalidateOpportunityViewsInBackground();
    void loadActivities();
    void getOpp(detail.value.id)
      .then((latest) => {
        if (latest.id === detail.value?.id) detail.value = latest;
      })
      .catch((error) => {
        ElMessage.warning(formatApiError(error, '跟进已记录，但机会最新状态刷新失败'));
      });
  } catch (error) {
    ElMessage.error(formatApiError(error, '记录失败'));
  }
}

async function onArchive() {
  if (!detail.value) return;
  const reason = await promptReason('归档销售机会');
  if (reason === null) return;
  try {
    detail.value = await archiveOpp(detail.value.id, detail.value.rowVersion, reason, false);
    ElMessage.success('已归档');
    invalidateOpportunityViewsInBackground();
  } catch (error) {
    ElMessage.error(formatApiError(error, '归档失败'));
  }
}

async function onRestore() {
  if (!detail.value) return;
  const reason = await promptReason('恢复销售机会');
  if (reason === null) return;
  try {
    detail.value = await archiveOpp(detail.value.id, detail.value.rowVersion, reason, true);
    ElMessage.success('已恢复');
    invalidateOpportunityViewsInBackground();
  } catch (error) {
    ElMessage.error(formatApiError(error, '恢复失败'));
  }
}

const reopenOpen = ref(false);
const reopenSaving = ref(false);
const reopenError = ref('');
const reopenForm = ref({ reason: '', expectedCloseDate: '', nextActionSummary: '', nextActionDueDate: '' });
function onReopenFollowUp() {
  reopenForm.value = { reason:'', expectedCloseDate:'', nextActionSummary:'', nextActionDueDate:'' };
  reopenError.value = ''; reopenOpen.value = true;
}
async function submitReopenFollowUp() {
  if (!detail.value) return;
  if (!reopenForm.value.reason.trim()) { reopenError.value='请填写重新开启原因'; return; }
  reopenSaving.value=true; reopenError.value='';
  try {
    const created = await reopenOpp(detail.value.id, {
      rowVersion: detail.value.rowVersion,
      reason: reopenForm.value.reason.trim(),
      expectedCloseDate: reopenForm.value.expectedCloseDate || undefined,
      nextActionSummary: reopenForm.value.nextActionSummary.trim() || undefined,
      nextActionDueDate: reopenForm.value.nextActionDueDate || undefined,
    });
    invalidateOpportunityViewsInBackground();
    reopenOpen.value = false;
    ElMessage.success('已创建后续机会');
    void router.push(`/opportunities/${created.id}`);
  } catch (error) { reopenError.value=formatApiError(error,'操作失败，请检查后重试'); }
  finally { reopenSaving.value=false; }
}

</script>

<template>
  <div v-loading="loading" class="opp-detail-page">
    <el-button link :icon="ArrowLeft" class="back-link" @click="router.back()">
      返回销售机会列表
    </el-button>

    <MotionReveal :content-key="detail?.id ?? (notFound ? 'missing' : 'idle')">
      <el-empty v-if="notFound" description="找不到这个销售机会，可能已归档或链接失效。请返回列表。" />
      <el-empty v-else-if="forbiddenEmpty" description="暂无权限查看此销售机会" />
      <div v-else-if="errorMessage" class="detail-load-error">
        <el-alert :title="errorMessage" type="error" :closable="false" show-icon />
        <el-button @click="load()">重新加载</el-button>
      </div>
      <template v-else-if="detail">
        <header class="opp-hero">
          <div class="opp-hero__main">
            <div class="opp-hero__title-row">
              <h1>{{ detail.title }}</h1>
              <span class="opp-id">#{{ detail.id }}</span>
              <el-tag
                :type="
                  detail.status === 'won'
                    ? 'success'
                    : detail.status === 'lost'
                      ? 'danger'
                      : detail.status === 'on_hold'
                        ? 'warning'
                        : 'primary'
                "
                effect="light"
              >
                {{
                  detail.status === 'won'
                    ? '已成交'
                    : detail.status === 'lost'
                      ? '已丢单'
                      : detail.status === 'on_hold'
                        ? '暂缓'
                        : '跟进中'
                }}
              </el-tag>
              <el-tag v-if="isArchived" type="info" effect="plain">已归档</el-tag>
            </div>
            <p class="opp-hero__sub">
              所属机构：<el-button
                v-if="detail.organizationUnitId"
                link
                type="primary"
                @click="
                  router.push({
                    path: '/customer-map',
                    query: { id: String(detail.organizationUnitId) },
                  })
                "
              >{{ detail.organizationName }}</el-button>
              <span v-else>{{ detail.organizationName }}</span>
              <span class="sub-sep">·</span>
              联系人：{{ detail.primaryContactName ?? '未关联' }}
            </p>
          </div>

          <div class="header-actions">
            <el-button
              v-if="
                canContractEdit &&
                (detail.status === 'open' || detail.status === 'on_hold') &&
                !detail.archivedAt
              "
              type="primary"
              @click="goCreateContract"
            >
              签合同
            </el-button>
            <el-button
              v-if="canEdit && (detail.status === 'won' || detail.status === 'lost')"
              @click="onReopenFollowUp"
            >
              开启后续机会
            </el-button>
            <el-button
              v-if="canEdit && !detail.archivedAt"
              type="danger"
              plain
              @click="onArchive"
            >
              归档
            </el-button>
            <el-button v-else-if="canEdit && detail.archivedAt" @click="onRestore">
              恢复
            </el-button>
          </div>
        </header>

        <section class="summary-strip" aria-label="关键指标">
          <div class="summary-card">
            <span class="summary-card__label">预计金额</span>
            <strong class="summary-card__value mono-num">
              {{ detail.amountCents ? (detail.amountCents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '未填写' }}
              <span v-if="detail.amountCents" class="summary-card__unit">元</span>
            </strong>
          </div>
          <div class="summary-card">
            <span class="summary-card__label">跟进状态</span>
            <strong class="summary-card__value text-truncate">{{ detail.currentBlocker || '暂无' }}</strong>
          </div>
          <div class="summary-card">
            <span class="summary-card__label">所属机构</span>
            <strong class="summary-card__value text-truncate">{{ detail.organizationName }}</strong>
          </div>
          <div class="summary-card">
            <span class="summary-card__label">预计成交</span>
            <strong class="summary-card__value mono-num">{{ detail.expectedCloseDate ?? '未填写' }}</strong>
          </div>
        </section>

        <el-alert
          v-for="(warning, index) in detail.warnings"
          :key="index"
          :title="warning"
          type="warning"
          :closable="false"
          show-icon
          class="opp-warning-alert"
        />

        <div class="opp-layout">
          <!-- Left Column: Details -->
          <div class="opp-layout__main">
            <el-card class="detail-card">
              <template #header>
                <div class="card-header">
                  <span class="card-title">基本资料</span>
                  <el-button
                    v-if="isEditable"
                    type="primary"
                    size="small"
                    :loading="saving"
                    @click="onSave"
                  >
                    保存修改
                  </el-button>
                </div>
              </template>

              <el-descriptions :column="2" border class="opp-descriptions">
                <el-descriptions-item label="主题" :span="2">
                  <el-input
                    v-if="isEditable"
                    v-model="editTitle"
                    placeholder="销售机会主题"
                    style="max-width: 360px"
                  />
                  <template v-else>{{ detail.title }}</template>
                </el-descriptions-item>

                <el-descriptions-item label="所属机构">
                  <el-autocomplete
                    v-if="isCoreEditable"
                    v-model="editOrganizationLabel"
                    :fetch-suggestions="fetchOrganizationSuggestions"
                    placeholder="搜索机构名称"
                    clearable
                    style="width: 100%"
                    data-testid="opportunity-detail-organization"
                    @input="onOrganizationInput"
                    @select="onPickOrganization"
                    @clear="onOrganizationClear"
                  />
                  <template v-else>{{ detail.organizationName }}</template>
                </el-descriptions-item>

                <el-descriptions-item label="相关联系人">
                  <ContactPicker
                    v-if="isCoreEditable"
                    v-model="editPrimaryContactId"
                    v-model:label="editPrimaryContactLabel"
                    :organization-unit-id="editOrganizationUnitId || null"
                    data-testid="opportunity-detail-contact"
                  />
                  <template v-else>{{ detail.primaryContactName ?? '未关联' }}</template>
                </el-descriptions-item>

                <el-descriptions-item label="负责人">
                  <el-select
                    v-if="isEditable"
                    v-model="editOwnerAccountId"
                    placeholder="选择负责人"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="owner in owners"
                      :key="owner.id"
                      :label="owner.displayName"
                      :value="owner.id"
                    />
                  </el-select>
                  <template v-else>
                    {{ ownerName(detail.ownerAccountId) }}
                  </template>
                </el-descriptions-item>

                <el-descriptions-item label="来源渠道">
                  <template v-if="isCoreEditable">
                    <div class="source-editor">
                      <el-select
                        v-model="sourceChoice"
                        placeholder="可空"
                        clearable
                        style="width: 160px"
                      >
                        <el-option
                          v-for="item in SOURCE_OPTIONS"
                          :key="item.value"
                          :label="item.label"
                          :value="item.value"
                        />
                      </el-select>
                      <el-input
                        v-if="sourceChoice === 'other'"
                        v-model="customSourceLabel"
                        maxlength="200"
                        placeholder="请填写其他来源"
                        clearable
                      />
                    </div>
                  </template>
                  <template v-else>{{ sourceLabelOf(detail) }}</template>
                </el-descriptions-item>

                <el-descriptions-item label="预计金额（元）">
                  <el-input
                    v-if="isCoreEditable"
                    v-model="editAmountYuan"
                    placeholder="可空"
                    style="width: 160px"
                  />
                  <template v-else>
                    <span class="mono-num">{{ detail.amountCents ? (detail.amountCents / 100).toLocaleString() : '未填写' }}</span>
                  </template>
                </el-descriptions-item>

                <el-descriptions-item label="预计成交">
                  <el-date-picker
                    v-if="isCoreEditable"
                    v-model="editExpectedDate"
                    type="date"
                    format="YYYY/MM/DD"
                    value-format="YYYY-MM-DD"
                    placeholder="选择日期（可空）"
                    popper-class="rd-date-popper"
                    style="width: 160px"
                  />
                  <template v-else>
                    <span class="mono-num">{{ detail.expectedCloseDate ?? '未填写' }}</span>
                  </template>
                </el-descriptions-item>

                <el-descriptions-item label="跟进状态">
                  <template v-if="isCoreEditable">
                    <div class="status-row">
                      <el-select
                        v-model="trackingStatus"
                        placeholder="选择或自定义"
                        clearable
                        style="width: 140px"
                      >
                        <el-option
                          v-for="item in TRACKING_STATUS_PRESETS"
                          :key="item"
                          :label="item"
                          :value="item"
                        />
                        <el-option label="自定义…" value="custom" />
                      </el-select>
                      <el-input
                        v-if="trackingStatus === 'custom'"
                        v-model="customStatus"
                        placeholder="自定义状态"
                        style="width: 140px"
                      />
                    </div>
                  </template>
                  <template v-else>{{ detail.currentBlocker || '暂无' }}</template>
                </el-descriptions-item>

                <el-descriptions-item label="课题名称">
                  <el-input
                    v-if="isCoreEditable"
                    v-model="editProjectName"
                    placeholder="可空"
                    style="width: 180px"
                  />
                  <template v-else>{{ detail.projectName ?? '未填写' }}</template>
                </el-descriptions-item>

                <el-descriptions-item label="基金号/编号">
                  <el-input
                    v-if="isCoreEditable"
                    v-model="editProjectCode"
                    placeholder="可空"
                    style="width: 160px"
                  />
                  <template v-else>{{ detail.projectCode ?? '未填写' }}</template>
                </el-descriptions-item>

                <el-descriptions-item label="经费来源" :span="2">
                  <el-input
                    v-if="isCoreEditable"
                    v-model="editFundingSource"
                    placeholder="可空"
                    style="max-width: 320px"
                  />
                  <template v-else>{{ detail.fundingSource ?? '未填写' }}</template>
                </el-descriptions-item>

                <el-descriptions-item label="备注" :span="2">
                  <el-input
                    v-if="isEditable"
                    v-model="editRemark"
                    type="textarea"
                    :rows="3"
                    maxlength="5000"
                    show-word-limit
                    placeholder="补充说明（可空）"
                  />
                  <template v-else>{{ detail.remark ?? '未填写' }}</template>
                </el-descriptions-item>
              </el-descriptions>
            </el-card>
          </div>

          <!-- Right Column: Activities, Contracts & Timeline -->
          <div class="opp-layout__aside">
            <el-card class="detail-card">
              <template #header>
                <span class="card-title">快速记跟进</span>
              </template>
              <div v-if="canEdit" class="track-form">
                <el-input
                  v-model="trackForm.content"
                  type="textarea"
                  :rows="3"
                  placeholder="记录商机沟通进展，例如：9月8日电话报价、客户要求补充方案"
                />
                <el-date-picker
                  v-model="trackForm.nextFollowUpAt"
                  type="datetime"
                  placeholder="下次跟进时间（可空）"
                  format="YYYY-MM-DD HH:mm"
                  value-format="YYYY-MM-DDTHH:mm:ss"
                  style="width: 100%"
                />
                <el-button type="primary" @click="onAddTracking">添加跟踪记录</el-button>
              </div>
              <p v-else class="hint">暂无编辑权限</p>
            </el-card>

            <el-card class="detail-card">
              <template #header>
                <div class="card-header">
                  <span class="card-title">跟踪记录</span>
                  <span class="card-badge mono-num">{{ activities.length }}</span>
                </div>
              </template>
              <el-skeleton v-if="activitiesLoading" :rows="3" animated />
              <el-alert
                v-else-if="activitiesError"
                :title="activitiesError"
                type="error"
                :closable="false"
                show-icon
              >
                <el-button link type="primary" size="small" @click="loadActivities()"
                  >重试</el-button
                >
              </el-alert>
              <el-timeline v-else-if="activities.length" class="feed">
                <el-timeline-item
                  v-for="item in activities"
                  :key="item.id"
                  :timestamp="item.occurredAt"
                >
                  {{ item.content }}
                </el-timeline-item>
              </el-timeline>
              <p v-else class="hint">暂无跟踪记录</p>
            </el-card>

            <el-card v-if="canContract" class="detail-card">
              <template #header>
                <div class="card-header">
                  <span class="card-title">关联合同</span>
                  <span class="card-badge mono-num">{{ contracts.length }}</span>
                </div>
              </template>
              <el-skeleton v-if="contractsLoading" :rows="2" animated />
              <el-alert
                v-else-if="contractsError"
                :title="contractsError"
                type="error"
                :closable="false"
                show-icon
              >
                <el-button link type="primary" size="small" @click="loadContracts()"
                  >重试</el-button
                >
              </el-alert>
              <p v-else-if="contracts.length === 0" class="hint">尚未关联合同</p>
              <ul v-else class="contract-list">
                <li v-for="item in contracts" :key="item.id">
                  <el-button link type="primary" @click="router.push(`/contracts/${item.id}`)">
                    {{ item.contractNo }} {{ item.title }}
                  </el-button>
                </li>
              </ul>
            </el-card>

            <EntityTimeline
              v-if="detail"
              entity-type="opportunity"
              :entity-id="detail.id"
              title="跨模块动态"
              :exclude-event-types="['activity']"
              empty-text="暂无跨模块动态"
              variant="plain"
            />
          </div>
        </div>
      </template>
    </MotionReveal>
  </div>
<el-dialog v-model="reopenOpen" title="重新开启后续机会" width="520px" :close-on-click-modal="!reopenSaving">
    <el-alert v-if="reopenError" :title="reopenError" type="error" :closable="false" />
    <p>补充后续跟进安排，资料要求按当前平台规则检查。</p>
    <el-form label-position="top">
      <el-form-item label="重新开启原因"><el-input v-model="reopenForm.reason" type="textarea" maxlength="1000" /></el-form-item>
      <el-form-item label="预计成交日期"><el-date-picker v-model="reopenForm.expectedCloseDate" type="date" value-format="YYYY-MM-DD" /></el-form-item>
      <el-form-item label="下一步内容"><el-input v-model="reopenForm.nextActionSummary" maxlength="500" /></el-form-item>
      <el-form-item label="下一步日期"><el-date-picker v-model="reopenForm.nextActionDueDate" type="date" value-format="YYYY-MM-DD" /></el-form-item>
    </el-form>
    <template #footer><el-button :disabled="reopenSaving" @click="reopenOpen=false">取消</el-button><el-button type="primary" :loading="reopenSaving" @click="submitReopenFollowUp">创建后续机会</el-button></template>
  </el-dialog>
</template>

<style scoped>
.opp-detail-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.back-link {
  align-self: flex-start;
  padding: 0;
  font-size: 13px;
  color: var(--rd-muted);
  margin-bottom: -4px;
}

.opp-hero {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 16px;
  padding: 4px 0 8px;
}

.opp-hero__main {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.opp-id {
  font-size: 13px;
  font-weight: 500;
  color: var(--rd-muted);
  font-variant-numeric: tabular-nums;
}

.opp-hero__title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.opp-hero__title-row h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
  line-height: 1.2;
}

.opp-hero__sub {
  margin: 0;
  font-size: 13px;
  color: var(--rd-muted);
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.sub-sep {
  margin: 0 4px;
  color: var(--rd-line-dark, #cbd5e1);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.summary-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 18px;
  border-right: 1px solid var(--rd-line);
}

.summary-card:last-child {
  border-right: 0;
}

.summary-card__label {
  color: var(--rd-muted);
  font-size: 12px;
}

.summary-card__value {
  font-size: 20px;
  font-weight: 700;
  color: var(--rd-ink);
}

.summary-card__unit {
  font-size: 13px;
  font-weight: 400;
  color: var(--rd-muted);
  margin-left: 2px;
}

.mono-num {
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
}

.text-truncate {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.opp-warning-alert {
  margin-top: 4px;
}

.opp-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.opp-layout__main,
.opp-layout__aside {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.detail-card {
  --el-card-border-color: var(--rd-line);
  --el-card-border-radius: var(--rd-radius-lg);
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.card-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--rd-ink);
}

.card-badge {
  font-size: 12px;
  color: var(--rd-muted);
  background: var(--rd-paper);
  padding: 2px 8px;
  border-radius: 9999px;
  border: 1px solid var(--rd-line);
}

.status-row {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}

.source-editor {
  display: flex;
  width: 100%;
  max-width: 240px;
  flex-direction: column;
  gap: 6px;
}

.track-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.feed {
  padding-left: 4px;
  margin-top: 8px;
}

.hint {
  color: var(--el-text-color-secondary);
  font-size: 13px;
  margin: 0;
}

.contract-list {
  margin: 0;
  padding-left: 18px;
}

@media (max-width: 960px) {
  .opp-layout {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 768px) {
  .summary-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .summary-card:nth-child(2) {
    border-right: 0;
  }

  .summary-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }
}
</style>
