<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: serviceColsAll,
  displayColumns: serviceColsDisplay,
  savePersonalConfig: saveServicePersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetServiceDefault,
  saveAsSystemDefault: saveServiceSystem,
  isSavingSystem: isServiceSavingSystem,
} = useListColumns('service-list', getListDefaultColumns('service-list'));
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { Calendar, Clock, Document, List, Refresh, Search } from '@element-plus/icons-vue';
import type { ServiceCasePublic } from '@ruiding/shared';
import {
  SERVICE_CASE_TYPE_LABELS,
  SERVICE_STATUS_LABELS,
  formatServiceCaseRegion,
  isServiceCaseDone,
  labelOf,
  serviceCaseMethodLabel,
} from '@ruiding/shared';
import { getServiceCaseStats, listServiceCases } from '../../api/service-case';
import { contentEmptyDescription, parseContentLoadFailure } from '../../lib/api-error';
import { beijingBusinessDateRangeToUtcBounds } from '../../lib/beijing-time';
import { serviceScheduleDisplay as formatScheduled } from '../../lib/service-schedule';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';
import ServiceCaseCreateDialog from '../../components/ServiceCaseCreateDialog.vue';
import { useListRouteQuery, useStablePageMeta } from '../../composables/useListRouteQuery';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';

type StatCard = {
  key: string;
  label: string;
  value: number;
  sub: string;
  icon: typeof List;
  color: string;
  bg: string;
};

const TYPE_TAG: Record<string, string> = {
  repair: '',
  maintenance: 'success',
  calibration: 'info',
  installation: 'success',
  training: 'warning',
  inspection: 'info',
  consumable: 'warning',
  other: 'info',
};

const route = useRoute();
const router = useRouter();
const { setQuery, resetQuery } = useListRouteQuery();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('service'));

const editorOpen = ref(false);
const createInitialAssetId = ref<number | undefined>();
const defaultStats = { all: 0, open: 0, today: 0, week: 0, weekLabel: '' };

const q = computed(() => String(route.query.q ?? ''));
const doneFilter = computed(() => String(route.query.done ?? ''));
const typeFilter = computed(() => String(route.query.type ?? ''));
const assetId = computed(() => String(route.query.assetId ?? ''));
const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, Number(route.query.pageSize) || 10)));
const scheduledFrom = computed(() => String(route.query.scheduledFrom ?? ''));
const scheduledTo = computed(() => String(route.query.scheduledTo ?? ''));
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));
const contractIdFilter = computed(() => String(route.query.contractId ?? ''));
const includeArchived = computed(() => route.query.archived === 'true');

const listFilters = computed(() => ({
  q: q.value || undefined,
  done: doneFilter.value === 'true' ? true : doneFilter.value === 'false' ? false : undefined,
  type: typeFilter.value || undefined,
  assetId: assetId.value || undefined,
  installedOrganizationUnitId: organizationUnitId.value || undefined,
  contractId: contractIdFilter.value || undefined,
  archived: includeArchived.value || undefined,
  scheduledFrom: scheduledFrom.value || undefined,
  scheduledTo: scheduledTo.value || undefined,
  page: page.value,
  pageSize: pageSize.value,
}));

