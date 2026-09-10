<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  AlarmClock,
  Calendar,
  Close,
  InfoFilled,
  Refresh,
  Search,
  Timer,
} from '@element-plus/icons-vue';
import type { ActivityPublic, TaskListItem, TaskPublic } from '@ruiding/shared';
import {
  ACTIVITY_TYPE_LABELS,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  labelOf,
} from '@ruiding/shared';
import { listOpps } from '../../api/opportunity';
import {
  archiveActivity,
  archiveTask,
  cancelTask,
  completeTask,
  createActivity,
  createTask,
  getTaskStats,
  listActivities,
  listTasks,
  reopenTask,
  restoreActivity,
  restoreTask,
} from '../../api/work';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { beijingCalendarDate, beijingDateTimeInput } from '../../lib/beijing-time';
import { useAuthStore } from '../../stores/auth';
import { gsap, motionDuration } from '../../lib/motion';
import MotionReveal from '../../components/MotionReveal.vue';

type TaskTreeRow = TaskListItem & { children?: TaskListItem[] };

const PRIORITY_TAG_TYPES: Record<string, string> = {
  low: 'info',
  normal: 'primary',
  high: 'warning',
  urgent: 'danger',
};
const STATUS_TAG_TYPES: Record<string, string> = {
  pending: 'primary',
  completed: 'success',
  cancelled: 'info',
};

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('work'));
const canArchive = computed(
  () =>
    auth.isAdmin ||
    auth.account?.permissions.some((item) => item.module === 'work' && item.canArchive),
);

const tab = computed(() => {
  if (route.query.tab) return String(route.query.tab);
  if (route.query.activityId) return 'activities';
  return 'tasks';
});
const overdueFilter = computed(() => route.query.overdue === 'true');
const mineFilter = computed(() => route.query.mine === 'true');
const qFilter = computed(() => String(route.query.q ?? ''));
const priorityFilter = computed(() => String(route.query.priority ?? ''));
const statusFilter = computed(() => String(route.query.status ?? ''));
const includeArchived = computed(() => route.query.archived === 'true');
const sortDir = computed(() => (route.query.sortDir === 'ASC' ? 'ASC' : 'DESC'));
const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, Number(route.query.pageSize) || 20)));
const highlightTaskId = computed(() => Number(route.query.taskId || 0) || null);
const highlightActivityId = computed(() => Number(route.query.activityId || 0) || null);

const taskFilters = computed(() =>
  highlightTaskId.value
    ? { id: highlightTaskId.value, archived: true, page: 1, pageSize: 1 }
    : {
        q: qFilter.value || undefined,
        mine: mineFilter.value ? true : undefined,
        overdue: overdueFilter.value || undefined,
        priority: priorityFilter.value || undefined,
        status: statusFilter.value || undefined,
        sortDir: sortDir.value,
        rootsOnly: true,
        archived: includeArchived.value || undefined,
        page: page.value,
        pageSize: pageSize.value,
      },
);

const activityFilters = computed(() =>
  highlightActivityId.value
    ? { id: highlightActivityId.value, archived: true, page: 1, pageSize: 1 }
    : {
        archived: includeArchived.value || undefined,
        page: page.value,
        pageSize: pageSize.value,
      },
);

const {
  data: taskListResult,
  isPending: tasksPending,
  isFetching: tasksFetching,
  isPlaceholderData: tasksPlaceholderData,
  isError: tasksIsError,
  error: tasksError,
} = useQuery({
  queryKey: computed(() => ['work', 'tasks', taskFilters.value]),
  queryFn: ({ signal }) => listTasks(taskFilters.value, signal),
  placeholderData: keepPreviousData,
  enabled: computed(() => tab.value === 'tasks'),
});

const {
  data: activityListResult,
  isPending: activitiesPending,
  isFetching: activitiesFetching,
  isPlaceholderData: activitiesPlaceholderData,
  isError: activitiesIsError,
  error: activitiesError,
} = useQuery({
  queryKey: computed(() => ['work', 'activities', activityFilters.value]),
  queryFn: ({ signal }) => listActivities(activityFilters.value, signal),
  placeholderData: keepPreviousData,
  enabled: computed(() => tab.value !== 'tasks'),
});

const { data: stats } = useQuery({
  queryKey: ['work', 'tasks', 'stats'],
  queryFn: ({ signal }) => getTaskStats(signal),
});

const lastTasksTotal = ref(0);
watch(
  () => taskListResult.value?.total,
  (val) => {
    if (typeof val === 'number') lastTasksTotal.value = val;
  },
  { immediate: true },
);

const lastActivitiesTotal = ref(0);
watch(
  () => activityListResult.value?.total,
  (val) => {
    if (typeof val === 'number') lastActivitiesTotal.value = val;
  },
  { immediate: true },
);

