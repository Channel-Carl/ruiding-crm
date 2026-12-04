<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage, inYuan } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: oppColsAll,
  displayColumns: oppColsDisplay,
  savePersonalConfig: saveOppPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetOppDefault,
  saveAsSystemDefault: saveOppSystem,
  isSavingSystem: isOppSavingSystem,
} = useListColumns('opportunity-list', getListDefaultColumns('opportunity-list'));
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import type { OpportunityListItem, OrganizationUnitPublic } from '@ruiding/shared';
import { TRACKING_STATUS_PRESETS } from '@ruiding/shared';
import { createOpp, listOpps, oppStats } from '../../api/opportunity';
import { listAccountOptions, type AccountOption } from '../../api/auth';
import { getContact } from '../../api/contact';
import { getOrg, searchOrgs } from '../../api/organization';
import {
  contentEmptyDescription,
  formatApiError,
  parseContentLoadFailure,
} from '../../lib/api-error';
import { beijingToday } from '../../lib/beijing-time';
import { yuan as formatYuan } from '../../utils/format';
import { useAuthStore } from '../../stores/auth';
import { deltaTone, formatDelta, formatMoney } from '../foundation/home/home-utils';
import MotionReveal from '../../components/MotionReveal.vue';
import OrgQuickCreateDialog from '../../components/OrgQuickCreateDialog.vue';
import ContactPicker from '../../components/ContactPicker.vue';
import { useListRouteQuery, useStablePageMeta } from '../../composables/useListRouteQuery';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';
import { fetchOrganizationSuggestions } from '../../lib/org-search';

const route = useRoute();
const router = useRouter();
const { setQuery } = useListRouteQuery();
const queryClient = useQueryClient();
const auth = useAuthStore();
// slice-06 §2.4: legacy `research` permission keeps working for sales opportunities.
const canEdit = computed(() => auth.canEdit('opportunity') || auth.canEdit('research'));

const owners = ref<AccountOption[]>([]);

const editorOpen = ref(false);
const form = ref({
  title: '',
  organizationUnitId: 0,
  organizationLabel: '',
  primaryContactId: '',
  primaryContactLabel: '',
  sourceChoice: '',
  customSourceLabel: '',
  amountYuan: '',
  expectedCloseDate: '',
  nextActionSummary: '',
  nextActionDueDate: '',
});

const SOURCE_FILTER_OPTIONS: Array<{ label: string; value: string }> = [
  { label: '展会', value: 'exhibition' },
  { label: '转介绍', value: 'referral' },
  { label: '主动开发', value: 'outbound' },
  { label: '老客户', value: 'existing_customer' },
  { label: '官网', value: 'website' },
  { label: '其他', value: 'other' },
];

const SOURCE_LABELS: Record<string, string> = {
  exhibition: '展会',
  referral: '转介绍',
  outbound: '主动开发',
  existing_customer: '老客户',
  website: '官网',
  other: '其他',
};

const SORT_OPTIONS = [
  { label: '状态顺序（同状态最近更新优先）', value: 'trackingStatus' },
  { label: '预计成交（近→远）', value: 'expectedCloseAsc' },
  { label: '预计成交（远→近）', value: 'expectedCloseDate' },
  { label: '最近更新', value: 'updatedAt' },
  { label: '金额（大→小）', value: 'amountCents' },
  { label: '创建时间（新→旧）', value: 'createdAt' },
];

function sourcePayload(
  source: string,
  customLabel: string,
): { source?: string; sourceLabel?: string | null } {
  if (!source) return {};
  if (source === 'other') return { source, sourceLabel: customLabel.trim() };
  return { source, sourceLabel: null };
}

function sourceText(row: OpportunityListItem): string {
  if (row.sourceLabel) return row.sourceLabel;
  return SOURCE_LABELS[row.source] ?? '未填写';
}

const q = computed(() => String(route.query.q ?? ''));
const trackingFilter = computed(() => String(route.query.tracking ?? ''));
const statusFilter = computed(() => String(route.query.status ?? ''));
const sourceFilter = computed(() => String(route.query.source ?? ''));
const ownerFilter = computed(() => String(route.query.owner ?? ''));
const fromFilter = computed(() => String(route.query.from ?? ''));
const toFilter = computed(() => String(route.query.to ?? ''));
const sort = computed(() => String(route.query.sort ?? 'trackingStatus'));
const missingNextFilter = computed(() => String(route.query.missingNextAction ?? ''));
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));
const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, Number(route.query.pageSize) || 20)));

