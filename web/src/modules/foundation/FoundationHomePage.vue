<script setup lang="ts">
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink, useRouter } from 'vue-router';
import { getFoundationDashboard } from '../../api/foundation';
import { getDashboardSummary } from '../../api/dashboard';
import { getHealth } from '../../api/health';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const router = useRouter();
const auth = useAuthStore();
const canDashboard = computed(() => auth.canView('dashboard'));

const WIDGET_LABELS: Record<string, string> = {
  activeOpportunities: '活跃商机金额',
  activeOpportunitiesWeighted: '加权商机金额',
  wonThisMonth: '本月成交金额',
  staleOpportunities: '停滞商机',
  missingNextAction: '缺少下一步',
  overdueNextAction: '过期下一步',
  activeProjects: '活跃项目',
  activeNeeds: '活跃需求',
  keyOrganizations: '重点机构',
  relatedKeyOrganizations: '已建关系',
  coverageRate: '覆盖率 (%)',
  receivable: '应收',
  received: '实收',
  overdueReceivable: '逾期应收',
  warrantyExpiring: '即将过保设备',
  openServiceCases: '未关闭售后',
  myTasksToday: '今日待办',
  myTasksOverdue: '逾期待办',
};

const MONEY_WIDGETS = new Set([
  'activeOpportunities',
  'activeOpportunitiesWeighted',
  'wonThisMonth',
  'receivable',
  'received',
  'overdueReceivable',
]);