const tasks = computed(() => (taskListResult.value?.items ?? []) as TaskListItem[]);
const total = computed(() => taskListResult.value?.total ?? lastTasksTotal.value);
const activities = computed(() => activityListResult.value?.items ?? []);
const activityTotal = computed(() => activityListResult.value?.total ?? lastActivitiesTotal.value);
const loading = computed(() =>
  tab.value === 'tasks' ? tasksPending.value : activitiesPending.value,
);
const listFailure = computed(() => {
  const isError = tab.value === 'tasks' ? tasksIsError.value : activitiesIsError.value;
  const error = tab.value === 'tasks' ? tasksError.value : activitiesError.value;
  if (!isError || !error) {
    return { errorMessage: '', forbiddenEmpty: false };
  }
  return parseContentLoadFailure(error, '无法加载工作台');
});
const errorMessage = computed(() => listFailure.value.errorMessage);
const forbiddenEmpty = computed(() => listFailure.value.forbiddenEmpty);

watch([taskListResult, page], () => {
  if (tab.value !== 'tasks' || tasksPlaceholderData.value) return;
  const data = taskListResult.value;
  if (data && data.items.length === 0 && page.value > 1 && data.total > 0) {
    setQuery({ page: undefined });
  }
});

watch([activityListResult, page], () => {
  if (tab.value === 'tasks' || activitiesPlaceholderData.value) return;
  const data = activityListResult.value;
  if (data && data.items.length === 0 && page.value > 1 && data.total > 0) {
    setQuery({ page: undefined });
  }
});

function invalidateWorkbench() {
  return queryClient.invalidateQueries({ queryKey: ['work'] });
}

const createOpen = ref(false);
const panelMounted = ref(false);
const workBodyEl = ref<HTMLElement | null>(null);
const CREATE_PANEL_PX = 380;
let panelTween: ReturnType<typeof gsap.to> | undefined;
const subtaskOpen = ref(false);
const subtaskParent = ref<TaskPublic | null>(null);
const createForm = ref({
  title: '',
  opportunityId: 0,
  opportunityLabel: '',
  dueAt: '',
  priority: 'normal',
});
const subtaskForm = ref({ title: '', dueAt: '' });

const taskTree = computed<TaskTreeRow[]>(() =>
  tasks.value.map((task) => ({
    ...task,
    children: task.subtasks?.length ? task.subtasks : undefined,
  })),
);

function setQuery(next: Record<string, string | number | undefined>) {
  const query = { ...route.query, ...next };
  for (const [key, value] of Object.entries(query)) {
    if (value === '' || value === undefined) delete query[key];
  }
  void router.replace({ query });
}

function onPageChange(newPage: number) {
  if (newPage === page.value) return;
  setQuery({ page: newPage > 1 ? newPage : undefined });
}

function onSizeChange(newSize: number) {
  if (newSize === pageSize.value) return;
  setQuery({ pageSize: newSize, page: undefined });
}

function defaultDueInput(days = 7): string {
  return beijingDateTimeInput(new Date(Date.now() + days * 86_400_000).toISOString());
}

function parseDueInput(value: string): string {
  return new Date(value).toISOString();
}

function formatDue(value: string): string {
  return value.replace('T', ' ').slice(0, 16);
}

function isOverdue(task: TaskPublic): boolean {
  return task.status === 'pending' && new Date(task.dueAt).getTime() < Date.now();
}

function isDueToday(task: TaskPublic): boolean {
  if (task.status !== 'pending') return false;
  const nowIso = new Date().toISOString();
  return beijingCalendarDate(task.dueAt) === beijingCalendarDate(nowIso);
}

function dotTone(task: TaskPublic): string {
  if (task.status !== 'pending') return 'done';
  if (isOverdue(task)) return 'overdue';
  if (isDueToday(task)) return 'today';
  return 'future';
}

function relatedPrimary(row: TaskListItem): string {
  if (row.organizationName) return row.organizationName;
  if (row.opportunityTitle) return row.opportunityTitle;
  if (row.contactName) return row.contactName;
  return '暂无';
}

function relatedSecondary(row: TaskListItem): string {
  const primary = relatedPrimary(row);
  const parts = [row.contactName, row.opportunityTitle].filter(
    (value): value is string => Boolean(value) && value !== primary,
  );
  return [...new Set(parts)].join(' · ');
}

/** 6E: search opportunities by title/organization instead of typing raw ids. */
async function searchOpportunity(
  query: string,
  cb: (items: Array<{ value: string; id: number }>) => void,
) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await listOpps({ q: query, pageSize: 10 });
    cb(data.items.map((item) => ({ value: item.title, id: item.id })));
  } catch {
    cb([]);
  }
}

function onPickOpportunity(item: { id: number; value: string }) {
  createForm.value.opportunityId = item.id;
  createForm.value.opportunityLabel = item.value;
}

function reload() {
  void invalidateWorkbench();
}

