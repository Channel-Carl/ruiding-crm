<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import { CircleCheck, Clock, Message, MoreFilled, Search } from '@element-plus/icons-vue';
import type { NotificationPublic } from '@ruiding/shared';
import {
  batchMarkNotificationsRead,
  batchMarkNotificationsUnread,
  getNotificationStats,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
  resolveNotification,
} from '../../api/notification';
import { getInstallment } from '../../api/contract';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import MotionReveal from '../../components/MotionReveal.vue';
import { useAuthStore } from '../../stores/auth';
import { useListRouteQuery, useStablePageMeta } from '../../composables/useListRouteQuery';

const route = useRoute();
const router = useRouter();
const { setQuery } = useListRouteQuery();
const auth = useAuthStore();
const queryClient = useQueryClient();

const selectedRows = ref<NotificationPublic[]>([]);
const searchInput = ref(String(route.query.q ?? ''));

const statusQuery = computed<'all' | 'unread' | 'read' | 'resolved'>(() => {
  const s = String(route.query.status ?? '');
  if (s === 'unread' || s === 'read' || s === 'resolved') return s;
  if (route.query.unreadOnly === 'true') return 'unread';
  if (route.query.resolvedOnly === 'true') return 'resolved';
  return 'all';
});

const typeFilter = computed(() => String(route.query.type ?? ''));
const categoryFilter = computed(() => String(route.query.category ?? ''));
const q = computed(() => String(route.query.q ?? ''));
const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, Number(route.query.pageSize) || 10)));

const TYPE_LABELS: Record<string, string> = {
  payment_overdue: '回款逾期',
  task_due: '待办到期',
  warranty_expiry: '保修到期',
  maintenance_due: '维护到期',
  service_schedule: '售后预约',
  opportunity_stale: '商机停滞',
  opportunity_no_next_action: '缺少下一步',
  system: '系统',
};

const CATEGORY_PILLS = [
  { key: 'all', label: '全部' },
  { key: 'payment_overdue', label: '回款逾期' },
  { key: 'task_due', label: '待办到期' },
  { key: 'contract', label: '合同相关' },
  { key: 'service', label: '售后服务' },
] as const;

const STATUS_TABS = [
  { key: 'all', label: '全部' },
  { key: 'unread', label: '未读' },
  { key: 'read', label: '已读' },
  { key: 'resolved', label: '已解决' },
] as const;

const activeCategory = computed(() => {
  if (categoryFilter.value) return categoryFilter.value;
  if (typeFilter.value === 'payment_overdue') return 'payment_overdue';
  if (typeFilter.value === 'task_due') return 'task_due';
  if (['warranty_expiry', 'service_schedule', 'maintenance_due'].includes(typeFilter.value)) return 'service';
  if (!typeFilter.value) return 'all';
  return '';
});

function selectStatus(statusKey: 'all' | 'unread' | 'read' | 'resolved') {
  setQuery({
    status: statusKey === 'all' ? undefined : statusKey,
    unreadOnly: undefined,
    resolvedOnly: undefined,
    page: 1,
  });
}

function selectCategory(catKey: string) {
  if (catKey === 'all') {
    setQuery({ category: undefined, type: undefined, page: 1 });
  } else if (catKey === 'payment_overdue') {
    setQuery({ category: 'payment_overdue', type: 'payment_overdue', page: 1 });
  } else if (catKey === 'task_due') {
    setQuery({ category: 'task_due', type: 'task_due', page: 1 });
  } else if (catKey === 'contract') {
    setQuery({ category: 'contract', type: undefined, page: 1 });
  } else if (catKey === 'service') {
    setQuery({ category: 'service', type: undefined, page: 1 });
  }
}

function onTypeChange(val: string) {
  if (val === 'payment_overdue') {
    setQuery({ type: val, category: 'payment_overdue', page: 1 });
  } else if (val === 'task_due') {
    setQuery({ type: val, category: 'task_due', page: 1 });
  } else {
    setQuery({ type: val || undefined, category: undefined, page: 1 });
  }
}

let searchTimer: ReturnType<typeof setTimeout> | null = null;
function onSearchInput(val: string) {
  searchInput.value = val;
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    setQuery({ q: val.trim() || undefined, page: 1 });
  }, 300);
}

function onSearchClear() {
  searchInput.value = '';
  if (searchTimer) clearTimeout(searchTimer);
  setQuery({ q: undefined, page: 1 });
}

