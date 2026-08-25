<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { TaskPublic } from '@ruiding/shared';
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

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('work'));

const tab = computed(() => String(route.query.tab ?? 'tasks'));
const overdueFilter = computed(() => route.query.overdue === 'true');
const mineFilter = computed(() => route.query.mine !== 'false');
const page = computed(() => Number(route.query.page ?? '1') || 1);

const tasks = ref<TaskPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const activities = ref<Awaited<ReturnType<typeof listActivities>>['items']>([]);
const activityTotal = ref(0);

function setQuery(next: Record<string, string | number | undefined>) {
  const query = { ...route.query, ...next };
  for (const [key, value] of Object.entries(query)) {
    if (value === '' || value === undefined) delete query[key];
  }
  void router.replace({ query });
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    if (tab.value === 'tasks') {
      const data = await listTasks({
        mine: mineFilter.value || undefined,
        overdue: overdueFilter.value || undefined,
        page: page.value,
        pageSize: 20,
      });
      tasks.value = data.items;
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
    ElMessage.success('已重开');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

const newTask = ref({ title: '', opportunityId: '', dueAt: '' });
const quickFeed = ref({ opportunityId: '', subject: '', content: '', meaningful: false, taskTitle: '', taskDueAt: '' });

async function onQuickFeed() {
  try {
    await createActivity({
      type: 'demo',
      occurredAt: new Date().toISOString(),
      opportunityId: quickFeed.value.opportunityId ? Number(quickFeed.value.opportunityId) : undefined,
      subject: quickFeed.value.subject,
      content: quickFeed.value.content,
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
    quickFeed.value = { opportunityId: '', subject: '', content: '', meaningful: false, taskTitle: '', taskDueAt: '' };
    ElMessage.success('跟进已记录');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '记录失败');
  }
}

async function onCreateTask() {
  try {
    await createTask({
      title: newTask.value.title,
      dueAt: new Date(newTask.value.dueAt).toISOString(),
      opportunityId: newTask.value.opportunityId
        ? Number(newTask.value.opportunityId)
        : undefined,
    });
    newTask.value = { title: '', opportunityId: '', dueAt: '' };
    ElMessage.success('待办已创建');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '创建失败');
  }
}
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>跟进与待办</span>
      </div>
    </template>
    <el-tabs :model-value="tab" @tab-change="setQuery({ tab: $event, page: 1 })">
      <el-tab-pane label="我的待办" name="tasks">
        <div class="filters">
          <el-checkbox :model-value="mineFilter" @update:model-value="setQuery({ mine: $event ? undefined : 'false', page: 1 })">只看我的</el-checkbox>
          <el-checkbox :model-value="overdueFilter" @update:model-value="setQuery({ overdue: $event ? 'true' : undefined, page: 1 })">只看逾期</el-checkbox>
        </div>
        <div v-if="canEdit" class="filters">
          <el-input v-model="newTask.title" placeholder="新待办标题" style="width:220px" />
          <el-input v-model="newTask.opportunityId" placeholder="商机ID（可空）" style="width:140px" />
          <el-input v-model="newTask.dueAt" placeholder="截止 YYYY-MM-DDTHH:mmZ" style="width:230px" />
          <el-button type="primary" @click="onCreateTask">创建</el-button>
        </div>
        <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
        <el-skeleton v-if="loading" :rows="4" animated />
        <el-empty v-else-if="tasks.length === 0" description="没有待办" />
        <el-table v-else :data="tasks" size="small">
          <el-table-column prop="title" label="标题" min-width="200" />
          <el-table-column prop="dueAt" label="截止" width="180" />
          <el-table-column prop="priority" label="优先级" width="90" />
          <el-table-column prop="status" label="状态" width="100" />
          <el-table-column v-if="canEdit" label="操作" width="170">
            <template #default="{ row }">
              <el-button v-if="row.status === 'pending'" size="small" type="success" link @click="onComplete(row)">完成</el-button>
              <el-button v-if="row.status === 'pending'" size="small" type="warning" link @click="onCancel(row)">取消</el-button>
              <el-button v-if="row.status !== 'pending'" size="small" link @click="onReopen(row)">重开</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
      <el-tab-pane label="公司跟进流" name="activities">
        <div v-if="canEdit" class="filters">
          <el-input v-model="quickFeed.opportunityId" placeholder="商机ID" style="width:110px" />
          <el-input v-model="quickFeed.subject" placeholder="主题" style="width:180px" data-testid="feed-subject" />
          <el-input v-model="quickFeed.content" placeholder="原始记录" style="width:220px" data-testid="feed-content" />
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
            <span class="muted">（{{ item.type }}{{ item.isMeaningfulProgress ? '·有效推进' : '' }}）</span>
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
  </el-card>
</template>

<style scoped>
.header-row {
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
.feed {
  padding-left: 4px;
}
</style>