const {
  data: dashboard,
  isPending: dashboardPending,
  isError: dashboardError,
  error: dashboardErr,
} = useQuery({
  queryKey: ['dashboard', 'foundation'],
  queryFn: getFoundationDashboard,
  enabled: canDashboard,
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

const {
  data: health,
  isPending: healthPending,
  isError: healthError,
  error: healthErr,
} = useQuery({
  queryKey: ['health'],
  queryFn: getHealth,
});

const errorTitle = computed(() => {
  const error = dashboardErr.value ?? summaryErr.value ?? healthErr.value;
  if (error instanceof ApiClientError) {
    return error.envelope.error.message;
  }
  return error instanceof Error ? error.message : '无法读取首页数据';
});

const summaryWidgets = computed(() => {
  if (!summary.value?.widgets) return [];
  return Object.entries(summary.value.widgets)
    .filter(([key]) => !key.startsWith('_error_'))
    .map(([key, widget]) => ({ key, widget }));
});

function formatWidgetValue(key: string, value: number | null, count?: number): string {
  if (MONEY_WIDGETS.has(key) && value !== null) {
    return `¥${(value / 100).toLocaleString()}`;
  }
  if (key === 'coverageRate' && value !== null) {
    return `${value}%`;
  }
  if (value !== null) {
    return String(value);
  }
  if (count !== undefined) {
    return String(count);
  }
  return '—';
}

function toQuery(params: Record<string, string>): string {
  return Object.entries(params)
    .filter(([, value]) => value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

function drillDownRoute(key: string, drillDown?: Record<string, string>): string | null {
  if (!drillDown) return null;
  if (key.startsWith('myTasks') || drillDown.mine === 'true') {
    return `/workbench?${toQuery({ tab: 'tasks', ...drillDown })}`;
  }
  if (
    key.includes('Opportunit') ||
    drillDown.status === 'open' ||
    drillDown.status === 'won' ||
    drillDown.health === 'stale'
  ) {
    return `/opportunities?${toQuery(drillDown)}`;
  }
  if (key === 'activeProjects') {
    return `/research/projects?${toQuery(drillDown)}`;
  }
  if (key === 'activeNeeds') {
    return `/research/needs?${toQuery(drillDown)}`;
  }
  if (key.includes('Organization') || key === 'coverageRate') {
    return `/customer-map?${toQuery(drillDown)}`;
  }
  if (key === 'receivable' || key === 'received' || key === 'overdueReceivable') {
    return `/payments?status=${drillDown.status ?? 'overdue'}`;
  }
  if (key === 'warrantyExpiring' || drillDown.warrantyExpiring === 'true') {
    return '/assets?warrantyExpiring=true';
  }
  if (key === 'openServiceCases' || drillDown.openOnly === 'true') {
    return '/service-cases';
  }
  return null;
}

function onWidgetClick(key: string, drillDown?: Record<string, string>) {
  const path = drillDownRoute(key, drillDown);
  if (path) void router.push(path);
}
</script>

<template>
  <div>
    <el-alert
      v-if="dashboardError || summaryError || healthError"
      type="error"
      :closable="false"
      show-icon
      :title="errorTitle"
    />
    <el-skeleton
      v-if="(canDashboard && (dashboardPending || summaryPending)) || healthPending"
      :rows="6"
      animated
    />
    <template v-else>
      <el-card v-if="canDashboard && summary" class="block">
        <template #header>
          <div class="summary-header">
            <span>经营看板</span>
            <span class="hint">截至 {{ summary.asOf }}（{{ summary.timezone }}）</span>
          </div>
        </template>
        <el-alert
          v-if="summary.partial"
          type="warning"
          :closable="false"
          show-icon
          title="部分指标加载失败，其余数据仍可使用"
          class="partial-alert"
        />
        <el-empty v-if="!summaryWidgets.length" description="当前权限下暂无可见指标" />
        <el-row v-else :gutter="16">
          <el-col
            v-for="{ key, widget } in summaryWidgets"
            :key="key"
            :xs="24"
            :sm="12"
            :md="8"
            :lg="6"
          >
            <el-card
              shadow="hover"
              class="widget-card"
              :class="{ clickable: !!drillDownRoute(key, widget.drillDown) }"
              @click="onWidgetClick(key, widget.drillDown)"
            >
              <div class="widget-label">{{ WIDGET_LABELS[key] ?? key }}</div>
              <strong class="widget-value">
                {{ formatWidgetValue(key, widget.value, widget.count) }}
              </strong>
              <div v-if="widget.count !== undefined && widget.value !== null" class="widget-sub">
                数量 {{ widget.count }}
              </div>
            </el-card>
          </el-col>
        </el-row>
      </el-card>

      <el-row v-if="canDashboard && dashboard" :gutter="16">
        <el-col :xs="24" :md="8">
          <el-card>
            <template #header>重点机构数</template>
            <strong data-testid="metric-key-orgs">{{ dashboard.keyOrganizationCount }}</strong>
          </el-card>
        </el-col>
        <el-col :xs="24" :md="8">
          <el-card>
            <template #header>已录入联系人机构</template>
            <p class="hint">切片 1 尚无活动记录，这是临时口径，不是最终“已建立关系”。</p>
            <strong>{{ dashboard.organizationsWithContactsEntered }}</strong>
          </el-card>
        </el-col>
        <el-col :xs="24" :md="8">
          <el-card>
            <template #header>联系人总数</template>
            <strong>{{ dashboard.contactCount }}</strong>
          </el-card>
        </el-col>
      </el-row>
      <el-alert
        v-else-if="!canDashboard"
        class="block"
        type="info"
        :closable="false"
        title="当前账号没有经营看板查看权限"
      />
      <el-card class="block">
        <template #header>最近新增机构</template>
        <el-empty v-if="!dashboard?.recentOrganizations.length" description="暂无最近新增机构" />
        <ul v-else>
          <li v-for="item in dashboard.recentOrganizations" :key="item.id">
            <RouterLink :to="`/customer-map?id=${item.id}`">{{ item.name }}</RouterLink>
          </li>
        </ul>
      </el-card>
      <el-card class="block">
        <template #header>最近新增联系人</template>
        <el-empty v-if="!dashboard?.recentContacts.length" description="暂无最近新增联系人" />
        <ul v-else>
          <li v-for="item in dashboard.recentContacts" :key="item.id">
            <RouterLink :to="{ path: '/contacts', query: { q: item.name } }">{{ item.name }}</RouterLink>
          </li>
        </ul>
      </el-card>
      <el-card class="block">
        <template #header>我的数据质量问题</template>
        <el-empty
          v-if="!dashboard?.myQualityIssues.length"
          description="当前没有需要你处理的数据质量问题"
        />
        <el-table v-else :data="dashboard.myQualityIssues">
          <el-table-column prop="title" label="类型" />
          <el-table-column prop="name" label="对象" />
          <el-table-column prop="summary" label="说明" />
        </el-table>
        <RouterLink v-if="auth.canView('customer_map')" to="/data-quality">打开数据质量页</RouterLink>
      </el-card>
      <el-card v-if="health" class="block">
        <template #header>系统状态</template>
        <el-descriptions :column="1" border>
          <el-descriptions-item label="状态">{{ health.status }}</el-descriptions-item>
          <el-descriptions-item label="版本">{{ health.version }}</el-descriptions-item>
          <el-descriptions-item label="环境">{{ health.environment }}</el-descriptions-item>
          <el-descriptions-item label="数据库">{{ health.database }}</el-descriptions-item>
        </el-descriptions>
      </el-card>
    </template>
  </div>
</template>

<style scoped>
.block {
  margin-top: 16px;
}
.hint {
  color: #666;
  font-size: 12px;
  margin: 0 0 8px;
}
strong {
  font-size: 28px;
}
.summary-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}
.partial-alert {
  margin-bottom: 12px;
}
.widget-card {
  margin-bottom: 16px;
}
.widget-card.clickable {
  cursor: pointer;
}
.widget-label {
  font-size: 13px;
  color: #666;
  margin-bottom: 8px;
}
.widget-value {
  font-size: 22px;
  display: block;
}
.widget-sub {
  font-size: 12px;
  color: #999;
  margin-top: 4px;
}
</style>