watch(q, (newQ) => {
  if (newQ !== searchInput.value) {
    searchInput.value = newQ;
  }
});

const listFilters = computed(() => ({
  status: statusQuery.value !== 'all' ? statusQuery.value : undefined,
  type: typeFilter.value || undefined,
  category: categoryFilter.value || undefined,
  q: q.value || undefined,
  page: page.value,
  pageSize: pageSize.value,
}));

const {
  data: listResult,
  isPending: listPending,
  isFetching: listFetching,
  isPlaceholderData,
  isError: listIsError,
  error: listError,
} = useQuery({
  queryKey: computed(() => ['notifications', listFilters.value]),
  queryFn: ({ signal }) => listNotifications(listFilters.value, signal),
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
  return parseContentLoadFailure(listError.value, '无法加载通知');
});
const errorMessage = computed(() => listFailure.value.errorMessage);
const forbiddenEmpty = computed(() => listFailure.value.forbiddenEmpty);

watch([listResult, page], () => {
  if (isPlaceholderData.value) return;
  const data = listResult.value;
  if (data && data.items.length === 0 && page.value > 1 && data.total > 0) {
    setQuery({ page: undefined });
  }
});

const { data: statsData } = useQuery({
  queryKey: ['notifications', 'stats'],
  queryFn: ({ signal }) => getNotificationStats(signal),
});

const stats = computed(() => ({
  totalCount: statsData.value?.totalCount ?? 0,
  unreadCount: statsData.value?.unreadCount ?? 0,
  readCount: statsData.value?.readCount ?? 0,
  pendingTaskCount: statsData.value?.pendingTaskCount ?? 0,
  resolvedCount: statsData.value?.resolvedCount ?? 0,
}));

function invalidateAll() {
  void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  void queryClient.invalidateQueries({ queryKey: ['notifications', 'stats'] });
  void queryClient.invalidateQueries({ queryKey: ['unread-notifications-count'] });
}

function onPageChange(newPage: number) {
  if (newPage === page.value) return;
  setQuery({ page: newPage });
}

function onSizeChange(newSize: number) {
  if (newSize === pageSize.value) return;
  setQuery({ pageSize: newSize, page: 1 });
}

function onSelectionChange(selection: NotificationPublic[]) {
  selectedRows.value = selection;
}

function clearSelection() {
  selectedRows.value = [];
}

function onClickUnreadCard() {
  selectStatus(statusQuery.value === 'unread' ? 'all' : 'unread');
}

function onClickPendingCard() {
  selectCategory(activeCategory.value === 'task_due' ? 'all' : 'task_due');
}

function onClickResolvedCard() {
  selectStatus(statusQuery.value === 'resolved' ? 'all' : 'resolved');
}

