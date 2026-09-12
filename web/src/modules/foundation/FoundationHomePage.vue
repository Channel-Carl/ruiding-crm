<script setup lang="ts">
import { computed } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { getDashboardSummary } from '../../api/dashboard';
import { listActivities, listTasks } from '../../api/work';
import { ApiClientError } from '../../api/client';
import { formatApiError, isForbiddenApiError } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import HomeMetricStrip from './home/HomeMetricStrip.vue';
import HomeTodoPanel from './home/HomeTodoPanel.vue';
import HomeFunnelPanel from './home/HomeFunnelPanel.vue';
import HomeMapPanel from './home/HomeMapPanel.vue';
import HomeFeedPanel from './home/HomeFeedPanel.vue';
import HomeWarrantyPanel from './home/HomeWarrantyPanel.vue';
import HomePaymentPanel from './home/HomePaymentPanel.vue';
import MotionReveal from '../../components/MotionReveal.vue';

const auth = useAuthStore();
const canDashboard = computed(() => auth.canView('dashboard'));
const canWork = computed(() => auth.canView('work'));
const canOpportunity = computed(() => auth.canView('opportunity') || auth.canView('research'));
const canCustomerMap = computed(() => auth.canView('customer_map'));
const canPayment = computed(() => auth.canView('payment'));
const canAsset = computed(() => auth.canView('asset'));

const displayName = computed(() => auth.account?.displayName ?? '');
const queryClient = useQueryClient();

if (canWork.value) {
  void queryClient.prefetchQuery({
    queryKey: ['home', 'tasks', 'today'],
    queryFn: () => listTasks({ page: 1, pageSize: 8, status: 'pending', today: 'true' }),
  });
  void queryClient.prefetchQuery({
    queryKey: ['home', 'feed'],
    queryFn: () => listActivities({ page: 1, pageSize: 6, sort: 'occurredAt' }),
  });
}

const greeting = computed(() => {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了';
  if (hour < 12) return '早上好';
  if (hour < 18) return '下午好';
  return '晚上好';
});

const {
  data: summary,
  isPending: summaryPending,
  isError: summaryError,
  error: summaryErr,
} = useQuery({
  queryKey: ['dashboard', 'summary'],
  queryFn: () => getDashboardSummary(),
  enabled: canDashboard,
});

const showSummaryLoadError = computed(() => {
  const error = summaryErr.value;
  return summaryError.value && !isForbiddenApiError(error);
});

const summaryForbidden = computed(() => isForbiddenApiError(summaryErr.value));

const errorTitle = computed(() => {
  const error = summaryErr.value;
  if (error instanceof ApiClientError) {
    return formatApiError(error, '无法读取首页数据');
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '无法读取首页数据';
});
</script>

<template>
  <div class="home">
    <el-alert
      v-if="showSummaryLoadError"
      type="error"
      :closable="false"
      show-icon
      :title="errorTitle"
    />

    <header class="greet">
      <h1 class="greet-title">{{ greeting }}，{{ displayName }}</h1>
      <p class="greet-sub">聚焦重点机构与科研方向，推动科研设备合作落地</p>
    </header>

    <template v-if="canDashboard">
      <el-alert
        v-if="summary?.partial"
        type="warning"
        :closable="false"
        show-icon
        title="部分指标加载失败，其余数据仍可使用"
        class="partial-alert"
      />

      <MotionReveal :content-key="summaryPending ? 'loading' : 'ready'">
        <el-skeleton v-if="summaryPending" :rows="8" animated />

        <template v-else-if="summary">
          <HomeMetricStrip :widgets="summary.widgets" />

          <div class="home-row home-row--primary">
            <HomeFunnelPanel v-if="canOpportunity" :stages="summary.funnel ?? []" />
            <HomeTodoPanel
              v-if="canWork"
              :today-count="summary.widgets.myTasksToday?.count ?? 0"
              :overdue-count="summary.widgets.myTasksOverdue?.count ?? 0"
            />
          </div>

          <div class="home-row home-row--geography">
            <HomeMapPanel
              v-if="canCustomerMap"
              :provinces="summary.provinces ?? []"
              :ranking="summary.keyOrganizationRanking ?? []"
            />
            <HomeFeedPanel v-if="canWork" />
          </div>

          <div class="home-row home-row--closing">
            <HomeWarrantyPanel v-if="canAsset" :items="summary.warrantyPreview ?? []" />
            <HomePaymentPanel v-if="canPayment" :items="summary.paymentPreview ?? []" />
          </div>
        </template>

        <el-empty v-else-if="summaryForbidden" description="暂无" />
      </MotionReveal>
    </template>

    <el-empty v-else description="暂无" />

    <footer class="home-footer">© 2026 瑞顶科研仪器 版权所有</footer>
  </div>
</template>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.greet {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding: 2px 4px 0;
}

.greet-title {
  margin: 0;
  font-size: 24px;
  font-weight: 650;
  letter-spacing: -0.02em;
}

.greet-sub {
  margin: 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.partial-alert {
  margin: 0;
}

.home-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0;
  align-items: stretch;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.home-row--primary {
  grid-template-columns: minmax(0, 1.15fr) minmax(360px, 0.85fr);
}

.home-row--geography {
  grid-template-columns: minmax(0, 1.3fr) minmax(340px, 0.7fr);
}

.home-row--closing {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.home-row--primary :deep(.panel) {
  min-height: 292px;
}

.home-row--geography :deep(.panel) {
  min-height: 304px;
}

.home-row--closing :deep(.panel) {
  min-height: 220px;
}

.home-row :deep(.panel) {
  padding: 20px 22px;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.home-row :deep(.panel-head h2) {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.home-row :deep(.panel-head .el-button.is-link) {
  font-weight: 600;
}

.home-row :deep(.el-empty) {
  flex: 1;
  min-height: 140px;
}

.home-row :deep(.panel + .panel) {
  border-left: 1px solid var(--rd-line);
}

.quality-line {
  display: inline-flex;
  align-items: center;
  align-self: center;
  padding: 10px 12px;
  border: 1px dashed var(--rd-line);
  border-radius: var(--rd-radius);
  color: var(--rd-ink-soft);
  font-size: 13px;
  text-decoration: none;
}

.quality-line:hover {
  color: var(--rd-accent);
  border-color: color-mix(in srgb, var(--rd-accent) 35%, var(--rd-line));
}

.home-footer {
  margin-top: 8px;
  color: var(--rd-muted);
  font-size: 12px;
  text-align: center;
}

@media (max-width: 960px) {
  .home-row,
  .home-row--primary,
  .home-row--geography,
  .home-row--closing {
    grid-template-columns: 1fr;
  }

  .home-row :deep(.panel + .panel) {
    border-top: 1px solid var(--rd-line);
    border-left: 0;
  }
}

@media (max-width: 640px) {
  .home {
    gap: 12px;
  }

  .home-row--primary :deep(.panel),
  .home-row--geography :deep(.panel),
  .home-row--closing :deep(.panel) {
    min-height: 0;
    padding: 16px;
  }

  .greet-title {
    font-size: 22px;
  }
}
</style>