function applyCreatePanel(open: boolean) {
  const root = workBodyEl.value;
  if (!root) return;
  panelTween?.kill();
  const duration = motionDuration(0.38);
  const target = open ? CREATE_PANEL_PX : 0;
  if (!duration) {
    root.style.setProperty('--work-panel-width', `${target}px`);
    return;
  }
  const current =
    Number.parseFloat(getComputedStyle(root).getPropertyValue('--work-panel-width')) || 0;
  const proxy = { w: current };
  panelTween = gsap.to(proxy, {
    w: target,
    duration,
    ease: 'power3.inOut',
    onUpdate() {
      root.style.setProperty('--work-panel-width', `${Math.round(proxy.w)}px`);
    },
    onComplete() {
      root.style.setProperty('--work-panel-width', `${target}px`);
    },
  });
}

watch(createOpen, async (open) => {
  if (open) {
    panelMounted.value = true;
    await nextTick();
    applyCreatePanel(true);
    return;
  }
  applyCreatePanel(false);
  window.setTimeout(
    () => {
      if (!createOpen.value) panelMounted.value = false;
    },
    motionDuration(0.38) * 1000 + 40,
  );
});

onUnmounted(() => {
  panelTween?.kill();
});

function openCreate() {
  createForm.value = {
    title: '',
    opportunityId: 0,
    opportunityLabel: '',
    dueAt: defaultDueInput(),
    priority: 'normal',
  };
  createOpen.value = true;
}

function openSubtask(parent: TaskPublic) {
  subtaskParent.value = parent;
  subtaskForm.value = { title: '', dueAt: defaultDueInput() };
  subtaskOpen.value = true;
}

async function onCreateTask() {
  let opportunityId = createForm.value.opportunityId;
  if (!opportunityId && createForm.value.opportunityLabel.trim()) {
    try {
      const data = await listOpps({ q: createForm.value.opportunityLabel.trim(), pageSize: 1 });
      opportunityId = data.items[0]?.id ?? 0;
    } catch {
      opportunityId = 0;
    }
  }
  try {
    await createTask({
      title: createForm.value.title.trim() || undefined,
      dueAt: createForm.value.dueAt ? parseDueInput(createForm.value.dueAt) : undefined,
      priority: createForm.value.priority,
      opportunityId: opportunityId || undefined,
    });
    createOpen.value = false;
    ElMessage.success('待办已创建');
    reload();
  } catch (error) {
    ElMessage.error(formatApiError(error, '创建失败'));
  }
}

async function onCreateSubtask() {
  if (!subtaskParent.value) return;
  try {
    await createTask({
      title: subtaskForm.value.title.trim() || undefined,
      dueAt: subtaskForm.value.dueAt ? parseDueInput(subtaskForm.value.dueAt) : undefined,
      parentTaskId: subtaskParent.value.id,
    });
    subtaskOpen.value = false;
    ElMessage.success('子待办已创建');
    reload();
  } catch (error) {
    ElMessage.error(formatApiError(error, '创建失败'));
  }
}

async function onComplete(task: TaskPublic) {
  try {
    await completeTask(task.id, task.rowVersion);
    ElMessage.success('已完成');
    reload();
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}

async function onCancel(task: TaskPublic) {
  try {
    const { value } = await ElMessageBox.prompt('取消原因：', '取消待办', {
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写原因',
    });
    await cancelTask(task.id, task.rowVersion, value);
    reload();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '操作失败'));
    }
  }
}

async function onReopen(task: TaskPublic) {
  try {
    await reopenTask(task.id, task.rowVersion);
    ElMessage.success('已重新打开');
    reload();
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}

async function onArchiveTask(task: TaskPublic) {
  try {
    const { value: reason } = await ElMessageBox.prompt('归档原因：', '归档待办', {
      confirmButtonText: '归档',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写归档原因',
    });
    await archiveTask(task.id, task.rowVersion, reason);
    ElMessage.success('已归档');
    reload();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '归档失败'));
    }
  }
}

async function onRestoreTask(task: TaskPublic) {
  try {
    const { value: reason } = await ElMessageBox.prompt('恢复原因：', '恢复待办', {
      confirmButtonText: '恢复',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写恢复原因',
    });
    await restoreTask(task.id, task.rowVersion, reason);
    ElMessage.success('已恢复');
    reload();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '恢复失败'));
    }
  }
}

async function onArchiveActivity(activity: ActivityPublic) {
  try {
    const { value: reason } = await ElMessageBox.prompt('归档原因：', '归档跟进记录', {
      confirmButtonText: '归档',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写归档原因',
    });
    await archiveActivity(activity.id, activity.rowVersion, reason);
    ElMessage.success('已归档');
    reload();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '归档失败'));
    }
  }
}

async function onRestoreActivity(activity: ActivityPublic) {
  try {
    const { value: reason } = await ElMessageBox.prompt('恢复原因：', '恢复跟进记录', {
      confirmButtonText: '恢复',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写恢复原因',
    });
    await restoreActivity(activity.id, activity.rowVersion, reason);
    ElMessage.success('已恢复');
    reload();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '恢复失败'));
    }
  }
}

