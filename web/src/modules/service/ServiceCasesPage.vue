<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Calendar, Clock, Document, List, Refresh, Search } from '@element-plus/icons-vue';
import type { ServiceCasePublic } from '@ruiding/shared';
import {
  SERVICE_CASE_TYPE_LABELS,
  SERVICE_STATUS_LABELS,
  formatServiceCaseRegion,
  isServiceCaseDone,
  labelOf,
} from '@ruiding/shared';
import { getAsset, listAssets } from '../../api/asset';
import { createServiceCase, listServiceCases } from '../../api/service-case';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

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
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('service'));

const items = ref<ServiceCasePublic[]>([]);
const total = ref(0);
const loading = ref(false);
const statsLoading = ref(false);
const errorMessage = ref('');
const editorOpen = ref(false);
const stats = ref({
  all: 0,
  open: 0,
  today: 0,
  week: 0,
  weekLabel: '',
});

const form = ref({
  assetId: 0,
  assetLabel: '',
  type: 'repair',
  subject: '',
  problemDescription: '',
  scheduledAt: '',
  province: '',
  city: '',
  address: '',
  isOnline: false,
});

const q = computed(() => String(route.query.q ?? ''));
const doneFilter = computed(() => String(route.query.done ?? ''));
const typeFilter = computed(() => String(route.query.type ?? ''));
const assetId = computed(() => String(route.query.assetId ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);
const pageSize = computed(() => Number(route.query.pageSize ?? '10') || 10);
const scheduledFrom = computed(() => String(route.query.scheduledFrom ?? ''));
const scheduledTo = computed(() => String(route.query.scheduledTo ?? ''));
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));

const dateRange = computed(() =>
  scheduledFrom.value || scheduledTo.value ? [scheduledFrom.value, scheduledTo.value] : null,
);

function setQuery(next: Record<string, string | number | undefined>) {
  const merged = { ...route.query, ...next };
  for (const [key, value] of Object.entries(merged)) {
    if (value === '' || value === undefined) delete merged[key];
  }
  void router.replace({ query: merged });
}

function resetFilters() {
  void router.replace({ query: {} });
}

function formatScheduled(value: string | null): string {
  if (!value) return '—';
  return value.replace('T', ' ').slice(0, 16);
}

function beijingDayBounds(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const day = fmt.format(date);
  const start = new Date(`${day}T00:00:00+08:00`);
  const end = new Date(`${day}T23:59:59.999+08:00`);
  return { day, start: start.toISOString(), end: end.toISOString() };
}

function beijingWeekBounds(date = new Date()) {
  const shanghai = new Date(date.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));
  const day = shanghai.getDay() || 7;
  const monday = new Date(shanghai);
  monday.setDate(shanghai.getDate() - day + 1);
  monday.setHours(0, 0, 0, 0);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  sunday.setHours(23, 59, 59, 999);
  const pad = (n: number) => String(n).padStart(2, '0');
  const label = `${pad(monday.getMonth() + 1)}/${pad(monday.getDate())} - ${pad(sunday.getMonth() + 1)}/${pad(sunday.getDate())}`;
  const toIso = (d: Date) => {
    const y = d.getFullYear();
    const m = pad(d.getMonth() + 1);
    const dd = pad(d.getDate());
    const h = pad(d.getHours());
    const mi = pad(d.getMinutes());
    const s = pad(d.getSeconds());
    const ms = String(d.getMilliseconds()).padStart(3, '0');
    return `${y}-${m}-${dd}T${h}:${mi}:${s}.${ms}+08:00`;
  };
  return { label, start: toIso(monday), end: toIso(sunday) };
}

function statusTag(row: ServiceCasePublic): { label: string; type: '' | 'success' | 'warning' | 'info' | 'danger' } {
  if (row.status === 'cancelled') return { label: '已取消', type: 'info' };
  if (isServiceCaseDone(row.status)) return { label: '已完成', type: 'success' };
  if (row.status === 'in_progress') return { label: '进行中', type: '' };
  if (row.status === 'new' || row.status === 'scheduled') return { label: '待处理', type: 'warning' };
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

async function searchAsset(query: string, cb: (items: Array<{ value: string; id: number }>) => void) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await listAssets({ q: query, pageSize: 10 });
    cb(
      data.items.map((asset) => ({
        value: `${asset.brand} ${asset.model}${asset.serialNo ? ` / ${asset.serialNo}` : ''}`,
        id: asset.id,
      })),
    );
  } catch {
    cb([]);
  }
}