const listFilters = computed(() => ({
  q: q.value || undefined,
  trackingStatus: trackingFilter.value || undefined,
  status: statusFilter.value || undefined,
  source: sourceFilter.value || undefined,
  ownerAccountId: ownerFilter.value || undefined,
  expectedCloseFrom: fromFilter.value || undefined,
  expectedCloseTo: toFilter.value || undefined,
  sort: sort.value || undefined,
  missingNextAction: missingNextFilter.value || undefined,
  organizationUnitId: organizationUnitId.value || undefined,
  page: page.value,
  pageSize: pageSize.value,
}));

const {
  data: listResult,
  isPending: listPending,
  isError: listIsError,
  error: listError,
} = useQuery({
  queryKey: computed(() => ['opportunities', listFilters.value]),
  queryFn: ({ signal }) => listOpps(listFilters.value, signal),
  placeholderData: keepPreviousData,
});

const items = computed(() => listResult.value?.items ?? []);
const { stableTotal } = useStablePageMeta(() => listResult.value?.total);
const total = stableTotal;
const loading = computed(() => listPending.value);
const listFailure = computed(() => {
  if (!listIsError.value || !listError.value) {
    return { errorMessage: '', forbiddenEmpty: false };
  }
  return parseContentLoadFailure(listError.value, '无法加载销售机会');
});
const errorMessage = computed(() => listFailure.value.errorMessage);
const forbiddenEmpty = computed(() => listFailure.value.forbiddenEmpty);
const listTableRef = ref<TableInstanceLike | null>(null);
const { onTableScroll } = useListScrollRestore({
  ready: () => !listPending.value && !!listResult.value,
  table: listTableRef,
});

watch([listResult, page], () => {
  const data = listResult.value;
  if (data && data.items.length === 0 && page.value > 1 && data.total > 0) {
    setQuery({ page: undefined });
  }
});

const { data: stats, isError: statsIsError } = useQuery({
  queryKey: ['opportunities', 'stats'],
  queryFn: ({ signal }) => oppStats(signal),
});

function invalidateOpportunities() {
  return queryClient.invalidateQueries({ queryKey: ['opportunities'] });
}

onMounted(async () => {
  void listAccountOptions()
    .then((data) => {
      owners.value = data;
    })
    .catch(() => {
      owners.value = [];
    });
  if (route.query.create === '1') {
    form.value.organizationUnitId = Number(route.query.organizationUnitId ?? 0) || 0;
    form.value.primaryContactId = String(route.query.primaryContactId ?? '');
    if (form.value.organizationUnitId) {
      try {
        const org = await getOrg(form.value.organizationUnitId);
        form.value.organizationLabel = org.path.join(' / ');
      } catch {
        form.value.organizationLabel = '';
      }
    }
    if (form.value.primaryContactId) {
      try {
        const contact = await getContact(Number(form.value.primaryContactId));
        form.value.primaryContactLabel = contact.name;
      } catch {
        form.value.primaryContactLabel = '';
        form.value.primaryContactId = '';
      }
    }
    if (canEdit.value) editorOpen.value = true;
  }
});

function deltaBps(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 10000);
}

const kpiCards = computed(() => {
  const data = stats.value;
  if (!data) return [];
  return [
    {
      key: 'active',
      label: '活跃商机',
      value: data.activeCount.toLocaleString('zh-CN'),
      sub: `上月末 ${data.activeCountPrev.toLocaleString('zh-CN')}`,
      delta: deltaBps(data.activeCount, data.activeCountPrev),
      clickable: false,
      active: false,
    },
    {
      key: 'amount',
      label: '商机总金额',
      value: formatMoney(data.activeAmountCents),
      sub: `上月末 ${formatMoney(data.activeAmountCentsPrev)}`,
      delta: deltaBps(data.activeAmountCents, data.activeAmountCentsPrev),
      clickable: false,
      active: false,
    },
    {
      key: 'expected',
      label: '本月预计成交',
      value: formatMoney(data.monthExpectedCents),
      sub: `上月 ${formatMoney(data.monthExpectedCentsPrev)}`,
      delta: deltaBps(data.monthExpectedCents, data.monthExpectedCentsPrev),
      clickable: false,
      active: false,
    },
  ];
});

