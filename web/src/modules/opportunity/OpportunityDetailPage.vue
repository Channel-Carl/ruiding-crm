<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { ActivityPublic, ContractListItem, OpportunityDetail } from '@ruiding/shared';
import { TRACKING_STATUS_PRESETS } from '@ruiding/shared';
import { archiveOpp, getOpp, patchOpp, reopenOpp } from '../../api/opportunity';
import { listContracts } from '../../api/contract';
import { createActivity, listActivities } from '../../api/work';
import { ApiClientError } from '../../api/client';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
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
const trackingStatus = ref('');
const customStatus = ref('');
const sourceChannel = ref('');
const editAmountYuan = ref('');
const editExpectedDate = ref('');
const editProjectName = ref('');
const editProjectCode = ref('');
const editFundingSource = ref('');
const saving = ref(false);

const isArchived = computed(() => Boolean(detail.value?.archivedAt));
const isOpen = computed(() => detail.value?.status === 'open' && !isArchived.value);
const isEditable = computed(() => canEdit.value && !isArchived.value);
const isCoreEditable = computed(() => isEditable.value && isOpen.value);

const SOURCE_PRESETS = ['展会', '转介绍', '主动开发', '老客户', '官网'] as const;
const SOURCE_ENUM_BY_LABEL: Record<string, string> = {
  展会: 'exhibition',
  转介绍: 'referral',
  主动开发: 'outbound',
  老客户: 'existing_customer',
  官网: 'website',
};
const LABEL_BY_SOURCE_ENUM: Record<string, string> = {
  exhibition: '展会',
  referral: '转介绍',
  outbound: '主动开发',
  existing_customer: '老客户',
  website: '官网',
};
const activities = ref<ActivityPublic[]>([]);
const contracts = ref<ContractListItem[]>([]);
const trackForm = ref({ content: '', nextFollowUpAt: '' });

function sourceLabelOf(row: OpportunityDetail): string {
  if (row.sourceLabel) return row.sourceLabel;
  return LABEL_BY_SOURCE_ENUM[row.source] ?? '未填写';
}

async function loadActivities() {
  if (!detail.value) return;
  const feed = await listActivities({
    opportunityId: detail.value.id,
    pageSize: 20,
  });
  activities.value = feed.items;
}

async function loadContracts() {
  if (!detail.value || !canContract.value) {
    contracts.value = [];
    return;
  }
  try {
    const data = await listContracts({ opportunityId: detail.value.id, pageSize: 20 });
    contracts.value = data.items;
  } catch {
    contracts.value = [];
  }
}

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    detail.value = await getOpp(Number(route.params.id));
    hydrateForm(detail.value);
    await Promise.all([loadActivities(), loadContracts()]);
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) {
      notFound.value = true;
    } else {
      const failure = parseContentLoadFailure(error, '无法加载销售机会详情');
      errorMessage.value = failure.errorMessage;
      forbiddenEmpty.value = failure.forbiddenEmpty;
    }
  } finally {
    loading.value = false;
  }
}

function hydrateForm(row: OpportunityDetail) {
  editTitle.value = row.title ?? '';
  const blocker = row.currentBlocker ?? '';
  if ((TRACKING_STATUS_PRESETS as readonly string[]).includes(blocker)) {
    trackingStatus.value = blocker;
    customStatus.value = '';
  } else {
    trackingStatus.value = blocker ? 'custom' : '';
    customStatus.value = blocker;
  }
  sourceChannel.value = sourceLabelOf(row) === '未填写' ? '' : sourceLabelOf(row);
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
}

onMounted(load);

function invalidateOpportunityViews() {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['opportunities'] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
  ]);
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

    if (isOpen.value) {
      const nextBlocker =
        trackingStatus.value === 'custom'
          ? customStatus.value?.trim() || null
          : trackingStatus.value || null;
      if (nextBlocker !== detail.value.currentBlocker) {
        payload.currentBlocker = nextBlocker;
      }

      const trimmedSource = sourceChannel.value?.trim() || '';
      if (!trimmedSource) {
        payload.source = 'other';
        payload.sourceLabel = null;
      } else if (SOURCE_ENUM_BY_LABEL[trimmedSource]) {
        payload.source = SOURCE_ENUM_BY_LABEL[trimmedSource];
        payload.sourceLabel = null;
      } else {
        payload.source = 'other';
        payload.sourceLabel = trimmedSource;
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
    await invalidateOpportunityViews();
    ElMessage.success('已保存');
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
    await invalidateOpportunityViews();
    ElMessage.success('已记录');
    await loadActivities();
    detail.value = await getOpp(detail.value.id);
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
    await invalidateOpportunityViews();
    ElMessage.success('已归档');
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
    await invalidateOpportunityViews();
    ElMessage.success('已恢复');
  } catch (error) {
    ElMessage.error(formatApiError(error, '恢复失败'));
  }
}