function pickAsset(item: { id: number; value: string }) {
  form.value.assetId = item.id;
  form.value.assetLabel = item.value;
}

async function loadStats() {
  statsLoading.value = true;
  try {
    const today = beijingDayBounds();
    const week = beijingWeekBounds();
    const [all, open, todayRows, weekRows] = await Promise.all([
      listServiceCases({ page: 1, pageSize: 1 }),
      listServiceCases({ page: 1, pageSize: 1, done: false }),
      listServiceCases({
        page: 1,
        pageSize: 1,
        done: false,
        scheduledFrom: today.start,
        scheduledTo: today.end,
      }),
      listServiceCases({
        page: 1,
        pageSize: 1,
        scheduledFrom: week.start,
        scheduledTo: week.end,
      }),
    ]);
    stats.value = {
      all: all.total,
      open: open.total,
      today: todayRows.total,
      week: weekRows.total,
      weekLabel: week.label,
    };
  } catch {
    stats.value = { all: 0, open: 0, today: 0, week: 0, weekLabel: '' };
  } finally {
    statsLoading.value = false;
  }
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await listServiceCases({
      q: q.value || undefined,
      done: doneFilter.value === 'true' ? true : doneFilter.value === 'false' ? false : undefined,
      type: typeFilter.value || undefined,
      assetId: assetId.value || undefined,
      installedOrganizationUnitId: organizationUnitId.value || undefined,
      scheduledFrom: scheduledFrom.value || undefined,
      scheduledTo: scheduledTo.value ? `${scheduledTo.value}T23:59:59.999Z` : undefined,
      page: page.value,
      pageSize: pageSize.value,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载售后记录';
  } finally {
    loading.value = false;
  }
}

function reload() {
  void load();
  void loadStats();
}

function openCreate() {
  form.value = {
    assetId: 0,
    assetLabel: '',
    type: 'repair',
    subject: '',
    problemDescription: '',
    scheduledAt: '',
    province: '',
    city: '',
    address: '',
    isOnline: false,
  };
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
  if (route.query.createForAsset) {
    const id = Number(route.query.createForAsset);
    try {
      const asset = await getAsset(id);
      form.value.assetId = asset.id;
      form.value.assetLabel = `${asset.brand} ${asset.model}${asset.serialNo ? ` / ${asset.serialNo}` : ''}`;
    } catch {
      form.value.assetId = id;
    }
    editorOpen.value = true;
    const { createForAsset: _, ...rest } = route.query;
    void router.replace({ query: rest });
  }
  reload();
});
watch([q, doneFilter, typeFilter, assetId, scheduledFrom, scheduledTo, organizationUnitId, page, pageSize], load);

