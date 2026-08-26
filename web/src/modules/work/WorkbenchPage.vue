<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { TaskListItem, TaskPublic } from '@ruiding/shared';
import { ACTIVITY_TYPE_LABELS, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, labelOf } from '@ruiding/shared';
import { listOpps } from '../../api/opportunity';
import {
  cancelTask,
  completeTask,
  createActivity,
  createTask,
  listActivities,
  listTasks,
  reopenTask,
} from '../../api/work';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

type TaskTreeRow = TaskPublic & { children?: TaskTreeRow[] };

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('work'));

const tab = computed(() => String(route.query.tab ?? 'tasks'));
const overdueFilter = computed(() => route.query.overdue === 'true');
const mineFilter = computed(() => route.query.mine === 'true');
const page = computed(() => Number(route.query.page ?? '1') || 1);

const tasks = ref<TaskListItem[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const activities = ref<Awaited<ReturnType<typeof listActivities>>['items']>([]);
const activityTotal = ref(0);

const createOpen = ref(false);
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

function defaultDueInput(days = 7): string {
  const date = new Date(Date.now() + days * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseDueInput(value: string): string {
  return new Date(value).toISOString();
}

function formatDue(value: string): string {
  return value.replace('T', ' ').slice(0, 16);
}

/** 6E: search opportunities by title/organization instead of typing raw ids. */
async function searchOpportunity(query: string, cb: (items: Array<{ value: string; id: number }>) => void) {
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

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    if (tab.value === 'tasks') {
      const data = await listTasks({
        mine: mineFilter.value ? true : undefined,
        overdue: overdueFilter.value || undefined,
        rootsOnly: true,
        page: page.value,
        pageSize: 20,
      });
      tasks.value = data.items as TaskListItem[];
      total.value = data.total;
    } else {
      const data = await listActivities({ page: page.value, pageSize: 20 });
      activities.value = data.items;
      activityTotal.value = data.total;
    }
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载工作台';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch([tab, overdueFilter, mineFilter, page], load);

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
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '创建失败');
  }
}

async function onCreateSubtask() {
  if (!subtaskParent.value) return;
  try {
    await createTask({
      title: subtaskForm.value.title.trim() || undefined,
      dueAt: subtaskForm.value.dueAt
        ? parseDueInput(subtaskForm.value.dueAt)
        : undefined,
      parentTaskId: subtaskParent.value.id,
    });
    subtaskOpen.value = false;
    ElMessage.success('子待办已创建');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '创建失败');
  }
}

async function onComplete(task: TaskPublic) {
  try {
    await completeTask(task.id, task.rowVersion);
    ElMessage.success('已完成');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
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
    await load();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
    }
  }
}

async function onReopen(task: TaskPublic) {
  try {
    await reopenTask(task.id, task.rowVersion);
    ElMessage.success('已重新打开');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

const quickFeed = ref({ opportunityId: 0, opportunityLabel: '', subject: '', content: '', meaningful: false, taskTitle: '', taskDueAt: '' });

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
    quickFeed.value = { opportunityId: 0, opportunityLabel: '', subject: '', content: '', meaningful: false, taskTitle: '', taskDueAt: '' };
    ElMessage.success('跟进已记录');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '记录失败');
  }
}