const {
  data: listResult,
  isPending: listPending,
  isError: listIsError,
  error: listError,
} = useQuery({
  queryKey: computed(() => ['service-cases', listFilters.value]),
  queryFn: ({ signal }) => requestTableRows(listFilters.value, signal),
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
  return parseContentLoadFailure(listError.value, '无法加载售后记录');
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

const { data: statsData, isPending: statsPending } = useQuery({
  queryKey: ['service-cases', 'stats'],
  queryFn: ({ signal }) => getServiceCaseStats(signal),
});

const stats = computed(() => statsData.value ?? defaultStats);
const statsLoading = computed(() => statsPending.value);

const dateRange = computed(() =>
  scheduledFrom.value || scheduledTo.value ? [scheduledFrom.value, scheduledTo.value] : null,
);

function resetFilters() {
  resetQuery();
}

function contractSummary(row: ServiceCasePublic): string {
  if (!row.contracts.length) return '无合同设备';
  const first = row.contracts[0]!;
  return row.contracts.length > 1
    ? `${first.contractNo} 等 ${row.contracts.length} 份合同`
    : first.contractNo;
}

function partySummary(row: ServiceCasePublic): string {
  const names = [
    ...row.contracts.flatMap((item) => [item.buyerName, item.endUserName]),
    ...row.assets.filter((item) => item.contractId === null).map((item) => item.customerName),
  ].filter(Boolean);
  return [...new Set(names)].join(' / ') || '未填写';
}

function assetSummary(row: ServiceCasePublic): string {
  if (!row.assets.length) return '未关联';
  const first = row.assets[0]!;
  const serial = first.serialNo || '序列号未填写';
  return row.assets.length > 1
    ? `${first.brand} ${first.model} · ${serial} 等 ${row.assets.length} 台`
    : `${first.brand} ${first.model} · ${serial}`;
}

function statusTag(row: ServiceCasePublic): {
  label: string;
  type: '' | 'success' | 'warning' | 'info' | 'danger';
} {
  if (row.status === 'cancelled') return { label: '已取消', type: 'info' };
  if (isServiceCaseDone(row.status)) return { label: '已完成', type: 'success' };
  if (row.status === 'in_progress') return { label: '进行中', type: '' };
  if (row.status === 'new' || row.status === 'scheduled')
    return { label: '待处理', type: 'warning' };
  return { label: labelOf(SERVICE_STATUS_LABELS, row.status), type: 'warning' };
}

const statCards = computed<StatCard[]>(() => [
  {
    key: 'all',
    label: '全部工单',
    value: stats.value.all,
    sub: '当前未归档',
    icon: List,
    color: '#165dff',
    bg: '#e8f0ff',
  },
  {
    key: 'open',
    label: '未完成',
    value: stats.value.open,
    sub: '待跟进处理',
    icon: Document,
    color: '#ff7d00',
    bg: '#fff3e8',
  },
  {
    key: 'today',
    label: '今日待处理',
    value: stats.value.today,
    sub: '预约在今天',
    icon: Clock,
    color: '#722ed1',
    bg: '#f5e8ff',
  },
  {
    key: 'week',
    label: '本周预约',
    value: stats.value.week,
    sub: stats.value.weekLabel,
    icon: Calendar,
    color: '#00b42a',
    bg: '#e8ffea',
  },
]);

function openCreate() {
  createInitialAssetId.value = undefined;
  editorOpen.value = true;
}

function onRangeChange(value: [string, string] | null) {
  setQuery({
    scheduledFrom: value?.[0] ?? '',
    scheduledTo: value?.[1] ?? '',
    page: 1,
  });
}

onMounted(async () => {
  if (route.query.create === '1' && canEdit.value) {
    openCreate();
    setQuery({ create: undefined });
  }
  if (route.query.createForAsset) {
    const id = Number(route.query.createForAsset);
    createInitialAssetId.value = id || undefined;
    editorOpen.value = true;
    setQuery({ createForAsset: undefined });
  }
});

function onCreated(created: ServiceCasePublic) {
  void router.push(`/service-cases/${created.id}`);
}

const tableViewActive = ref(false);
function requestTableRows(filters: typeof listFilters.value, signal: AbortSignal) {
  const scheduledBounds = filters.scheduledFrom
    ? beijingBusinessDateRangeToUtcBounds(
        filters.scheduledFrom,
        filters.scheduledTo || filters.scheduledFrom,
      )
    : null;
  return listServiceCases(
    {
      q: filters.q,
      done: filters.done,
      type: filters.type,
      assetId: filters.assetId,
      installedOrganizationUnitId: filters.installedOrganizationUnitId,
      contractId: filters.contractId,
      archived: filters.archived,
      scheduledFrom: scheduledBounds?.fromUtc,
      scheduledTo: scheduledBounds?.toUtcExclusive,
      page: filters.page,
      pageSize: filters.pageSize,
    },
    signal,
  );
}
async function loadTablePage(page: number, signal: AbortSignal) {
  return tablePage(await requestTableRows({ ...listFilters.value, page, pageSize: TABLE_FETCH_SIZE }, signal));
}
</script>

<template>
  <div class="svc-page">
    <header class="page-head">
      <div>
        <h1>售后中心</h1>
        <p class="hint">管理设备维修、保养、安装与现场服务工单</p>
      </div>
      <el-button v-if="canEdit" type="primary" @click="openCreate">新建售后</el-button>
    </header>

    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />

    <el-skeleton v-if="statsLoading" :rows="2" animated />
    <section v-else class="stat-cards" aria-label="售后概览">
      <div v-for="card in statCards" :key="card.key" class="stat-card">
        <span class="stat-card__icon" :style="{ color: card.color, background: card.bg }">
          <el-icon :size="22"><component :is="card.icon" /></el-icon>
        </span>
        <div class="stat-card__body">
          <span class="stat-card__label">{{ card.label }}</span>
          <strong class="stat-card__value">{{ card.value }}</strong>
          <span class="stat-card__sub">{{ card.sub }}</span>
        </div>
      </div>
    </section>

    <el-card class="list-card">
      <div class="filters">
        <el-tag v-if="contractIdFilter" closable @close="setQuery({ contractId: '', page: 1 })">
          当前合同售后
        </el-tag>
        <el-input
          class="filter-search"
          :model-value="q"
          placeholder="搜索主题 / 设备名称 / 产品序列号 / 客户名称"
          clearable
          :prefix-icon="Search"
          @update:model-value="setQuery({ q: $event, page: 1 })"
        />
        <el-select
          class="filter-sm"
          :model-value="doneFilter"
          placeholder="状态"
          clearable
          @update:model-value="setQuery({ done: $event ?? '', page: 1 })"
        >
          <el-option label="全部状态" value="" />
          <el-option label="未完成" value="false" />
          <el-option label="已完成" value="true" />
        </el-select>
        <el-select
          class="filter-sm"
          :model-value="typeFilter"
          placeholder="售后类型"
          clearable
          @update:model-value="setQuery({ type: $event ?? '', page: 1 })"
        >
          <el-option label="全部类型" value="" />
          <el-option
            v-for="(label, key) in SERVICE_CASE_TYPE_LABELS"
            :key="key"
            :label="label"
            :value="key"
          />
        </el-select>
        <el-checkbox
          :model-value="includeArchived"
          @update:model-value="setQuery({ archived: $event ? 'true' : '', page: 1 })"
        >
          含已归档
        </el-checkbox>
        <el-date-picker
          class="filter-range"
          type="daterange"
          value-format="YYYY-MM-DD"
          range-separator="→"
          start-placeholder="开始日期"
          end-placeholder="结束日期"
          :model-value="dateRange"
          @update:model-value="onRangeChange($event as [string, string] | null)"
        />
        <ListColumnSettingPopover
          :all-columns="serviceColsAll"
          :is-saving-system="isServiceSavingSystem"
          @save-personal="saveServicePersonal"
          @reset-default="resetServiceDefault"
          @save-system="saveServiceSystem"
        />
        <el-button :icon="Refresh" @click="resetFilters">重置</el-button>
      </div>

      <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}`">
        <el-skeleton v-if="loading" :rows="8" animated />
        <el-empty
          v-else-if="items.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的售后记录')"
        />
        <ListTable
          table-id="service-cases"
          @update:active="tableViewActive = $event"
          :page-size="pageSize"
          :load-page="loadTablePage"
          :save-width="saveDraggedWidth"
          v-else
          ref="listTableRef"
          :data="items"
          class="svc-table"
          @scroll="onTableScroll"
          @row-click="(row: ServiceCasePublic) => router.push(`/service-cases/${row.id}`)"
        >
          <template v-for="col in serviceColsDisplay" :key="col.key">
            <ListTableColumn
              field="serviceNo"
              :value="(row) => [row.caseNo, row.subject]"
              v-if="col.key === 'serviceNo'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 180"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <button
                  type="button"
                  class="subject-link"
                  @click.stop="router.push(`/service-cases/${row.id}`)"
                >
                  {{ row.caseNo }} · {{ row.subject }}
                </button>
                <el-tag v-if="row.archivedAt" size="small" type="info" effect="plain"
                  >已归档</el-tag
                >
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="contract"
              :value="(row) => contractSummary(row)"
              v-else-if="col.key === 'contract'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 150"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">{{ contractSummary(row) }}</template>
            </ListTableColumn>
            <ListTableColumn
              field="client"
              :value="(row) => partySummary(row)"
              v-else-if="col.key === 'client'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 170"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">{{ partySummary(row) }}</template>
            </ListTableColumn>
            <ListTableColumn
              field="product"
              :value="(row) => assetSummary(row)"
              v-else-if="col.key === 'product'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 190"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">{{ assetSummary(row) }}</template>
            </ListTableColumn>
            <ListTableColumn
              field="serviceContent"
              :value="(row) => [labelOf(SERVICE_CASE_TYPE_LABELS, row.type), serviceCaseMethodLabel(row.isOnline)]"
              v-else-if="col.key === 'serviceContent'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 145"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag size="small" :type="(TYPE_TAG[row.type] || 'info') as ''" effect="light">
                  {{ labelOf(SERVICE_CASE_TYPE_LABELS, row.type) }}
                </el-tag>
                <span class="method-text">{{ serviceCaseMethodLabel(row.isOnline) }}</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="status"
              :value="(row) => statusTag(row).label"
              v-else-if="col.key === 'status'"
              :label="col.title"
              :width="col.width || 96"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag size="small" :type="statusTag(row).type" effect="plain">
                  {{ statusTag(row).label }}
                </el-tag>
              </template>
            </ListTableColumn>
            <ListTableColumn
              column-type="date"
              field="scheduledTime"
              :value="(row) => formatScheduled(row.scheduledAt)"
              :sort-value="(row) => row.scheduledAt"
              v-else-if="col.key === 'scheduledTime'"
              :label="col.title"
              :width="col.width || 150"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">{{ formatScheduled(row.scheduledAt) }}</template>
            </ListTableColumn>
            <ListTableColumn
              field="region"
              :value="(row) => formatServiceCaseRegion(row)"
              v-else-if="col.key === 'region'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 120"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <span class="region-text">{{ formatServiceCaseRegion(row) }}</span>
              </template>
            </ListTableColumn>
          </template>
          <RelatedQueryColumn entity-type="service_case" />
        </ListTable>

        <div v-if="total > 0" class="table-foot">
          <span class="table-foot__total">共 {{ total }} 条</span>
          <el-pagination
            v-if="!tableViewActive"
            layout="prev, pager, next, sizes, jumper"
            :total="total"
            :page-size="pageSize"
            :current-page="page"
            :page-sizes="[10, 20, 50]"
            @current-change="setQuery({ page: $event })"
            @size-change="setQuery({ pageSize: $event, page: 1 })"
          />
        </div>
      </MotionReveal>
    </el-card>

    <ServiceCaseCreateDialog
      v-model="editorOpen"
      :initial-asset-id="createInitialAssetId"
      @created="onCreated"
    />
  </div>
</template>

<style scoped>
.svc-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.page-head h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
}

.hint {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.stat-cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.stat-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border: 0;
  border-right: 1px solid var(--rd-line);
  border-radius: 0;
  background: transparent;
}

.stat-card:last-child {
  border-right: 0;
}

.stat-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: var(--rd-radius);
  background: var(--rd-surface-subtle);
  color: var(--rd-ink-soft);
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.stat-card__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.stat-card__label {
  color: var(--rd-muted);
  font-size: 12px;
}

.stat-card__value {
  font-size: 24px;
  font-weight: 650;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum' 1;
  letter-spacing: -0.025em;
  color: var(--rd-ink);
}

.stat-card__sub {
  color: var(--rd-muted);
  font-size: 12px;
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
  width: min(360px, 100%);
}

.filter-sm {
  width: 130px;
}

.filter-range {
  width: 260px;
}

.svc-table {
  --el-table-header-bg-color: var(--rd-paper);
  --el-table-row-hover-bg-color: color-mix(in srgb, var(--rd-accent) 4%, var(--rd-paper-raised));
}

.subject-link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--rd-accent);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.subject-link:hover {
  text-decoration: underline;
}

.method-text {
  display: block;
  margin-top: 4px;
  color: var(--rd-muted);
  font-size: 12px;
}

.region-text {
  color: var(--rd-muted);
  font-size: 12px;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.table-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
}

.table-foot__total {
  color: var(--rd-muted);
  font-size: 13px;
}

.create-form .form-row {
  display: flex;
  gap: 12px;
}

.create-form .grow {
  flex: 1;
  min-width: 0;
}

@media (max-width: 960px) {
  .stat-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .stat-card:nth-child(2) {
    border-right: 0;
  }

  .stat-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }
}

@media (max-width: 640px) {
  .stat-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .stat-card:nth-child(odd) {
    border-right: 1px solid var(--rd-line);
  }

  .stat-card:nth-child(even) {
    border-right: 0;
  }

  .stat-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }

  .stat-card:nth-child(n + 3) {
    border-bottom: 0;
  }

  .stat-card__icon {
    display: none;
  }

  .filter-sm,
  .filter-range {
    width: 100%;
  }
}
</style>