async function onCreate() {
  try {
    const created = await createServiceCase({
      assetId: form.value.assetId || undefined,
      type: form.value.type,
      subject: form.value.subject.trim() || '未填主题',
      problemDescription: form.value.problemDescription.trim() || '—',
      scheduledAt: form.value.scheduledAt ? new Date(form.value.scheduledAt).toISOString() : null,
      province: form.value.isOnline ? null : form.value.province.trim() || null,
      city: form.value.isOnline ? null : form.value.city.trim() || null,
      address: form.value.isOnline ? null : form.value.address.trim() || null,
      isOnline: form.value.isOnline || null,
    }) as ServiceCasePublic & { schedulingWarnings?: string[] };
    if (created.schedulingWarnings?.length) {
      ElMessage.warning(created.schedulingWarnings.join('；'));
    }
    editorOpen.value = false;
    void router.push(`/service-cases/${created.id}`);
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '创建失败';
  }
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

    <el-skeleton v-if="statsLoading && !stats.all" :rows="2" animated />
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
        <el-button :icon="Refresh" @click="resetFilters">重置</el-button>
      </div>

      <el-skeleton v-if="loading" :rows="8" animated />
      <el-empty v-else-if="items.length === 0" description="没有匹配的售后记录" />
      <el-table
        v-else
        :data="items"
        class="svc-table"
        @row-click="(row: ServiceCasePublic) => router.push(`/service-cases/${row.id}`)"
      >
        <el-table-column label="主题" min-width="160">
          <template #default="{ row }">
            <button type="button" class="subject-link" @click.stop="router.push(`/service-cases/${row.id}`)">
              {{ row.subject }}
            </button>
          </template>
        </el-table-column>
        <el-table-column label="设备名称" min-width="140">
          <template #default="{ row }">{{ row.assetName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="产品序列号" width="140">
          <template #default="{ row }">{{ row.serialNo ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="售后类型" width="96">
          <template #default="{ row }">
            <el-tag size="small" :type="(TYPE_TAG[row.type] || 'info') as ''" effect="light">
              {{ labelOf(SERVICE_CASE_TYPE_LABELS, row.type) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="问题描述" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.problemDescription }}</template>
        </el-table-column>
        <el-table-column label="状态" width="96">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTag(row).type" effect="plain">
              {{ statusTag(row).label }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="预约时间" width="150">
          <template #default="{ row }">{{ formatScheduled(row.scheduledAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="180" fixed="right" @click.stop>
          <template #default="{ row }">
            <div class="row-actions">
              <el-button link type="primary" @click.stop="router.push(`/service-cases/${row.id}`)">
                查看详情
              </el-button>
              <span class="region-text">{{ formatServiceCaseRegion(row) }}</span>
            </div>
          </template>
        </el-table-column>
      </el-table>

      <div v-if="total > 0" class="table-foot">
        <span class="table-foot__total">共 {{ total }} 条</span>
        <el-pagination
          layout="prev, pager, next, sizes, jumper"
          :total="total"
          :page-size="pageSize"
          :current-page="page"
          :page-sizes="[10, 20, 50]"
          @current-change="setQuery({ page: $event })"
          @size-change="setQuery({ pageSize: $event, page: 1 })"
        />
      </div>
    </el-card>

    <el-dialog v-model="editorOpen" title="新建售后" width="600px" destroy-on-close>
      <el-form label-position="top" class="create-form">
        <el-form-item label="设备">
          <el-autocomplete
            v-model="form.assetLabel"
            :fetch-suggestions="searchAsset"
            placeholder="搜索品牌 / 型号 / 序列号"
            style="width: 100%"
            @select="pickAsset"
          />
        </el-form-item>
        <div class="form-row">
          <el-form-item label="主题" class="grow">
            <el-input v-model="form.subject" placeholder="可空" />
          </el-form-item>
          <el-form-item label="售后类型">
            <el-select v-model="form.type" style="width: 140px">
              <el-option
                v-for="(label, key) in SERVICE_CASE_TYPE_LABELS"
                :key="key"
                :label="label"
                :value="key"
              />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item label="预约时间">
          <el-input v-model="form.scheduledAt" placeholder="年-月-日 时:分，可空" />
        </el-form-item>
        <el-form-item label="服务方式">
          <el-switch v-model="form.isOnline" active-text="线上（无需到场）" />
        </el-form-item>
        <template v-if="!form.isOnline">
          <div class="form-row">
            <el-form-item label="省份" class="grow">
              <el-input v-model="form.province" placeholder="可空" />
            </el-form-item>
            <el-form-item label="城市" class="grow">
              <el-input v-model="form.city" placeholder="可空" />
            </el-form-item>
          </div>
          <el-form-item label="详细地址">
            <el-input v-model="form.address" placeholder="可空" />
          </el-form-item>
        </template>
        <el-form-item label="问题描述">
          <el-input v-model="form.problemDescription" type="textarea" :rows="4" placeholder="可空" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreate">创建</el-button>
      </template>
    </el-dialog>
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
  gap: 12px;
}

.page-head h1 {
  margin: 0;
  font-size: 22px;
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
  border-radius: 8px;
  background: var(--rd-accent-soft) !important;
  color: var(--rd-accent) !important;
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
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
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

.row-actions {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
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