function taskTarget(task: TaskPublic): string | null {
  if (task.opportunityId) return `/opportunities/${task.opportunityId}`;
  if (task.serviceCaseId) return `/service-cases/${task.serviceCaseId}`;
  if (task.contactId) return `/contacts?contactId=${task.contactId}`;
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
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>跟进与待办</span>
        <el-button v-if="canEdit && tab === 'tasks'" type="primary" @click="openCreate">新建待办</el-button>
      </div>
    </template>
    <el-tabs :model-value="tab" @tab-change="setQuery({ tab: $event, page: 1 })">
      <el-tab-pane label="待办" name="tasks">
        <div class="filters">
          <el-checkbox :model-value="mineFilter" @update:model-value="setQuery({ mine: $event ? 'true' : undefined, page: 1 })">只看我的</el-checkbox>
          <el-checkbox :model-value="overdueFilter" @update:model-value="setQuery({ overdue: $event ? 'true' : undefined, page: 1 })">只看逾期</el-checkbox>
        </div>
        <p class="hint">可手动新建待办，或在销售机会详情写跟踪记录时自动生成。顶级待办下可添加子待办。</p>
        <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
        <el-skeleton v-if="loading" :rows="4" animated />
        <el-empty v-else-if="tasks.length === 0" description="没有待办" />
        <el-table
          v-else
          :data="taskTree"
          row-key="id"
          default-expand-all
          size="small"
          :tree-props="{ children: 'children' }"
          @row-click="(row: TaskTreeRow) => openTask(row)"
        >
          <el-table-column prop="title" label="标题" min-width="220">
            <template #default="{ row }">
              <el-button v-if="taskTarget(row)" link type="primary" @click.stop="openTask(row)">{{ row.title }}</el-button>
              <span v-else>{{ row.title }}</span>
            </template>
          </el-table-column>
          <el-table-column label="截止" width="150">
            <template #default="{ row }">{{ formatDue(row.dueAt) }}</template>
          </el-table-column>
          <el-table-column label="优先级" width="90">
            <template #default="{ row }">{{ labelOf(TASK_PRIORITY_LABELS, row.priority) }}</template>
          </el-table-column>
          <el-table-column label="状态" width="100">
            <template #default="{ row }">{{ labelOf(TASK_STATUS_LABELS, row.status) }}</template>
          </el-table-column>
          <el-table-column v-if="canEdit" label="操作" width="260" @click.stop>
            <template #default="{ row }">
              <el-button v-if="taskTarget(row)" size="small" link type="primary" @click.stop="openTask(row)">打开</el-button>
              <el-button
                v-if="isRootTask(row) && row.status === 'pending'"
                size="small"
                link
                type="primary"
                @click.stop="openSubtask(row)"
              >
                子待办
              </el-button>
              <el-button v-if="row.status === 'pending'" size="small" type="success" link @click.stop="onComplete(row)">完成</el-button>
              <el-button v-if="row.status === 'pending'" size="small" type="warning" link @click.stop="onCancel(row)">取消</el-button>
              <el-button v-if="row.status !== 'pending'" size="small" link @click.stop="onReopen(row)">重新打开</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-pagination
          v-if="total > 20"
          layout="prev, pager, next"
          :total="total"
          :page-size="20"
          :current-page="page"
          @current-change="setQuery({ page: $event })"
        />
      </el-tab-pane>
      <el-tab-pane label="公司跟进记录" name="activities">
        <div v-if="canEdit" class="filters quick-feed">
          <el-autocomplete
            v-model="quickFeed.opportunityLabel"
            :fetch-suggestions="searchOpportunity"
            placeholder="搜索销售机会（可空）"
            style="width: 220px"
            @select="onPickQuickOpportunity"
          />
          <el-input v-model="quickFeed.subject" placeholder="主题" style="width:160px" data-testid="feed-subject" />
          <el-input v-model="quickFeed.content" placeholder="原始记录" style="width:200px" data-testid="feed-content" />
          <el-checkbox v-model="quickFeed.meaningful">有效推进</el-checkbox>
          <el-input v-model="quickFeed.taskTitle" placeholder="下一步待办（可空）" style="width:170px" data-testid="feed-task" />
          <el-button type="primary" data-testid="feed-save" @click="onQuickFeed">记录</el-button>
        </div>
        <el-skeleton v-if="loading" :rows="4" animated />
        <el-empty v-else-if="activities.length === 0" description="没有跟进记录" />
        <el-timeline v-else class="feed">
          <el-timeline-item
            v-for="item in activities"
            :key="item.id"
            :timestamp="item.occurredAt"
            :type="item.isMeaningfulProgress ? 'primary' : undefined"
          >
            <strong>{{ item.subject }}</strong>
            <span class="muted">（{{ labelOf(ACTIVITY_TYPE_LABELS, item.type) }}{{ item.isMeaningfulProgress ? '·有效推进' : '' }}）</span>
            <p class="muted">{{ item.content }}</p>
          </el-timeline-item>
        </el-timeline>
        <el-pagination
          v-if="activityTotal > 20"
          layout="prev, pager, next"
          :total="activityTotal"
          :page-size="20"
          :current-page="page"
          @current-change="setQuery({ page: $event })"
        />
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="createOpen" title="新建待办" width="520px">
      <el-form label-position="top">
        <el-form-item label="标题">
          <el-input v-model="createForm.title" placeholder="可空，默认「未命名待办」" />
        </el-form-item>
        <el-form-item label="关联销售机会">
          <el-autocomplete
            v-model="createForm.opportunityLabel"
            :fetch-suggestions="searchOpportunity"
            placeholder="可空，搜索销售机会或机构"
            style="width: 100%"
            @select="onPickOpportunity"
          />
        </el-form-item>
        <el-form-item label="截止时间">
          <el-input v-model="createForm.dueAt" placeholder="可空，默认 7 天后" />
        </el-form-item>
        <el-form-item label="优先级">
          <el-select v-model="createForm.priority" style="width: 100%">
            <el-option v-for="(label, key) in TASK_PRIORITY_LABELS" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreateTask">创建</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="subtaskOpen" title="添加子待办" width="480px">
      <p v-if="subtaskParent" class="hint">上级：{{ subtaskParent.title }}</p>
      <el-form label-position="top">
        <el-form-item label="子待办标题">
          <el-input v-model="subtaskForm.title" placeholder="可空" />
        </el-form-item>
        <el-form-item label="截止时间">
          <el-input v-model="subtaskForm.dueAt" placeholder="可空，默认 7 天后" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="subtaskOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreateSubtask">创建</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 0;
}
.filters {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.muted {
  color: #909399;
  font-size: 12px;
}
.hint {
  color: #606266;
  font-size: 13px;
  margin: 0 0 10px;
}
.feed {
  padding-left: 4px;
}
</style>
