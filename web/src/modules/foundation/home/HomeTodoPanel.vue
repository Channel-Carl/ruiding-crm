<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import type { TaskListItem } from '@ruiding/shared';
import { TASK_PRIORITY_LABELS, labelOf } from '@ruiding/shared';
import { listTasks } from '../../../api/work';
import { formatBeijingDateTime } from '../../../lib/beijing-time';
import MotionReveal from '../../../components/MotionReveal.vue';

const router = useRouter();
const tab = ref<'today' | 'overdue'>('today');
const props = defineProps<{
  todayCount: number;
  overdueCount: number;
}>();

function taskQuery(tabValue: 'today' | 'overdue') {
  return () =>
    listTasks({
      page: 1,
      pageSize: 8,
      status: 'pending',
      today: tabValue === 'today' ? 'true' : undefined,
      overdue: tabValue === 'overdue' ? 'true' : undefined,
    });
}

const today = useQuery({
  queryKey: ['home', 'tasks', 'today'],
  queryFn: taskQuery('today'),
});

const overdue = useQuery({
  queryKey: ['home', 'tasks', 'overdue'],
  queryFn: taskQuery('overdue'),
  enabled: computed(() => tab.value === 'overdue'),
});

const active = computed(() => (tab.value === 'today' ? today : overdue));
const tasks = computed(() => active.value.data.value?.items ?? []);
const todayCount = computed(() => today.data.value?.total ?? props.todayCount);
const overdueCount = computed(() => overdue.data.value?.total ?? props.overdueCount);

const PRIORITY_TAG: Record<string, 'danger' | 'warning' | 'primary' | 'info'> = {
  urgent: 'danger',
  high: 'warning',
  normal: 'primary',
  low: 'info',
};

function formatDue(value: string): string {
  const compact = formatBeijingDateTime(value, 'minute');
  if (tab.value === 'today') {
    return compact.slice(11, 16);
  }
  return compact.slice(5, 16);
}

function switchTab(next: 'today' | 'overdue') {
  tab.value = next;
}

function openTask(task: TaskListItem) {
  if (task.opportunityId) {
    void router.push(`/opportunities/${task.opportunityId}`);
    return;
  }
  void router.push(
    `/workbench?tab=tasks&${tab.value === 'overdue' ? 'overdue=true' : 'today=true'}`,
  );
}

function openAll() {
  void router.push(
    `/workbench?tab=tasks${tab.value === 'overdue' ? '&overdue=true' : '&today=true'}`,
  );
}
</script>

<template>
  <section class="panel">
    <header class="panel-head">
      <nav class="tabs" aria-label="待办分类">
        <button
          type="button"
          class="tab"
          :class="{ active: tab === 'today' }"
          @click="switchTab('today')"
        >
          今日待办 <span class="tab-count">({{ todayCount }})</span>
        </button>
        <button
          type="button"
          class="tab"
          :class="{ active: tab === 'overdue' }"
          @click="switchTab('overdue')"
        >
          逾期待办 <span class="tab-count">({{ overdueCount }})</span>
        </button>
      </nav>
      <el-button link type="primary" @click="openAll">查看全部</el-button>
    </header>

    <MotionReveal :content-key="`${tab}-${active.isPending.value ? 'p' : tasks.length}`">
      <el-skeleton v-if="active.isPending.value" :rows="4" animated />
      <el-alert
        v-else-if="active.isError.value"
        type="error"
        :closable="false"
        show-icon
        title="待办加载失败"
      />
      <el-empty
        v-else-if="!tasks.length"
        :description="tab === 'today' ? '今日暂无待办' : '暂无逾期待办'"
      />
      <ul v-else class="task-list">
        <li v-for="task in tasks" :key="task.id">
          <button type="button" class="task-row" @click="openTask(task)">
            <time>{{ formatDue(task.dueAt) }}</time>
            <span class="task-title">{{ task.title }}</span>
            <el-tag size="small" effect="light" round :type="PRIORITY_TAG[task.priority] ?? 'info'">
              {{ labelOf(TASK_PRIORITY_LABELS, task.priority) }}
            </el-tag>
          </button>
        </li>
      </ul>
    </MotionReveal>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  padding: 18px 20px;
  border: 1px solid var(--rd-line);
  border-radius: 12px;
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--rd-line);
}

.tabs {
  display: flex;
  gap: 18px;
}

.tab {
  padding: 4px 2px 10px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--rd-ink-soft);
  cursor: pointer;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
}

.tab:hover {
  color: var(--rd-ink);
}

.tab.active {
  border-bottom-color: var(--rd-accent);
  color: var(--rd-ink);
  font-weight: 600;
}

.tab-count {
  color: var(--rd-muted);
  font-size: 12px;
}

.tab.active .tab-count {
  color: var(--rd-accent);
}

.task-list {
  flex: 1;
  margin: 0;
  padding: 0;
  list-style: none;
}

.task-row {
  display: grid;
  grid-template-columns: 92px 1fr auto;
  gap: 12px;
  align-items: center;
  width: 100%;
  padding: 11px 4px;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 55%, transparent);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.task-list li:last-child .task-row {
  border-bottom: 0;
}

.task-row:hover .task-title {
  color: var(--rd-accent);
}

.task-row time {
  color: var(--rd-muted);
  font-size: 12px;
  font-family: var(--rd-mono);
}

.task-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}
</style>
