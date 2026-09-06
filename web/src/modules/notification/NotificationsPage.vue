<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { NotificationPublic } from '@ruiding/shared';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
} from '../../api/notification';
import { getTask } from '../../api/work';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();

const items = ref<NotificationPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);

const unreadOnly = computed(() => route.query.unreadOnly === 'true');
const typeFilter = computed(() => String(route.query.type ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);

const TYPE_LABELS: Record<string, string> = {
  warranty_expiry: '保修到期',
  payment_overdue: '回款逾期',
  task_due: '待办到期',
  opportunity_stale: '商机停滞',
  opportunity_no_next_action: '缺少下一步',
  service_schedule: '售后预约',
  system: '系统',
};

function setQuery(next: Record<string, string | number | undefined>) {
  const merged = { ...route.query, ...next };
  for (const [key, value] of Object.entries(merged)) {
    if (value === '' || value === undefined) delete merged[key];
  }
  void router.replace({ query: merged });
}

function entityLink(item: NotificationPublic): string | null {
  if (!item.entityId) return null;
  switch (item.entityType) {
    case 'asset':
      return `/assets/${item.entityId}`;
    case 'service_case':
      return `/service-cases/${item.entityId}`;
    case 'opportunity':
      return null;
    case 'task':
      return '/workbench?tab=tasks';
    case 'payment_installment':
      return '/payments';
    default:
      return null;
  }
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const data = await listNotifications({
      unreadOnly: unreadOnly.value || undefined,
      type: typeFilter.value || undefined,
      page: page.value,
      pageSize: 20,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载通知');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch([unreadOnly, typeFilter, page], load);

async function onMarkRead(item: NotificationPublic) {
  try {
    await markNotificationRead(item.id);
    await load();
  } catch (error) {
    errorMessage.value =
      formatApiError(error, '操作失败');
  }
}

async function onMarkUnread(item: NotificationPublic) {
  try {
    await markNotificationUnread(item.id);
    await load();
  } catch (error) {
    errorMessage.value =
      formatApiError(error, '操作失败');
  }
}

async function onReadAll() {
  try {
    await markAllNotificationsRead();
    await load();
  } catch (error) {
    errorMessage.value =
      formatApiError(error, '操作失败');
  }
}

async function goToEntity(item: NotificationPublic) {
  if (!item.entityId) return;
  if (item.entityType === 'task') {
    try {
      const task = await getTask(item.entityId);
      if (task.opportunityId) {
        void router.push(`/opportunities/${task.opportunityId}`);
        return;
      }
      if (task.serviceCaseId) {
        void router.push(`/service-cases/${task.serviceCaseId}`);
        return;
      }
    } catch {
      /* fall through */
    }
    void router.push('/workbench?tab=tasks');
    return;
  }
  if (item.entityType === 'opportunity') {
    void router.push(`/opportunities/${item.entityId}`);
    return;
  }
  const link = entityLink(item);
  if (link) void router.push(link);
}
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>通知中心</span>
        <el-button type="primary" link @click="onReadAll">全部标为已读</el-button>
      </div>
    </template>
    <div class="filters">
      <el-checkbox
        :model-value="unreadOnly"
        @update:model-value="setQuery({ unreadOnly: $event ? 'true' : '', page: 1 })"
      >
        仅未读
      </el-checkbox>
      <el-select
        :model-value="typeFilter"
        placeholder="类型"
        clearable
        @update:model-value="setQuery({ type: $event ?? '', page: 1 })"
      >
        <el-option v-for="(label, key) in TYPE_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}`">
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty
      v-else-if="items.length === 0"
      :description="contentEmptyDescription(forbiddenEmpty, '暂无通知')"
    />
    <el-table v-else :data="items">
      <el-table-column label="状态" width="70">
        <template #default="{ row }">
          <el-tag :type="row.readAt ? 'info' : 'warning'" size="small">
            {{ row.readAt ? '已读' : '未读' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="类型" width="120">
        <template #default="{ row }">{{ TYPE_LABELS[row.type] ?? row.type }}</template>
      </el-table-column>
      <el-table-column prop="title" label="标题" min-width="180" />
      <el-table-column prop="message" label="内容" min-width="240" show-overflow-tooltip />
      <el-table-column prop="remindAt" label="提醒时间" width="170" />
      <el-table-column label="操作" width="200" fixed="right">
        <template #default="{ row }">
          <el-button v-if="entityLink(row)" link type="primary" @click="goToEntity(row)">
            查看
          </el-button>
          <el-button v-if="!row.readAt" link @click="onMarkRead(row)">标为已读</el-button>
          <el-button v-else link @click="onMarkUnread(row)">标为未读</el-button>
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
    </MotionReveal>
  </el-card>
</template>

<style scoped>
.header-row,
.filters {
  display: flex;
  gap: 12px;
  align-items: center;
}
.header-row {
  justify-content: space-between;
}
.filters {
  margin-bottom: 12px;
}
</style>