async function onReopenFollowUp() {
  if (!detail.value) return;
  const reason = await promptReason('重新开启后续机会');
  if (reason === null) return;
  try {
    const created = await reopenOpp(detail.value.id, {
      rowVersion: detail.value.rowVersion,
      reason,
    });
    await invalidateOpportunityViews();
    ElMessage.success('已创建后续机会');
    void router.push(`/opportunities/${created.id}`);
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}
</script>

<template>
  <el-card v-loading="loading">
    <template #header>
      <div class="header-row">
        <span>销售机会详情</span>
        <div class="header-actions">
          <el-button
            v-if="
              canContractEdit &&
              detail &&
              (detail.status === 'open' || detail.status === 'on_hold') &&
              !detail.archivedAt
            "
            type="primary"
            @click="goCreateContract"
          >
            签合同
          </el-button>
          <el-button
            v-if="canEdit && detail && (detail.status === 'won' || detail.status === 'lost')"
            @click="onReopenFollowUp"
          >
            开启后续机会
          </el-button>
          <el-button @click="router.back()">返回</el-button>
        </div>
      </div>
    </template>
    <MotionReveal :content-key="detail?.id ?? (notFound ? 'missing' : 'idle')">
      <el-empty v-if="notFound" description="找不到这个销售机会，可能已归档或链接失效。请返回列表。" />
      <el-empty v-else-if="forbiddenEmpty" description="暂无" />
      <el-alert
        v-else-if="errorMessage"
        :title="errorMessage"
        type="error"
        :closable="false"
        show-icon
      />
      <template v-else-if="detail">
        <el-alert
          v-for="(warning, index) in detail.warnings"
          :key="index"
          :title="warning"
          type="warning"
          :closable="false"
          show-icon
        />
        <el-descriptions :column="2" border>
          <el-descriptions-item label="主题">
            <el-input
              v-if="isEditable"
              v-model="editTitle"
              placeholder="销售机会主题"
              style="width: 220px"
            />
            <template v-else>{{ detail.title }}</template>
          </el-descriptions-item>
          <el-descriptions-item label="所属机构">{{
            detail.organizationName
          }}</el-descriptions-item>
          <el-descriptions-item label="联系人">{{
            detail.primaryContactName ?? '未关联'
          }}</el-descriptions-item>
          <el-descriptions-item label="来源渠道">
            <template v-if="isCoreEditable">
              <el-select
                v-model="sourceChannel"
                placeholder="可空"
                clearable
                allow-create
                filterable
                style="width: 160px"
              >
                <el-option v-for="item in SOURCE_PRESETS" :key="item" :label="item" :value="item" />
              </el-select>
            </template>
            <template v-else>{{ sourceLabelOf(detail) }}</template>
          </el-descriptions-item>
          <el-descriptions-item label="预计金额（元）">
            <el-input
              v-if="isCoreEditable"
              v-model="editAmountYuan"
              placeholder="可空"
              style="width: 140px"
            />
            <template v-else>{{
              detail.amountCents ? (detail.amountCents / 100).toLocaleString() : '未填写'
            }}</template>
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
              style="width: 170px"
            />
            <template v-else>{{ detail.expectedCloseDate ?? '未填写' }}</template>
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
          <el-descriptions-item label="经费来源">
            <el-input
              v-if="isCoreEditable"
              v-model="editFundingSource"
              placeholder="可空"
              style="width: 180px"
            />
            <template v-else>{{ detail.fundingSource ?? '未填写' }}</template>
          </el-descriptions-item>
          <el-descriptions-item label="跟进状态">
            <template v-if="isCoreEditable">
              <div class="status-row">
                <el-select
                  v-model="trackingStatus"
                  placeholder="选择或自定义"
                  clearable
                  style="width: 150px"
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
                  style="width: 160px"
                />
              </div>
            </template>
            <template v-else>{{ detail.currentBlocker || '暂无' }}</template>
          </el-descriptions-item>
        </el-descriptions>
        <el-button
          v-if="isEditable"
          class="save-basics"
          size="small"
          type="primary"
          :loading="saving"
          @click="onSave"
        >
          保存修改
        </el-button>
        <div class="sections">
          <section>
            <h4>跟踪记录</h4>
            <el-timeline v-if="activities.length" class="feed">
              <el-timeline-item
                v-for="item in activities"
                :key="item.id"
                :timestamp="item.occurredAt"
              >
                {{ item.content }}
              </el-timeline-item>
            </el-timeline>
            <p v-else class="hint">暂无跟踪记录</p>
            <div v-if="canEdit" class="track-form">
              <el-input
                v-model="trackForm.content"
                type="textarea"
                :rows="2"
                placeholder="例如：9月8日电话报价"
              />
              <el-date-picker
                v-model="trackForm.nextFollowUpAt"
                type="datetime"
                placeholder="下次跟踪时间（可空）"
                format="YYYY-MM-DD HH:mm"
                value-format="YYYY-MM-DDTHH:mm:ss"
                style="width: 100%"
              />
              <el-button type="primary" @click="onAddTracking">添加跟踪记录</el-button>
            </div>
          </section>
          <section v-if="canContract">
            <h4>关联合同</h4>
            <p v-if="contracts.length === 0" class="hint">尚未关联合同</p>
            <ul v-else class="contract-list">
              <li v-for="item in contracts" :key="item.id">
                <el-button link type="primary" @click="router.push(`/contracts/${item.id}`)">
                  {{ item.contractNo }} {{ item.title }}
                </el-button>
              </li>
            </ul>
          </section>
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
        <div v-if="canEdit && !detail.archivedAt" class="actions">
          <el-tag v-if="detail.status === 'won'" type="success">已成交</el-tag>
          <el-tag v-else-if="detail.status === 'lost'" type="danger">已丢单</el-tag>
          <el-button type="danger" plain @click="onArchive">归档</el-button>
        </div>
        <div v-else-if="canEdit && detail.archivedAt" class="actions">
          <el-button @click="onRestore">恢复</el-button>
        </div>
      </template>
    </MotionReveal>
  </el-card>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 0;
}
.header-actions {
  display: flex;
  gap: 8px;
}
.save-basics {
  margin-top: 8px;
}
.sections {
  margin-top: 12px;
}
.actions {
  margin-top: 12px;
  display: flex;
  gap: 8px;
  align-items: center;
}
.status-row {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.track-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
  max-width: min(520px, 100%);
}
.feed {
  padding-left: 4px;
}
.hint {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.contract-list {
  margin: 0;
  padding-left: 18px;
}
h4 {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
}
</style>