const quickFeed = ref({
  opportunityId: 0,
  opportunityLabel: '',
  subject: '',
  content: '',
  meaningful: false,
  taskTitle: '',
  taskDueAt: '',
});

function onPickQuickOpportunity(item: { id: number; value: string }) {
  quickFeed.value.opportunityId = item.id;
  quickFeed.value.opportunityLabel = item.value;
}

async function onQuickFeed() {
  try {
    await createActivity({
      type: 'demo',
      occurredAt: new Date().toISOString(),
      opportunityId: quickFeed.value.opportunityId || undefined,
      subject: quickFeed.value.subject || undefined,
      content: quickFeed.value.content || undefined,
      isMeaningfulProgress: quickFeed.value.meaningful,
      createTask: quickFeed.value.taskTitle
        ? {
            title: quickFeed.value.taskTitle,
            dueAt: quickFeed.value.taskDueAt
              ? new Date(quickFeed.value.taskDueAt).toISOString()
              : new Date(Date.now() + 7 * 86_400_000).toISOString(),
          }
        : null,
    });
    quickFeed.value = {
      opportunityId: 0,
      opportunityLabel: '',
      subject: '',
      content: '',
      meaningful: false,
      taskTitle: '',
      taskDueAt: '',
    };
    ElMessage.success('跟进已记录');
    reload();
  } catch (error) {
    ElMessage.error(formatApiError(error, '记录失败'));
  }
}

function taskTarget(task: TaskPublic): string | null {
  if (task.opportunityId) return `/opportunities/${task.opportunityId}`;
  if (task.serviceCaseId) return `/service-cases/${task.serviceCaseId}`;
  if (task.contactId) return `/contacts?contactId=${task.contactId}`;
  if (task.organizationUnitId) return `/customer-map?id=${task.organizationUnitId}`;
  return null;
}

function openTask(task: TaskPublic) {
  const target = taskTarget(task);
  if (target) void router.push(target);
  else ElMessage.info('该待办未关联业务对象');
}

function isRootTask(row: TaskPublic): boolean {
  return !row.parentTaskId;
}

function taskRowClassName({ row }: { row: TaskTreeRow }): string {
  return highlightTaskId.value === row.id ? 'row-highlight' : '';
}

function onSortChange({ order }: { order: 'ascending' | 'descending' | null }) {
  if (!order) {
    setQuery({ sortDir: undefined, page: undefined });
  } else {
    setQuery({ sortDir: order === 'ascending' ? 'ASC' : 'DESC', page: undefined });
  }
}

type StatCardView = {
  key: string;
  label: string;
  value: number;
  delta: number;
  arrow: string;
  tone: 'up' | 'down' | 'flat';
  icon: typeof Calendar;
  color: string;
  bg: string;
};

const statCards = computed<StatCardView[]>(() => {
  const s = stats.value;
  const build = (
    key: string,
    label: string,
    card: { value: number; previousValue: number } | undefined,
    icon: typeof Calendar,
    color: string,
    bg: string,
  ): StatCardView => {
    const value = card?.value ?? 0;
    const delta = value - (card?.previousValue ?? 0);
    return {
      key,
      label,
      value,
      delta: Math.abs(delta),
      arrow: delta > 0 ? '↑' : delta < 0 ? '↓' : '持平',
      tone: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
      icon,
      color,
      bg,
    };
  };
  return [
    build('total', '待办总数', s?.total, Calendar, '#165dff', '#e8f0ff'),
    build('today', '今日到期', s?.todayDue, AlarmClock, '#ff7d00', '#fff3e8'),
    build('overdue', '逾期待办', s?.overdue, Timer, '#f53f3f', '#ffece8'),
  ];
});