async function onReadAll() {
  try {
    await markAllNotificationsRead();
    invalidateAll();
    ElMessage.success('已全部标为已读');
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}

async function onMarkRead(item: NotificationPublic) {
  try {
    await markNotificationRead(item.id);
    invalidateAll();
    ElMessage.success('已标为已读');
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}

async function onMarkUnread(item: NotificationPublic) {
  try {
    await markNotificationUnread(item.id);
    invalidateAll();
    ElMessage.success('已标为未读');
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}

async function onBatchRead() {
  if (selectedRows.value.length === 0) return;
  try {
    const ids = selectedRows.value.map((r) => r.id);
    const res = await batchMarkNotificationsRead(ids);
    clearSelection();
    invalidateAll();
    ElMessage.success(`已批量标为已读 ${res.updated} 条通知`);
  } catch (error) {
    ElMessage.error(formatApiError(error, '批量操作失败'));
  }
}

async function onBatchUnread() {
  if (selectedRows.value.length === 0) return;
  try {
    const ids = selectedRows.value.map((r) => r.id);
    const res = await batchMarkNotificationsUnread(ids);
    clearSelection();
    invalidateAll();
    ElMessage.success(`已批量标为未读 ${res.updated} 条通知`);
  } catch (error) {
    ElMessage.error(formatApiError(error, '批量操作失败'));
  }
}

async function onResolve(item: NotificationPublic) {
  try {
    await resolveNotification(item.id);
    invalidateAll();
    ElMessage.success('已标记为已解决');
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}

async function onCopyMessage(item: NotificationPublic) {
  try {
    await navigator.clipboard.writeText(item.message);
    ElMessage.success('已复制通知内容');
  } catch {
    ElMessage.warning(item.message);
  }
}

function entityLink(item: NotificationPublic): string | null {
  if (!item.entityId) return null;
  switch (item.entityType) {
    case 'asset':
      return `/assets/${item.entityId}${item.type === 'maintenance_due' ? '?tab=maintenance' : ''}`;
    case 'service_case':
      return `/service-cases/${item.entityId}`;
    case 'opportunity':
      return `/opportunities/${item.entityId}`;
    case 'task':
      return `/workbench?tab=tasks&taskId=${item.entityId}`;
    case 'payment_installment':
      return '/payments';
    default:
      return null;
  }
}

async function goToEntity(item: NotificationPublic) {
  if (!item.entityId) return;
  if (item.entityType === 'task') {
    void router.push(`/workbench?tab=tasks&taskId=${item.entityId}`);
    return;
  }
  if (item.entityType === 'opportunity') {
    void router.push(`/opportunities/${item.entityId}`);
    return;
  }
  if (item.entityType === 'payment_installment') {
    if (!auth.canView('contract')) {
      void router.push('/payments');
      return;
    }
    try {
      const installment = await getInstallment(item.entityId);
      void router.push(`/contracts/${installment.contractId}`);
      return;
    } catch {
      void router.push('/payments');
      return;
    }
  }
  const link = entityLink(item);
  if (link) void router.push(link);
}

const tableViewActive = ref(false);
async function loadTablePage(page: number, signal: AbortSignal) {
  const result = await listNotifications({ ...listFilters.value, page, pageSize: TABLE_FETCH_SIZE }, signal);
  return tablePage(result);
}
</script>

<template>
  <div class="notify-page">
    <!-- Header Area -->
    <header class="page-head">
      <div class="page-head__info">
        <h1 class="page-head__title">通知中心</h1>
        <p class="page-head__desc">及时获取业务动态，关注重要事项，不错过任何关键信息。</p>
      </div>
      <el-button link type="primary" class="read-all-btn" @click="onReadAll">
        <el-icon class="read-all-icon"><CircleCheck /></el-icon>
        <span>全部标为已读</span>
      </el-button>
    </header>

    <!-- KPI Stat Cards -->
    <section class="stat-cards" aria-label="通知概览">
      <div
        class="stat-card"
        :class="{ 'stat-card--active': statusQuery === 'unread' }"
        @click="onClickUnreadCard"
      >
        <div class="stat-card__icon stat-card__icon--unread">
          <el-icon :size="24"><Message /></el-icon>
        </div>
        <div class="stat-card__info">
          <div class="stat-card__label">未读</div>
          <div class="stat-card__val">
            <strong class="count unread-color">{{ stats.unreadCount }}</strong>
            <span class="unit">条未读通知</span>
          </div>
        </div>
      </div>

      <div
        class="stat-card"
        :class="{ 'stat-card--active': activeCategory === 'task_due' }"
        @click="onClickPendingCard"
      >
        <div class="stat-card__icon stat-card__icon--pending">
          <el-icon :size="24"><Clock /></el-icon>
        </div>
        <div class="stat-card__info">
          <div class="stat-card__label">待处理</div>
          <div class="stat-card__val">
            <strong class="count pending-color">{{ stats.pendingTaskCount }}</strong>
            <span class="unit">条待办事项</span>
          </div>
        </div>
      </div>

      <div
        class="stat-card"
        :class="{ 'stat-card--active': statusQuery === 'resolved' }"
        @click="onClickResolvedCard"
      >
        <div class="stat-card__icon stat-card__icon--resolved">
          <el-icon :size="24"><CircleCheck /></el-icon>
        </div>
        <div class="stat-card__info">
          <div class="stat-card__label">已解决</div>
          <div class="stat-card__val">
            <strong class="count resolved-color">{{ stats.resolvedCount }}</strong>
            <span class="unit">条已处理通知</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Main Container Card -->
    <div class="main-card">
      <!-- Toolbar Filters -->
      <div class="toolbar">
        <div class="toolbar__left">
          <!-- Separated Status Tabs: 全部 / 未读 / 已读 / 已解决 -->
          <div class="status-segment" role="tablist" aria-label="状态筛选">
            <button
              v-for="tab in STATUS_TABS"
              :key="tab.key"
              type="button"
              role="tab"
              class="status-segment__btn"
              :class="{ 'status-segment__btn--active': statusQuery === tab.key }"
              @click="selectStatus(tab.key)"
            >
              {{ tab.label }}
              <span class="status-segment__badge" :class="`badge--${tab.key}`">
                {{
                  tab.key === 'all'
                    ? stats.totalCount
                    : tab.key === 'unread'
                      ? stats.unreadCount
                      : tab.key === 'read'
                        ? stats.readCount
                        : stats.resolvedCount
                }}
              </span>
            </button>
          </div>

          <!-- Notification Type Dropdown -->
          <div class="filter-select-item">
            <span class="filter-label">通知类型</span>
            <el-select
              :model-value="typeFilter"
              placeholder="全部类型"
              clearable
              class="type-select"
              @update:model-value="onTypeChange"
            >
              <el-option label="全部类型" value="" />
              <el-option
                v-for="(label, key) in TYPE_LABELS"
                :key="key"
                :label="label"
                :value="key"
              />
            </el-select>
          </div>
        </div>

        <!-- Search Input -->
        <div class="toolbar__center">
          <el-input
            :model-value="searchInput"
            placeholder="搜索标题、内容、合同、客户机构或联系人..."
            :prefix-icon="Search"
            clearable
            class="search-input"
            @input="onSearchInput"
            @clear="onSearchClear"
          />
        </div>

        <!-- Quick Category Pills -->
        <div class="toolbar__right">
          <div class="pill-group">
            <button
              v-for="pill in CATEGORY_PILLS"
              :key="pill.key"
              type="button"
              class="pill-btn"
              :class="{ 'pill-btn--active': activeCategory === pill.key }"
              @click="selectCategory(pill.key)"
            >
              {{ pill.label }}
            </button>
          </div>
        </div>
      </div>

      <!-- Error Alert -->
      <el-alert
        v-if="errorMessage"
        :title="errorMessage"
        type="error"
        :closable="false"
        show-icon
        class="mb-3"
      />

      <!-- Batch Selection Bar -->
      <div v-if="selectedRows.length > 0" class="batch-bar">
        <span class="batch-bar__text">已选 {{ selectedRows.length }} 项</span>
        <el-button
          v-if="statusQuery !== 'read'"
          type="primary"
          size="small"
          @click="onBatchRead"
        >
          批量标为已读
        </el-button>
        <el-button
          v-if="statusQuery === 'read' || statusQuery === 'all'"
          size="small"
          @click="onBatchUnread"
        >
          批量标为未读
        </el-button>
        <el-button size="small" link @click="clearSelection">取消选择</el-button>
      </div>

      <!-- Table View -->
      <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}`">
        <el-skeleton v-if="loading" :rows="8" animated />
        <el-empty
          v-else-if="items.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '暂无通知')"
        />
        <template v-else>
          <ListTable
            table-id="notifications"
            @update:active="tableViewActive = $event"
            :page-size="pageSize"
            :load-page="loadTablePage"
            v-loading="listFetching"
            :data="items"
            class="notify-table"
            @selection-change="onSelectionChange"
          >
            <el-table-column type="selection" width="48" align="center" />

            <ListTableColumn field="status" :value="(row) => row.resolvedAt ? '已解决' : row.readAt ? '已读' : '未读'" label="状态" width="84" align="center">
              <template #default="{ row }">
                <span v-if="row.resolvedAt" class="status-pill status-pill--resolved">已解决</span>
                <span v-else-if="!row.readAt" class="status-pill status-pill--unread">未读</span>
                <span v-else class="status-pill status-pill--read">已读</span>
              </template>
            </ListTableColumn>

            <ListTableColumn field="type" :value="(row) => TYPE_LABELS[row.type] ?? row.type" label="类型" width="110">
              <template #default="{ row }">
                <span class="type-text">{{ TYPE_LABELS[row.type] ?? row.type }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn prop="title" label="标题" width="140">
              <template #default="{ row }">
                <span class="title-text">{{ row.title }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn field="organizationName" label="客户机构" width="160">
              <template #default="{ row }">
                <router-link
                  v-if="row.organizationId && auth.canView('customer_map')"
                  :to="`/customer-map?id=${row.organizationId}`"
                  class="org-link"
                  @click.stop
                >
                  {{ row.organizationName || '—' }}
                </router-link>
                <span v-else class="cell-subtle">{{ row.organizationName || '—' }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn field="contactName" label="联系人" width="110">
              <template #default="{ row }">
                <span class="contact-text">{{ row.contactName || '—' }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn prop="message" label="内容" min-width="260">
              <template #default="{ row }">
                <span class="message-text">{{ row.message }}</span>
              </template>
            </ListTableColumn>

            <ListTableColumn column-type="date" prop="remindAt" label="提醒时间" width="180">
              <template #default="{ row }">
                <span class="time-text">{{ row.remindAt }}</span>
              </template>
            </ListTableColumn>

            <el-table-column label="操作" width="160" fixed="right">
              <template #default="{ row }">
                <div class="row-actions">
                  <el-button
                    v-if="entityLink(row)"
                    link
                    type="primary"
                    class="action-btn"
                    @click="goToEntity(row)"
                  >
                    查看
                  </el-button>

                  <el-button
                    v-if="!row.readAt"
                    link
                    type="primary"
                    class="action-btn"
                    @click="onMarkRead(row)"
                  >
                    标为已读
                  </el-button>
                  <el-button
                    v-else
                    link
                    type="primary"
                    class="action-btn"
                    @click="onMarkUnread(row)"
                  >
                    标为未读
                  </el-button>

                  <el-dropdown trigger="click">
                    <el-button link class="more-btn">
                      <el-icon><MoreFilled /></el-icon>
                    </el-button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item v-if="!row.readAt" @click="onMarkRead(row)">
                          标为已读
                        </el-dropdown-item>
                        <el-dropdown-item v-else @click="onMarkUnread(row)">
                          标为未读
                        </el-dropdown-item>
                        <el-dropdown-item v-if="!row.resolvedAt" @click="onResolve(row)">
                          标记为已解决
                        </el-dropdown-item>
                        <el-dropdown-item @click="onCopyMessage(row)">
                          复制内容
                        </el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
              </template>
            </el-table-column>
          <RelatedQueryColumn entity-type="notification" />
          </ListTable>

          <!-- Table Footer -->
          <div class="table-foot">
            <span class="table-foot__total">共 {{ total }} 条通知</span>
            <el-pagination
              v-if="!tableViewActive"
              :current-page="page"
              :page-size="pageSize"
              :page-sizes="[10, 20, 50, 100]"
              :total="total"
              layout="sizes, prev, pager, next"
              @current-change="onPageChange"
              @size-change="onSizeChange"
            />
          </div>
        </template>
      </MotionReveal>
    </div>
  </div>
</template>

<style scoped>
.notify-page {
  box-sizing: border-box;
  min-width: 0;
  padding: 0;
  max-width: 1440px;
  margin: 0 auto;
}

/* Page Header */
.page-head {
  flex-wrap: wrap;
  gap: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
}

.page-head__title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
  letter-spacing: -0.01em;
}

.page-head__desc {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--rd-muted);
}

.read-all-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 500;
  color: var(--rd-accent);
}

.read-all-icon {
  font-size: 16px;
}

/* KPI Stat Cards */
.stat-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 20px;
}

.stat-card {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 18px 24px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  cursor: pointer;
  transition: all 0.2s ease-in-out;
}

.stat-card:hover {
  border-color: var(--rd-line-strong);
  box-shadow: 0 4px 12px rgba(19, 32, 53, 0.04);
}

.stat-card--active {
  border-color: var(--rd-accent);
  box-shadow: 0 0 0 2px var(--rd-accent);
}

.stat-card__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: var(--rd-radius-lg);
  flex-shrink: 0;
}

.stat-card__icon--unread {
  background: #eff6ff;
  color: #2563eb;
}

.stat-card__icon--pending {
  background: #fff7ed;
  color: #f97316;
}

.stat-card__icon--resolved {
  background: #ecfdf5;
  color: #10b981;
}

.stat-card__info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stat-card__label {
  font-size: 14px;
  font-weight: 600;
  color: var(--rd-ink);
}

.stat-card__val {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.count {
  font-size: 22px;
  font-weight: 700;
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.unread-color {
  color: #2563eb;
}

.pending-color {
  color: #f97316;
}

.resolved-color {
  color: #10b981;
}

.unit {
  font-size: 13px;
  color: var(--rd-muted);
}

/* Main Container Card */
.main-card {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  padding: 16px 20px 20px;
}

/* Toolbar */
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}

.toolbar__left {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

/* Status Segment Buttons */
.status-segment {
  flex-wrap: wrap;
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  background: #f1f5f9;
  padding: 3px;
  border-radius: 8px;
  gap: 2px;
}

.status-segment__btn {
  border: none;
  background: transparent;
  padding: 5px 12px;
  font-size: 13px;
  font-weight: 500;
  color: #64748b;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s ease;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  outline: none;
}

.status-segment__btn:hover {
  color: #1e293b;
  background: rgba(255, 255, 255, 0.5);
}

.status-segment__btn--active {
  background: #ffffff;
  color: var(--rd-accent);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.status-segment__badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 9999px;
  font-family: var(--rd-mono);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  background: #e2e8f0;
  color: #475569;
  line-height: 1.3;
}

.badge--unread {
  background: #fee2e2;
  color: #ef4444;
}

.badge--read {
  background: #eff6ff;
  color: #3b82f6;
}

.badge--resolved {
  background: #ecfdf5;
  color: #10b981;
}

.filter-select-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.filter-label {
  font-size: 13px;
  color: var(--rd-ink);
  white-space: nowrap;
}

.type-select {
  width: 120px;
}

.toolbar__center {
  min-width: 0;
  flex: 1;
  max-width: 320px;
  width: 100%;
}

.search-input :deep(.el-input__wrapper) {
  border-radius: 8px;
  background-color: var(--rd-paper);
}

.toolbar__right {
  display: flex;
  align-items: center;
}

.pill-group {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  gap: 8px;
}

.pill-btn {
  border: none;
  background: #f1f5f9;
  color: #475569;
  font-size: 13px;
  padding: 6px 16px;
  border-radius: 9999px;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
  outline: none;
}

.pill-btn:hover {
  background: #e2e8f0;
  color: #1e293b;
}

.pill-btn--active {
  background: #e0edff;
  color: #1468dc;
  font-weight: 500;
}

/* Batch Bar */
.batch-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: 8px;
  margin-bottom: 12px;
}

.batch-bar__text {
  font-size: 13px;
  color: #1e40af;
  font-weight: 500;
}

/* Table */
.notify-table {
  width: 100%;
  --el-table-header-bg-color: transparent;
}

.notify-table :deep(th.el-table__cell) {
  font-weight: 500;
  color: var(--rd-ink-soft);
  font-size: 13px;
  padding: 10px 0;
}

.notify-table :deep(td.el-table__cell) {
  padding: 12px 0;
  font-size: 13px;
}

.status-pill {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
}

.status-pill--unread {
  background: #fee2e2;
  color: #ef4444;
}

.status-pill--resolved {
  background: #dcfce7;
  color: #16a34a;
}

.status-pill--read {
  background: #eff6ff;
  color: #3b82f6;
}

.type-text {
  color: var(--rd-ink-soft);
}

.title-text {
  color: var(--rd-ink);
  font-weight: 500;
}

.org-link {
  color: var(--rd-accent, #1468dc);
  text-decoration: none;
  font-weight: 500;
  transition: color 0.15s ease;
}

.org-link:hover {
  text-decoration: underline;
  color: #0d4db0;
}

.cell-subtle {
  color: var(--rd-ink-soft, #64748b);
}

.contact-text {
  color: var(--rd-ink, #1e293b);
}

.message-text {
  color: var(--rd-ink-soft);
}



.time-text {
  font-family: var(--rd-mono);
  font-size: 12px;
  color: var(--rd-muted);
  font-variant-numeric: tabular-nums;
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.action-btn {
  font-size: 13px;
  padding: 0 2px;
}

.more-btn {
  color: var(--rd-muted);
  padding: 4px;
  font-size: 14px;
}

.more-btn:hover {
  color: var(--rd-ink);
}

/* Table Foot */
.table-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 16px;
  padding-top: 8px;
}

.table-foot__total {
  font-size: 13px;
  color: var(--rd-muted);
}

@media (max-width: 900px) {
  .stat-cards {
    grid-template-columns: 1fr;
  }
  .toolbar {
    flex-direction: column;
    align-items: stretch;
  }
  .toolbar__center {
    max-width: none;
  }
}
@media (max-width: 640px) {
  .notify-page { padding: 0; }
  .table-foot { flex-wrap: wrap; gap: 12px; }
}
</style>
