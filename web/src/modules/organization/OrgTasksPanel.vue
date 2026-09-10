<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import type { TaskListItem, TaskPublic } from '@ruiding/shared';
import { completeTask, listTasks } from '../../api/work';
import { listAccountOptions, type AccountOption } from '../../api/auth';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';

const props = defineProps<{ orgId: number }>();
const emit = defineEmits<{ (e: 'changed'): void }>();
const router = useRouter();
const auth = useAuthStore();
const canComplete = computed(() => auth.canEdit('work'));
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const items = ref<TaskListItem[]>([]);
const total = ref(0);
const accounts = ref<AccountOption[]>([]);

async function load() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const data = await listTasks({
      organizationUnitId: props.orgId,
      status: 'pending',
      rootsOnly: true,
      pageSize: 5,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载待跟进事项');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
  } finally {
    loading.value = false;
  }
}

async function loadAccounts() {
  try {
    accounts.value = await listAccountOptions();
  } catch {
    accounts.value = [];
  }
}

watch(() => props.orgId, load, { immediate: true });
loadAccounts();

function assigneeName(id: number): string {
  return accounts.value.find((item) => item.id === id)?.displayName ?? '';
}

function target(task: TaskPublic): string | null {
  if (task.opportunityId) return `/opportunities/${task.opportunityId}`;
  if (task.serviceCaseId) return `/service-cases/${task.serviceCaseId}`;
  if (task.contactId) return `/contacts?contactId=${task.contactId}`;
  if (task.organizationUnitId) return `/customer-map?id=${task.organizationUnitId}`;
  return null;
}

function openTask(task: TaskPublic) {
  const targetPath = target(task);
  if (targetPath) void router.push(targetPath);
  else ElMessage.info('该待办未关联业务对象');
}

function isOverdue(task: TaskPublic): boolean {
  return task.status === 'pending' && task.dueAt < new Date().toISOString();
}

function taskCategory(task: TaskPublic): { label: string; className: string } | null {
  if (task.opportunityId) return { label: '商机', className: 'tag-opportunity' };
  if (task.serviceCaseId) return { label: '售后', className: 'tag-service' };
  if (task.contactId) return { label: '跟进', className: 'tag-work' };
  return null;
}

function formatDueShort(value: string): string {
  return value.slice(5, 10).replace('-', '/');
}

async function onComplete(task: TaskPublic) {
  try {
    await completeTask(task.id, task.rowVersion);
    ElMessage.success('已完成');
    await load();
    emit('changed');
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}
</script>

<template>
  <section class="panel-card" aria-label="待跟进事项">
    <div class="panel-head">
      <h3>待跟进事项</h3>
    </div>
    <el-skeleton v-if="loading" :rows="3" animated />
    <el-alert v-else-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <p v-else-if="forbiddenEmpty" class="panel-empty">暂无</p>
    <p v-else-if="items.length === 0" class="panel-empty">暂无待跟进事项</p>
    <ul v-else class="task-list">
      <li v-for="task in items" :key="task.id">
        <div class="task-row">
          <span class="task-check" aria-hidden="true"></span>
          <el-button link class="task-title" @click="openTask(task)">{{ task.title }}</el-button>
          <span v-if="taskCategory(task)" class="task-category" :class="taskCategory(task)!.className">{{ taskCategory(task)!.label }}</span>
          <el-button
            v-if="canComplete"
            link
            type="success"
            class="task-done"
            @click="onComplete(task)"
          >
            完成
          </el-button>
        </div>
        <small :class="{ 'task-overdue': isOverdue(task) }">
          {{ formatDueShort(task.dueAt) }} 截止<template v-if="assigneeName(task.assigneeAccountId)"> · {{ assigneeName(task.assigneeAccountId) }}</template>
        </small>
      </li>
    </ul>
    <div class="panel-actions">
      <el-button class="panel-action" size="small" plain @click="router.push('/workbench')">查看全部</el-button>
      <el-button class="panel-action" size="small" type="primary" @click="router.push('/workbench')">新建待办</el-button>
    </div>
    <span v-if="total > items.length" class="panel-foot">共 {{ total }} 条待跟进</span>
  </section>
</template>

<style scoped>
.panel-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: #fff;
  min-width: 0;
  min-height: 200px;
}

.panel-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.panel-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.panel-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: auto;
  padding-top: 4px;
}

.panel-action {
  width: 100%;
  margin-left: 0;
}

.panel-action.el-button + .el-button {
  margin-left: 0;
}

.panel-empty {
  margin: 0;
  padding: 2px 0 4px;
  color: var(--rd-muted);
  font-size: 12px;
}

.panel-foot {
  color: var(--rd-muted);
  font-size: 11px;
}

.task-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.task-list li {
  min-width: 0;
  padding: 3px 0;
}

.task-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.task-check {
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  border: 1.5px solid var(--rd-line);
  border-radius: 3px;
  background: #fff;
}

.task-category {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10px;
  line-height: 18px;
}

.task-category.tag-work {
  background: color-mix(in srgb, #1a7f37 10%, #fff);
  color: #1a7f37;
}

.task-category.tag-opportunity {
  background: color-mix(in srgb, #1f6feb 10%, #fff);
  color: #1f6feb;
}

.task-category.tag-service {
  background: color-mix(in srgb, #d93025 10%, #fff);
  color: #d93025;
}
.task-done {
  flex-shrink: 0;
  height: auto;
}

.task-title {
  flex: 1;
  min-width: 0;
  height: auto;
  justify-content: flex-start;
  padding: 1px 0;
  color: var(--rd-ink);
  font-size: 13px;
  text-align: left;
  white-space: normal;
}

.task-title:hover {
  color: var(--rd-accent-strong);
}

.task-list small {
  display: block;
  margin: 0 0 1px 20px;
  color: var(--rd-muted);
  font-family: var(--rd-mono);
  font-size: 11px;
}

.task-overdue {
  color: #d93025;
}
</style>
