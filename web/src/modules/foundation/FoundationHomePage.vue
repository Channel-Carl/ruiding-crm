<script setup lang="ts">
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { getDashboardSummary } from '../../api/dashboard';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import HomeMetricStrip from './home/HomeMetricStrip.vue';
import HomeTodoPanel from './home/HomeTodoPanel.vue';
import HomeFunnelPanel from './home/HomeFunnelPanel.vue';
import HomeMapPanel from './home/HomeMapPanel.vue';
import HomeFeedPanel from './home/HomeFeedPanel.vue';
import HomeWarrantyPanel from './home/HomeWarrantyPanel.vue';
import HomePaymentPanel from './home/HomePaymentPanel.vue';

const auth = useAuthStore();
const canDashboard = computed(() => auth.canView('dashboard'));
const canWork = computed(() => auth.canView('work'));
const canOpportunity = computed(() => auth.canView('opportunity') || auth.canView('research'));
const canCustomerMap = computed(() => auth.canView('customer_map'));
const canContract = computed(() => auth.canView('contract'));
const canAsset = computed(() => auth.canView('asset'));

const displayName = computed(() => auth.account?.displayName ?? '');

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

const errorTitle = computed(() => {
  const error = summaryErr.value;
  if (error instanceof ApiClientError) {
    return error.envelope.error.message;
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
      v-if="summaryError"
      type="error"
      :closable="false"
      show-icon
      :title="errorTitle"
    />

    <el-alert
      v-if="!canDashboard"
      type="info"
      :closable="false"
      title="当前账号没有经营看板查看权限"
    />

    <template v-else>
      <header class="greet">
        <h1 class="greet-title">{{ greeting }}，{{ displayName }}</h1>
        <p class="greet-sub">聚焦重点机构与科研方向，推动科研设备合作落地</p>
      </header>

      <el-alert
        v-if="summary?.partial"
        type="warning"
        :closable="false"
        show-icon
        title="部分指标加载失败，其余数据仍可使用"
        class="partial-alert"
      />

      <el-skeleton v-if="summaryPending" :rows="8" animated />

      <template v-else-if="summary">
        <HomeMetricStrip :widgets="summary.widgets" />

        <div class="home-row">
          <HomeFunnelPanel v-if="canOpportunity" :stages="summary.funnel ?? []" />
          <HomeTodoPanel v-if="canWork" />
        </div>

        <div class="home-row">
          <HomeMapPanel
            v-if="canOpportunity && canCustomerMap"
            :provinces="summary.provinces ?? []"
            :ranking="summary.keyOrganizationRanking ?? []"
          />
          <HomeFeedPanel v-if="canWork" />
        </div>

        <div class="home-row">
          <HomeWarrantyPanel v-if="canAsset" :items="summary.warrantyPreview ?? []" />
          <HomePaymentPanel v-if="canContract" :items="summary.paymentPreview ?? []" />
        </div>
      </template>

      <footer class="home-footer">© 2026 瑞顶科研仪器 版权所有</footer>
    </template>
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
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  padding: 2px 4px 0;
}

.greet-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.greet-sub {
  margin: 6px 0 0;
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
}

.home-row :deep(.panel) {
  border: 0;
  border-radius: 0;
  box-shadow: none;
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
  .home-row {
    grid-template-columns: 1fr;
  }

  .home-row :deep(.panel + .panel) {
    border-top: 1px solid var(--rd-line);
    border-left: 0;
  }
}
</style>