watch(
  [taskListResult, highlightTaskId],
  () => {
    if (highlightTaskId.value) {
      void nextTick(() => {
        const el = document.querySelector('.el-table__row.row-highlight');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  },
  { flush: 'post' },
);

watch(
  [activityListResult, highlightActivityId],
  () => {
    if (highlightActivityId.value) {
      void nextTick(() => {
        const el = document.querySelector('.feed .row-highlight');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  },
  { flush: 'post' },
);
</script>

<template>
  <div class="workbench-page">
    <header class="page-head">
      <div>
        <h1>跟进与待办</h1>
        <p>统一管理个人待办、商机跟进与公司跟进记录</p>
      </div>
      <el-button
        v-if="canEdit && tab === 'tasks'"
        type="primary"
        data-testid="task-create"
        @click="openCreate"
      >
        新建待办
      </el-button>
    </header>

    <section class="stat-cards" data-testid="task-stats">
      <div v-for="card in statCards" :key="card.key" class="stat-card">
        <span class="stat-card__icon" :style="{ color: card.color, background: card.bg }">
          <el-icon :size="22"><component :is="card.icon" /></el-icon>
        </span>
        <div class="stat-card__body">
          <span class="stat-card__label">{{ card.label }}</span>
          <strong class="stat-card__value">{{ card.value }}</strong>
          <span class="stat-card__delta">
            较昨日
            <em :class="card.tone">{{ card.arrow }} {{ card.delta }}</em>
          </span>
        </div>
      </div>
    </section>

    <div ref="workBodyEl" class="work-body">
      <section class="table-card">
        <el-tabs
          :model-value="tab"
          class="table-card__tabs"
          @tab-change="setQuery({ tab: $event, page: 1 })"
        >
          <el-tab-pane label="待办" name="tasks">
            <div class="toolbar">
              <el-input
                :model-value="qFilter"
                class="toolbar__search"
                placeholder="搜索标题 / 商机 / 机构 / 联系人"
                clearable
                :prefix-icon="Search"
                @update:model-value="setQuery({ q: $event || undefined, page: undefined })"
              />
              <el-checkbox
                :model-value="mineFilter"
                @update:model-value="
                  setQuery({ mine: $event ? 'true' : undefined, page: undefined })
                "
                >只看我的</el-checkbox
              >
              <el-checkbox
                :model-value="overdueFilter"
                @update:model-value="
                  setQuery({ overdue: $event ? 'true' : undefined, page: undefined })
                "
                >只看逾期</el-checkbox
              >
              <el-checkbox
                :model-value="includeArchived"
                @update:model-value="
                  setQuery({ archived: $event ? 'true' : undefined, page: undefined })
                "
              >
                含已归档
              </el-checkbox>
              <el-select
                :model-value="priorityFilter"
                class="toolbar__select"
                @update:model-value="setQuery({ priority: $event || undefined, page: undefined })"
              >
                <el-option label="优先级：全部" value="" />
                <el-option
                  v-for="(label, key) in TASK_PRIORITY_LABELS"
                  :key="key"
                  :label="label"
                  :value="key"
                />
              </el-select>
              <el-select
                :model-value="statusFilter"
                class="toolbar__select"
                @update:model-value="setQuery({ status: $event || undefined, page: undefined })"
              >
                <el-option label="状态：全部" value="" />
                <el-option
                  v-for="(label, key) in TASK_STATUS_LABELS"
                  :key="key"
                  :label="label"
                  :value="key"
                />
              </el-select>
              <div class="toolbar__spacer"></div>
              <el-button circle :icon="Refresh" title="刷新" @click="reload" />
            </div>

            <MotionReveal :content-key="`${tab}-tasks-${loading ? 'loading' : `${page}-${total}`}`">
              <el-alert
                v-if="errorMessage"
                :title="errorMessage"
                type="error"
                :closable="false"
                show-icon
              />
              <el-skeleton v-if="loading" :rows="6" animated />
              <el-empty
                v-else-if="tasks.length === 0"
                :description="contentEmptyDescription(forbiddenEmpty, '没有待办')"
              />
              <template v-else>
                <el-table
                  :data="taskTree"
                  v-loading="tasksFetching"
                  row-key="id"
                  default-expand-all
                  size="small"
                  class="table-card__table"
                  :row-class-name="taskRowClassName"
                  :default-sort="{ prop: 'dueAt', order: 'descending' }"
                  :tree-props="{ children: 'children' }"
                  @sort-change="onSortChange"
                  @row-click="(row: TaskTreeRow) => openTask(row)"
                >
                  <el-table-column label="标题" min-width="240">
                    <template #default="{ row }">
                      <span class="cell-title">
                        <span class="dot" :class="`dot--${dotTone(row)}`"></span>
                        <el-button
                          v-if="taskTarget(row)"
                          link
                          type="primary"
                          @click.stop="openTask(row)"
                        >
                          <template v-if="!isRootTask(row)">子待办：</template>{{ row.title }}
                        </el-button>
                        <span v-else>
                          <template v-if="!isRootTask(row)">子待办：</template>{{ row.title }}
                        </span>
                        <el-tag v-if="row.archivedAt" size="small" type="info">已归档</el-tag>
                      </span>
                    </template>
                  </el-table-column>
                  <el-table-column label="关联对象" min-width="170">
                    <template #default="{ row }">
                      <span class="cell-related">
                        <span class="cell-related__main">{{ relatedPrimary(row) }}</span>
                        <span v-if="relatedSecondary(row)" class="cell-related__sub">{{
                          relatedSecondary(row)
                        }}</span>
                      </span>
                    </template>
                  </el-table-column>
                  <el-table-column prop="dueAt" label="截止时间" width="150" sortable="custom">
                    <template #default="{ row }">
                      <span :class="{ 'cell-due--overdue': isOverdue(row) }">{{
                        formatDue(row.dueAt)
                      }}</span>
                    </template>
                  </el-table-column>
                  <el-table-column label="优先级" width="90">
                    <template #default="{ row }">
                      <el-tag size="small" :type="PRIORITY_TAG_TYPES[row.priority] ?? 'info'">
                        {{ labelOf(TASK_PRIORITY_LABELS, row.priority) }}
                      </el-tag>
                    </template>
                  </el-table-column>
                  <el-table-column label="状态" width="90">
                    <template #default="{ row }">
                      <el-tag size="small" :type="STATUS_TAG_TYPES[row.status] ?? 'info'">
                        {{ labelOf(TASK_STATUS_LABELS, row.status) }}
                      </el-tag>
                    </template>
                  </el-table-column>
                  <el-table-column v-if="canEdit || canArchive" label="操作" width="280">
                    <template #default="{ row }">
                      <el-button
                        v-if="taskTarget(row)"
                        size="small"
                        link
                        type="primary"
                        @click.stop="openTask(row)"
                        >打开</el-button
                      >
                      <el-button
                        v-if="
                          canEdit && !row.archivedAt && isRootTask(row) && row.status === 'pending'
                        "
                        size="small"
                        link
                        type="primary"
                        @click.stop="openSubtask(row)"
                      >
                        子待办
                      </el-button>
                      <el-button
                        v-if="canEdit && !row.archivedAt && row.status === 'pending'"
                        size="small"
                        type="success"
                        link
                        @click.stop="onComplete(row)"
                        >完成</el-button
                      >
                      <el-button
                        v-if="canEdit && !row.archivedAt && row.status === 'pending'"
                        size="small"
                        type="warning"
                        link
                        @click.stop="onCancel(row)"
                        >取消</el-button
                      >
                      <el-button
                        v-if="canEdit && !row.archivedAt && row.status !== 'pending'"
                        size="small"
                        link
                        @click.stop="onReopen(row)"
                        >重新打开</el-button
                      >
                      <el-button
                        v-if="canArchive && !row.archivedAt"
                        size="small"
                        type="danger"
                        link
                        @click.stop="onArchiveTask(row)"
                      >
                        归档
                      </el-button>
                      <el-button
                        v-else-if="canArchive"
                        size="small"
                        link
                        @click.stop="onRestoreTask(row)"
                      >
                        恢复
                      </el-button>
                    </template>
                  </el-table-column>
                </el-table>
                <div class="table-card__foot">
                  <span class="table-card__total">共 {{ total }} 条记录</span>
                  <el-pagination
                    :current-page="page"
                    :page-size="pageSize"
                    :page-sizes="[10, 20, 50]"
                    :total="total"
                    background
                    layout="prev, pager, next, sizes"
                    @current-change="onPageChange"
                    @size-change="onSizeChange"
                  />
                </div>
              </template>
            </MotionReveal>
          </el-tab-pane>

          <el-tab-pane label="公司跟进记录" name="activities">
            <div class="filters">
              <el-checkbox
                :model-value="includeArchived"
                @update:model-value="
                  setQuery({ archived: $event ? 'true' : undefined, page: undefined })
                "
              >
                含已归档
              </el-checkbox>
              <el-button :icon="Refresh" @click="reload">刷新</el-button>
            </div>
            <div v-if="canEdit" class="filters quick-feed">
              <el-autocomplete
                v-model="quickFeed.opportunityLabel"
                :fetch-suggestions="searchOpportunity"
                placeholder="搜索销售机会（可空）"
                style="width: 220px"
                @select="onPickQuickOpportunity"
              />
              <el-input
                v-model="quickFeed.subject"
                placeholder="主题"
                style="width: 160px"
                data-testid="feed-subject"
              />
              <el-input
                v-model="quickFeed.content"
                placeholder="原始记录"
                style="width: 200px"
                data-testid="feed-content"
              />
              <el-checkbox v-model="quickFeed.meaningful">有效推进</el-checkbox>
              <el-input
                v-model="quickFeed.taskTitle"
                placeholder="下一步待办（可空）"
                style="width: 170px"
                data-testid="feed-task"
              />
              <el-button type="primary" data-testid="feed-save" @click="onQuickFeed"
                >记录</el-button
              >
            </div>
            <MotionReveal
              :content-key="`${tab}-acts-${loading ? 'loading' : `${page}-${activityTotal}`}`"
            >
              <el-skeleton v-if="loading" :rows="4" animated />
              <el-empty
                v-else-if="activities.length === 0"
                :description="contentEmptyDescription(forbiddenEmpty, '没有跟进记录')"
              />
              <template v-else>
                <el-timeline v-loading="activitiesFetching" class="feed">
                  <el-timeline-item
                    v-for="item in activities"
                    :key="item.id"
                    :timestamp="item.occurredAt"
                    :type="item.isMeaningfulProgress ? 'primary' : undefined"
                    :class="{ 'row-highlight': highlightActivityId === item.id }"
                  >
                    <div class="feed__head">
                      <div>
                        <strong>{{ item.subject }}</strong>
                        <span class="muted"
                          >（{{ labelOf(ACTIVITY_TYPE_LABELS, item.type)
                          }}{{ item.isMeaningfulProgress ? '·有效推进' : '' }}）</span
                        >
                        <el-tag v-if="item.archivedAt" size="small" type="info">已归档</el-tag>
                      </div>
                      <span v-if="canArchive" class="feed__actions">
                        <el-button
                          v-if="!item.archivedAt"
                          size="small"
                          type="danger"
                          link
                          @click="onArchiveActivity(item)"
                          >归档</el-button
                        >
                        <el-button v-else size="small" link @click="onRestoreActivity(item)"
                          >恢复</el-button
                        >
                      </span>
                    </div>
                    <p class="muted">{{ item.content }}</p>
                  </el-timeline-item>
                </el-timeline>
                <div class="table-card__foot">
                  <span class="table-card__total">共 {{ activityTotal }} 条记录</span>
                  <el-pagination
                    :current-page="page"
                    :page-size="pageSize"
                    :page-sizes="[10, 20, 50]"
                    :total="activityTotal"
                    background
                    layout="prev, pager, next, sizes"
                    @current-change="onPageChange"
                    @size-change="onSizeChange"
                  />
                </div>
              </template>
            </MotionReveal>
          </el-tab-pane>
        </el-tabs>
      </section>

      <div v-if="panelMounted" class="create-panel-slot">
        <aside class="create-panel" data-testid="task-create-panel">
          <div class="create-panel__head">
            <strong>新建待办</strong>
            <button
              class="create-panel__close"
              type="button"
              aria-label="关闭"
              @click="createOpen = false"
            >
              <el-icon :size="16"><Close /></el-icon>
            </button>
          </div>

          <div class="create-panel__section">
            <span class="create-panel__section-label">基础信息</span>
          </div>

          <div class="create-panel__field">
            <label>标题</label>
            <el-input
              v-model="createForm.title"
              placeholder="留空则为「未命名待办」"
              maxlength="100"
              show-word-count
            />
          </div>

          <div class="create-panel__field">
            <label>关联销售机会</label>
            <el-autocomplete
              v-model="createForm.opportunityLabel"
              :fetch-suggestions="searchOpportunity"
              placeholder="搜索销售机会或机构"
              style="width: 100%"
              @select="onPickOpportunity"
            />
          </div>

          <div class="create-panel__field">
            <label>截止时间</label>
            <el-date-picker
              v-model="createForm.dueAt"
              type="datetime"
              placeholder="留空则默认为当前时间"
              format="YYYY-MM-DD HH:mm"
              value-format="YYYY-MM-DDTHH:mm:ss"
              style="width: 100%"
            />
          </div>

          <div class="create-panel__field">
            <label>优先级（默认普通）</label>
            <div class="seg">
              <button
                v-for="(label, key) in TASK_PRIORITY_LABELS"
                :key="key"
                type="button"
                class="seg__item"
                :class="{ 'seg__item--active': createForm.priority === key }"
                @click="createForm.priority = String(key)"
              >
                {{ label }}
              </button>
            </div>
          </div>

          <div class="panel-note">
            <p class="panel-note__title">
              <el-icon><InfoFilled /></el-icon> 子待办说明
            </p>
            <p class="panel-note__body">
              可在创建后继续添加多个子待办。子待办将自动显示在父待办下方，便于跟踪执行进度。
            </p>
          </div>

          <div class="create-panel__foot">
            <el-button @click="createOpen = false">取消</el-button>
            <el-button type="primary" data-testid="task-create-save" @click="onCreateTask"
              >创建</el-button
            >
          </div>
        </aside>
      </div>
    </div>

    <el-dialog v-model="subtaskOpen" title="添加子待办" width="480px" append-to-body>
      <p v-if="subtaskParent" class="hint">上级：{{ subtaskParent.title }}</p>
      <el-form label-position="top">
        <el-form-item label="子待办标题">
          <el-input v-model="subtaskForm.title" placeholder="可空" />
        </el-form-item>
        <el-form-item label="截止时间">
          <el-date-picker
            v-model="subtaskForm.dueAt"
            type="datetime"
            placeholder="可空，默认 7 天后"
            format="YYYY-MM-DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm:ss"
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="subtaskOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreateSubtask">创建</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.workbench-page {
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
  font-size: 24px;
  font-weight: 650;
  letter-spacing: -0.03em;
}

.page-head p {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.stat-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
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
  gap: 14px;
  padding: 14px 18px;
  border: 0;
  border-right: 1px solid var(--rd-line);
  border-radius: 0;
  background: transparent;
}

.stat-card:last-child {
  border-right: 0;
}

.stat-card:first-child {
  box-shadow: inset 3px 0 0 var(--rd-accent);
}

.stat-card:first-child .stat-card__value {
  color: var(--rd-accent-strong);
}

.stat-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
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
  font-size: 13px;
}

.stat-card__value {
  font-size: 24px;
  font-weight: 700;
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.stat-card__delta {
  color: var(--rd-muted);
  font-size: 12px;
}

.stat-card__delta em {
  font-style: normal;
  font-family: var(--rd-mono);
}

.stat-card__delta em.up {
  color: var(--rd-alert, #f53f3f);
}

.stat-card__delta em.down {
  color: #00b42a;
}

.stat-card__delta em.flat {
  color: var(--rd-muted);
}

.work-body {
  --work-panel-width: 0px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--work-panel-width);
  column-gap: min(12px, var(--work-panel-width));
  align-items: start;
}

.table-card {
  min-width: 0;
  padding: 6px 16px 14px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.table-card__table {
  width: 100%;
  cursor: pointer;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.toolbar__search {
  width: 240px;
}

.toolbar__select {
  width: 140px;
}

.toolbar__spacer {
  flex: 1;
}

.cell-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dot--future {
  background: #165dff;
}

.dot--today {
  background: #ff7d00;
}

.dot--overdue {
  background: #f53f3f;
}

.dot--done {
  background: #c9cdd4;
}

.cell-related {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.cell-related__main {
  overflow: hidden;
  color: var(--rd-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-related__sub {
  overflow: hidden;
  color: var(--rd-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-due--overdue {
  color: #f53f3f;
  font-weight: 500;
}

.table-card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 10px;
}

.table-card__total {
  color: var(--rd-muted);
  font-size: 13px;
}

.filters {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 10px;
  flex-wrap: wrap;
}

.muted {
  color: var(--rd-muted);
  font-size: 12px;
}

.hint {
  color: var(--rd-muted);
  font-size: 13px;
  margin: 0 0 10px;
}

.feed {
  padding-left: 4px;
}

.feed__head,
.feed__head > div,
.feed__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.feed__head {
  justify-content: space-between;
}

.create-panel-slot {
  min-width: 0;
  overflow: hidden;
}

.create-panel {
  box-sizing: border-box;
  position: sticky;
  top: 12px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 380px;
  min-width: 380px;
  padding: 16px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}

.create-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.create-panel__head strong {
  font-size: 16px;
  letter-spacing: -0.02em;
}

.create-panel__close {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--rd-muted);
  cursor: pointer;
}

.create-panel__close:hover {
  background: var(--rd-void);
  color: var(--rd-ink);
}

.create-panel__section-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--rd-ink);
  font-size: 14px;
  font-weight: 600;
}

.create-panel__section-label::before {
  content: '';
  width: 3px;
  height: 14px;
  border-radius: 2px;
  background: var(--rd-accent);
}

.create-panel__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.create-panel__field label {
  color: var(--rd-ink-soft);
  font-size: 13px;
}

.create-panel__field label em {
  color: #f53f3f;
  font-style: normal;
}

.create-panel__field :deep(.el-input__word-count) {
  margin-left: 4px;
}

.seg {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
}

.seg__item {
  padding: 8px 0;
  border: 0;
  border-right: 1px solid var(--rd-line);
  background: var(--rd-paper-raised);
  color: var(--rd-ink-soft);
  font-size: 13px;
  cursor: pointer;
}

.seg__item:last-child {
  border-right: 0;
}

.seg__item:hover {
  color: var(--rd-ink);
  background: var(--rd-void);
}

.seg__item--active,
.seg__item--active:hover {
  background: var(--rd-accent);
  color: #fff;
}

.panel-note {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border: 1px solid #c6d9ff;
  border-radius: var(--rd-radius);
  background: #f0f5ff;
}

.panel-note__title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: #165dff;
  font-size: 13px;
  font-weight: 600;
}

.panel-note__body {
  margin: 0;
  color: var(--rd-ink-soft);
  font-size: 12px;
  line-height: 1.6;
}

.create-panel__foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid var(--rd-line);
}

:deep(.row-highlight) {
  background: rgba(22, 93, 255, 0.08) !important;
}

:deep(.row-highlight.el-timeline-item) {
  background: rgba(22, 93, 255, 0.06);
  border-radius: var(--rd-radius-md);
  padding: 4px 8px;
}

@media (max-width: 1100px) {
  .work-body {
    grid-template-columns: minmax(0, 1fr);
  }

  .create-panel-slot {
    overflow: visible;
  }

  .create-panel {
    position: static;
    width: 100%;
    min-width: 0;
  }

  .stat-cards {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .stat-card {
    align-items: flex-start;
    padding: 12px;
  }

  .stat-card__icon {
    display: none;
  }

  .stat-card__label {
    font-size: 11px;
  }

  .stat-card__value {
    font-size: 20px;
  }

  .toolbar__search,
  .toolbar__select {
    width: 100%;
  }
}

:deep(.el-table__row.row-highlight td) {
  background-color: var(--el-color-primary-light-9) !important;
}

.feed :deep(.el-timeline-item.row-highlight) {
  background-color: var(--el-color-primary-light-9);
  border-radius: 6px;
  padding: 8px 12px;
}
</style>