const BUCKET_DOT: Record<string, string> = {
  tracking: 'dot-tracking',
  other: 'dot-other',
  won: 'dot-won',
  lost: 'dot-lost',
};

function bucketActive(label: string, kind: string): boolean {
  if (kind === 'won') return statusFilter.value === 'won';
  if (kind === 'lost') return statusFilter.value === 'lost';
  if (kind === 'tracking') return trackingFilter.value === label;
  return false;
}

function onBucketClick(label: string, kind: string) {
  if (kind === 'won') {
    setQuery({ status: statusFilter.value === 'won' ? '' : 'won', tracking: '', page: 1 });
    return;
  }
  if (kind === 'lost') {
    setQuery({ status: statusFilter.value === 'lost' ? '' : 'lost', tracking: '', page: 1 });
    return;
  }
  if (kind === 'tracking') {
    setQuery({ tracking: trackingFilter.value === label ? '' : label, status: '', page: 1 });
  }
}

function yuan(cents: number): string {
  return formatYuan(cents, { precision: 0 });
}

function money(cents: number): string {
  return cents === 0 ? '暂无' : yuan(cents);
}

function businessDay(value: string | null): string {
  return value ?? '暂无';
}

function activityDay(value: string | null): string {
  if (!value) return '暂无';
  return new Date(value).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function isOverdue(row: OpportunityListItem): boolean {
  return row.status === 'open' && !!row.expectedCloseDate && row.expectedCloseDate < beijingToday();
}

type TagTone = 'primary' | 'success' | 'warning' | 'info' | 'danger';

function trackingTag(row: OpportunityListItem): { label: string; tone: TagTone; plain: boolean } {
  if (row.status === 'won') return { label: '已成交', tone: 'success', plain: false };
  if (row.status === 'lost') return { label: '丢单', tone: 'danger', plain: false };
  if (row.status === 'on_hold') return { label: '已暂停', tone: 'warning', plain: true };
  const blocker = row.currentBlocker?.trim();
  if (!blocker) return { label: '暂无', tone: 'info', plain: true };
  if (blocker === '跟进中') return { label: blocker, tone: 'primary', plain: false };
  if (blocker === '已报价') return { label: blocker, tone: 'warning', plain: false };
  if (blocker === '等结果') return { label: blocker, tone: 'info', plain: false };
  if (blocker === '已成交') return { label: blocker, tone: 'success', plain: false };
  if (blocker === '丢单') return { label: blocker, tone: 'danger', plain: false };
  return { label: blocker, tone: 'info', plain: true };
}

const dateRange = computed(() =>
  fromFilter.value || toFilter.value ? [fromFilter.value, toFilter.value] : null,
);

function onRangeChange(value: [string, string] | null) {
  setQuery({ from: value?.[0] ?? '', to: value?.[1] ?? '', page: 1 });
}

function onSizeChange(size: number) {
  setQuery({ pageSize: size, page: 1 });
}

const quickOrgOpen = ref(false);

function onOrgCreated(org: OrganizationUnitPublic) {
  form.value.organizationUnitId = org.id;
  form.value.organizationLabel = org.name;
}

function onPickOrganization(item: { id: number; value: string }) {
  if (form.value.organizationUnitId !== item.id) {
    form.value.primaryContactId = '';
    form.value.primaryContactLabel = '';
  }
  form.value.organizationUnitId = item.id;
  form.value.organizationLabel = item.value;
}

function onOrganizationInput() {
  if (form.value.organizationUnitId) {
    form.value.organizationUnitId = 0;
    form.value.primaryContactId = '';
    form.value.primaryContactLabel = '';
  }
}

function onOrganizationClear() {
  form.value.organizationUnitId = 0;
  form.value.primaryContactId = '';
  form.value.primaryContactLabel = '';
}

function yuanToCents(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

async function onCreate() {
  try {
    if (form.value.sourceChoice === 'other' && !form.value.customSourceLabel.trim()) {
      ElMessage.warning('请填写其他来源');
      return;
    }
    let organizationUnitId = form.value.organizationUnitId || undefined;
    if (!organizationUnitId && form.value.organizationLabel.trim()) {
      const hits = await searchOrgs({ q: form.value.organizationLabel.trim(), limit: '5' });
      organizationUnitId = hits.items[0]?.id;
    }
    const created = await createOpp({
      title: form.value.title || undefined,
      organizationUnitId,
      primaryContactId: form.value.primaryContactId ? Number(form.value.primaryContactId) : null,
      ...sourcePayload(form.value.sourceChoice, form.value.customSourceLabel),
      amountCents: yuanToCents(form.value.amountYuan),
      expectedCloseDate: form.value.expectedCloseDate || null,
      nextActionSummary: form.value.nextActionSummary.trim() || null,
      nextActionDueDate: form.value.nextActionDueDate || null,
    });
    editorOpen.value = false;
    await invalidateOpportunities();
    void router.push(`/opportunities/${created.id}`);
  } catch (error) {
    ElMessage.error(formatApiError(error, '创建失败，请重试'));
  }
}

const tableViewActive = ref(false);
async function loadTablePage(page: number, signal: AbortSignal) {
  const result = await listOpps({ ...listFilters.value, page, pageSize: TABLE_FETCH_SIZE }, signal);
  return tablePage(result);
}
</script>

<template>
  <div class="opp-page">
    <header class="page-head">
      <div>
        <h1>销售机会</h1>
        <p class="hint">集中管理科研商机、跟进节奏与成交预测</p>
      </div>
      <el-button v-if="canEdit" type="primary" @click="editorOpen = true">新建机会</el-button>
    </header>

    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-alert
      v-if="statsIsError"
      title="商机指标加载失败，列表不受影响"
      type="warning"
      :closable="false"
      show-icon
    />

    <el-skeleton v-if="!stats && !statsIsError" :rows="3" animated />

    <section v-if="stats" class="kpi-strip" aria-label="商机概览">
      <div
        v-for="card in kpiCards"
        :key="card.key"
        class="kpi-card"
        :class="{ 'has-toggle': card.clickable }"
      >
        <span class="kpi-label">{{ card.label }}</span>
        <strong class="kpi-value">{{ card.value }}</strong>
        <div class="kpi-foot">
          <span class="kpi-sub">{{ card.sub }}</span>
          <span v-if="card.delta !== null" class="kpi-delta" :class="deltaTone(card.delta)">
            环比 {{ formatDelta(card.delta) }}
          </span>
        </div>
      </div>
    </section>

    <section v-if="stats" class="tracking-strip" aria-label="跟进状态分布">
      <span class="strip-title">跟进分布（金额：元）</span>
      <div class="strip-buckets">
        <button
          v-for="bucket in stats.tracking"
          :key="bucket.label"
          type="button"
          class="bucket"
          :class="{
            active: bucketActive(bucket.label, bucket.kind),
            muted: bucket.kind === 'other',
          }"
          :disabled="bucket.kind === 'other'"
          @click="onBucketClick(bucket.label, bucket.kind)"
        >
          <span class="dot" :class="BUCKET_DOT[bucket.kind]" aria-hidden="true"></span>
          <span class="bucket-label">{{ bucket.label }}</span>
          <strong class="bucket-count">{{ bucket.count }}</strong>
          <span class="bucket-amount">¥{{ yuan(bucket.amountCents) }}</span>
        </button>
      </div>
    </section>

    <el-card class="list-card">
      <div class="filters">
        <el-input
          class="filter-search"
          :model-value="q"
          placeholder="搜索机会、课题、机构或老师"
          clearable
          @update:model-value="setQuery({ q: $event, page: 1 })"
        />
        <el-select
          class="filter-sm"
          :model-value="trackingFilter"
          placeholder="跟进状态"
          clearable
          @update:model-value="setQuery({ tracking: $event ?? '', page: 1 })"
        >
          <el-option
            v-for="item in TRACKING_STATUS_PRESETS"
            :key="item"
            :label="item"
            :value="item"
          />
        </el-select>
        <el-select
          class="filter-sm"
          :model-value="statusFilter"
          placeholder="结果"
          clearable
          @update:model-value="setQuery({ status: $event ?? '', page: 1 })"
        >
          <el-option label="进行中" value="open" />
          <el-option label="已暂停" value="on_hold" />
          <el-option label="已成交" value="won" />
          <el-option label="已丢单" value="lost" />
        </el-select>
        <el-select
          class="filter-sm"
          :model-value="sourceFilter"
          placeholder="来源"
          clearable
          @update:model-value="setQuery({ source: $event ?? '', page: 1 })"
        >
          <el-option
            v-for="item in SOURCE_FILTER_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-select
          class="filter-sm"
          :model-value="ownerFilter"
          placeholder="负责人"
          clearable
          filterable
          @update:model-value="setQuery({ owner: $event ?? '', page: 1 })"
        >
          <el-option
            v-for="item in owners"
            :key="item.id"
            :label="item.displayName"
            :value="String(item.id)"
          />
        </el-select>
        <el-date-picker
          class="filter-range"
          type="daterange"
          value-format="YYYY-MM-DD"
          range-separator="~"
          start-placeholder="预计成交起"
          end-placeholder="预计成交止"
          :model-value="dateRange"
          @update:model-value="onRangeChange($event as [string, string] | null)"
        />
        <ListColumnSettingPopover
          :all-columns="oppColsAll"
          :is-saving-system="isOppSavingSystem"
          @save-personal="saveOppPersonal"
          @reset-default="resetOppDefault"
          @save-system="saveOppSystem"
        />
        <el-select
          class="filter-sort"
          :model-value="sort"
          @update:model-value="setQuery({ sort: $event ?? '', page: 1 })"
        >
          <el-option
            v-for="item in SORT_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
      </div>

      <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}`">
        <el-skeleton v-if="loading" :rows="6" animated />
        <el-empty
          v-else-if="items.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的销售机会')"
        />
        <template v-else>
          <ListTable
            table-id="opportunities"
            @update:active="tableViewActive = $event"
            :page-size="pageSize"
            :load-page="loadTablePage"
            :save-width="saveDraggedWidth"
            ref="listTableRef"
            :data="items"
            @scroll="onTableScroll"
            @row-click="(row: OpportunityListItem) => router.push(`/opportunities/${row.id}`)"
          >
            <template v-for="col in oppColsDisplay" :key="col.key">
              <ListTableColumn
                v-if="col.key === 'title'"
                prop="title"
                :label="col.title"
                :width="col.draggedWidth"
                :min-width="col.width || 180"
                :resize-min-width="col.minWidth"
              />
              <ListTableColumn
                field="organization"
                :value="(row) => [row.organizationName, row.primaryContactName]"
                v-else-if="col.key === 'organization'"
                :label="col.title"
                :width="col.draggedWidth"
                :min-width="col.width || 170"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">
                  <div class="cell-org">
                    <span class="org-name">{{ row.organizationName || '未填写' }}</span>
                    <span v-if="row.primaryContactName" class="org-contact">{{
                      row.primaryContactName
                    }}</span>
                  </div>
                </template>
              </ListTableColumn>
              <ListTableColumn
                field="stage"
                :value="(row) => trackingTag(row).label"
                v-else-if="col.key === 'stage'"
                :label="col.title"
                :width="col.width || 100"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">
                  <el-tag
                    :type="trackingTag(row).tone"
                    :effect="trackingTag(row).plain ? 'plain' : 'light'"
                    size="small"
                  >
                    {{ trackingTag(row).label }}
                  </el-tag>
                </template>
              </ListTableColumn>
              <ListTableColumn
                field="source"
                :value="(row) => sourceText(row)"
                v-else-if="col.key === 'source'"
                :label="col.title"
                :width="col.width || 90"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">{{ sourceText(row) }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="expectedAmount"
                :value="(row) => inYuan(row.amountCents)"
                v-else-if="col.key === 'expectedAmount'"
                :label="col.title"
                :width="col.width || 120"
                :resize-min-width="col.minWidth"
                align="right"
              >
                <template #default="{ row }">{{ money(row.amountCents) }}</template>
              </ListTableColumn>
              <ListTableColumn
                column-type="date"
                field="expectedCloseDate"
                :value="(row) => businessDay(row.expectedCloseDate)"
                :sort-value="(row) => row.expectedCloseDate"
                v-else-if="col.key === 'expectedCloseDate'"
                :label="col.title"
                :width="col.width || 110"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">
                  <span :class="{ overdue: isOverdue(row) }">{{
                    businessDay(row.expectedCloseDate)
                  }}</span>
                </template>
              </ListTableColumn>
              <ListTableColumn
                field="owner"
                :value="(row) => row.ownerName"
                v-else-if="col.key === 'owner'"
                :label="col.title"
                :width="col.width || 90"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">{{ row.ownerName || '未分配' }}</template>
              </ListTableColumn>
              <ListTableColumn
                column-type="date"
                field="lastFollowUp"
                :value="(row) => activityDay(row.lastMeaningfulActivityAt)"
                :sort-value="(row) => row.lastMeaningfulActivityAt"
                v-else-if="col.key === 'lastFollowUp'"
                :label="col.title"
                :width="col.width || 100"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">{{
                  activityDay(row.lastMeaningfulActivityAt)
                }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="nextStep"
                :value="(row) => row.nextActionSummary"
                v-else-if="col.key === 'nextStep'"
                :label="col.title"
                :width="col.draggedWidth"
                :min-width="col.width || 150"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">
                  <span v-if="row.nextActionSummary">{{ row.nextActionSummary }}</span>
                  <span v-else class="cell-muted">未设置</span>
                </template>
              </ListTableColumn>
            </template>
            <RelatedQueryColumn entity-type="opportunity" />
          </ListTable>
          <div class="pager">
            <el-pagination
              v-if="!tableViewActive"
              layout="total, sizes, prev, pager, next"
              :total="total"
              :page-sizes="[20, 50, 100]"
              :page-size="pageSize"
              :current-page="page"
              @current-change="setQuery({ page: $event })"
              @size-change="onSizeChange"
            />
          </div>
        </template>
      </MotionReveal>
    </el-card>

    <el-dialog v-model="editorOpen" title="新建销售机会" width="480px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="主题"
          ><el-input v-model="form.title" placeholder="例如：中国林科院 · 三四干"
        /></el-form-item>
        <el-form-item label="所属机构">
          <div style="display: flex; gap: 8px; width: 100%">
            <el-autocomplete
              v-model="form.organizationLabel"
              :fetch-suggestions="fetchOrganizationSuggestions"
              placeholder="搜索机构名称"
              clearable
              style="flex: 1"
              data-testid="opportunity-organization"
              @input="onOrganizationInput"
              @select="onPickOrganization"
              @clear="onOrganizationClear"
            />
            <el-button link type="primary" @click="quickOrgOpen = true">新建机构</el-button>
          </div>
        </el-form-item>
        <el-form-item label="相关联系人">
          <ContactPicker
            :model-value="form.primaryContactId ? Number(form.primaryContactId) : null"
            :label="form.primaryContactLabel"
            :organization-unit-id="form.organizationUnitId || null"
            data-testid="opportunity-contact"
            @update:model-value="form.primaryContactId = $event ? String($event) : ''"
            @update:label="form.primaryContactLabel = $event"
          />
        </el-form-item>
        <el-form-item label="来源渠道">
          <div class="source-create-editor">
            <el-select v-model="form.sourceChoice" placeholder="可空" clearable>
              <el-option
                v-for="item in SOURCE_FILTER_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
            <el-input
              v-if="form.sourceChoice === 'other'"
              v-model="form.customSourceLabel"
              maxlength="200"
              placeholder="请填写其他来源"
              clearable
            />
          </div>
        </el-form-item>
        <el-form-item label="预计金额（元）"
          ><el-input v-model="form.amountYuan" placeholder="可空"
        /></el-form-item>
        <el-form-item label="预计成交日期">
          <el-date-picker
            v-model="form.expectedCloseDate"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            placeholder="选择日期（可空）"
            popper-class="rd-date-popper"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="下一步行动">
          <el-input v-model="form.nextActionSummary" maxlength="500" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item label="下一步日期">
          <el-date-picker
            v-model="form.nextActionDueDate"
            type="date"
            value-format="YYYY-MM-DD"
            clearable
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>

    <OrgQuickCreateDialog
      v-model="quickOrgOpen"
      context="销售机会"
      :initial-name="form.organizationLabel"
      @created="onOrgCreated"
    />
  </div>
</template>

<style scoped>
.opp-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.page-head h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.03em;
}

.hint {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 12px;
}

.source-create-editor {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 8px;
}

.kpi-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.kpi-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-height: 92px;
  padding: 14px 18px 12px;
  border: 0;
  border-right: 1px solid var(--rd-line);
  border-radius: 0;
  background: transparent;
}

.kpi-card.has-toggle {
  padding-right: 88px;
}

.kpi-label {
  color: var(--rd-muted);
  font-size: 12px;
}

.kpi-value {
  margin-top: 8px;
  font-size: 24px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum' 1;
  letter-spacing: -0.025em;
  line-height: 1.1;
  color: var(--rd-ink);
}

.kpi-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
  padding-top: 10px;
  font-size: 12px;
}

.kpi-sub {
  color: var(--rd-muted);
}

.kpi-delta.up {
  color: var(--rd-alert);
}

.kpi-delta.down {
  color: var(--rd-success-ink);
}

.kpi-delta.flat {
  color: var(--rd-muted);
}

.kpi-toggle {
  position: absolute;
  right: 12px;
  bottom: 12px;
  padding: 3px 10px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: var(--rd-paper-raised);
  color: var(--rd-ink-soft);
  font-size: 12px;
  cursor: pointer;
}

.kpi-toggle:hover {
  border-color: color-mix(in srgb, var(--rd-accent) 40%, var(--rd-line));
  color: var(--rd-accent);
}

.kpi-toggle.active {
  border-color: var(--rd-accent);
  color: var(--rd-accent);
  background: color-mix(in srgb, var(--rd-accent) 8%, var(--rd-paper-raised));
}

.tracking-strip {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding: 10px 16px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-surface-subtle);
  box-shadow: var(--rd-shadow-sm);
}

.strip-title {
  color: var(--rd-muted);
  font-size: 12px;
  white-space: nowrap;
}

.strip-buckets {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.bucket {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--rd-line);
  border-radius: 999px;
  background: var(--rd-paper-raised);
  font-size: 12px;
  color: var(--rd-ink-soft);
  cursor: pointer;
}

.bucket:disabled {
  cursor: default;
  color: var(--rd-muted);
}

.bucket:not(:disabled):hover {
  border-color: color-mix(in srgb, var(--rd-accent) 40%, var(--rd-line));
}

.bucket.active {
  border-color: var(--rd-accent);
  background: color-mix(in srgb, var(--rd-accent) 8%, var(--rd-paper-raised));
  color: var(--rd-accent);
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dot-tracking {
  background: var(--rd-accent);
}

.dot-other {
  background: var(--rd-muted);
}

.dot-won {
  background: #00b42a;
}

.dot-lost {
  background: var(--rd-alert);
}

.bucket-count {
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
  color: var(--rd-ink);
}

.bucket-amount {
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
  color: var(--rd-muted);
}

.list-card {
  --el-card-border-color: var(--rd-line);
  --el-card-border-radius: var(--rd-radius-lg);
  --el-card-padding: 16px 20px;
}

.filters {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.filter-search {
  width: 240px;
}

.filter-sm {
  width: 128px;
}

.filter-range {
  width: 260px;
}

.filter-sort {
  width: 170px;
  margin-left: auto;
}

.cell-org {
  display: flex;
  flex-direction: column;
  line-height: 1.4;
}

.org-name {
  color: var(--rd-ink);
}

.org-contact {
  color: var(--rd-muted);
  font-size: 12px;
}

.cell-muted {
  color: var(--rd-muted);
}

.overdue {
  color: var(--rd-alert);
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}

@media (max-width: 1100px) {
  .kpi-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .kpi-card:nth-child(2) {
    border-right: 0;
  }

  .kpi-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }

  .filter-sort {
    margin-left: 0;
  }
}

@media (max-width: 640px) {
  .page-head h1 {
    font-size: 18px;
  }

  .kpi-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .kpi-card:nth-child(odd) {
    border-right: 1px solid var(--rd-line);
  }

  .kpi-card:nth-child(even) {
    border-right: 0;
  }

  .kpi-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }

  .kpi-card:nth-child(n + 3) {
    border-bottom: 0;
  }

  .kpi-card.has-toggle {
    padding-right: 16px;
  }

  .kpi-toggle {
    position: static;
    margin-top: 8px;
  }

  .filter-search,
  .filter-sm,
  .filter-range,
  .filter-sort {
    width: 100%;
  }
}
</style>
