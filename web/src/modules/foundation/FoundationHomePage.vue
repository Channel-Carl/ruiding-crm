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
  activeOpportunitiesWeighted: '按把握度折算金额',
  wonThisMonth: '本月成交金额',
  staleOpportunities: '停滞商机',
  missingNextAction: '缺少下一步',
  overdueNextAction: '过期下一步',
  activeNeeds: '进行中的销售机会',
  keyOrganizations: '重点机构',
  relatedKeyOrganizations: '已建关系',
  coverageRate: '已建关系比例 (%)',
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
  return '-';
}

function widgetTone(key: string): 'alert' | 'watch' | 'money' | 'neutral' {
  if (['overdueNextAction', 'overdueReceivable', 'myTasksOverdue', 'staleOpportunities'].includes(key)) {
    return 'alert';
  }
  if (['missingNextAction', 'warrantyExpiring', 'openServiceCases'].includes(key)) {
    return 'watch';
  }
  if (MONEY_WIDGETS.has(key)) return 'money';
  return 'neutral';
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
    key === 'activeNeeds' ||
    drillDown.status === 'open' ||
    drillDown.status === 'won' ||
    drillDown.health === 'stale'
  ) {
    return `/opportunities?${toQuery(drillDown)}`;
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
  <div class="home">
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
      <header v-if="canDashboard && summary" class="page-head">
        <div>
          <h1>经营看板</h1>
          <p class="hint">截至 {{ summary.asOf }}</p>
        </div>
      </header>
      <el-alert
        v-if="canDashboard && summary?.partial"
        type="warning"
        :closable="false"
        show-icon
        title="部分指标加载失败，其余数据仍可使用"
        class="partial-alert"
      />
      <el-empty
        v-if="canDashboard && summary && !summaryWidgets.length"
        description="当前权限下暂无可见指标"
      />
      <div v-else-if="canDashboard && summary" class="metric-grid">
        <button
          v-for="{ key, widget } in summaryWidgets"
          :key="key"
          type="button"
          class="widget-card"
          :class="[widgetTone(key), { clickable: !!drillDownRoute(key, widget.drillDown) }]"
          @click="onWidgetClick(key, widget.drillDown)"
        >
          <div class="widget-label">{{ WIDGET_LABELS[key] ?? key }}</div>
          <strong class="widget-value">
            {{ formatWidgetValue(key, widget.value, widget.count) }}
          </strong>
          <div v-if="widget.count !== undefined && widget.value !== null" class="widget-sub">
            数量 {{ widget.count }}
          </div>
        </button>
      </div>

      <section v-if="canDashboard && dashboard" class="stat-row">
        <div class="stat-tile">
          <span>重点机构数</span>
          <strong data-testid="metric-key-orgs">{{ dashboard.keyOrganizationCount }}</strong>
        </div>
        <div class="stat-tile">
          <span>已录入联系人机构</span>
          <strong>{{ dashboard.organizationsWithContactsEntered }}</strong>
        </div>
        <div class="stat-tile">
          <span>联系人总数</span>
          <strong>{{ dashboard.contactCount }}</strong>
        </div>
      </section>
      <el-alert
        v-else-if="!canDashboard"
        class="block"
        type="info"
        :closable="false"
        title="当前账号没有经营看板查看权限"
      />

      <div class="home-split">
        <section class="panel">
          <h2>最近新增机构</h2>
          <el-empty v-if="!dashboard?.recentOrganizations.length" description="暂无最近新增机构" />
          <ul v-else class="plain-list">
            <li v-for="item in dashboard.recentOrganizations" :key="item.id">
              <RouterLink :to="`/customer-map?id=${item.id}`">{{ item.name }}</RouterLink>
            </li>
          </ul>
        </section>
        <section class="panel">
          <h2>最近新增联系人</h2>
          <el-empty v-if="!dashboard?.recentContacts.length" description="暂无最近新增联系人" />
          <ul v-else class="plain-list">
            <li v-for="item in dashboard.recentContacts" :key="item.id">
              <RouterLink :to="{ path: '/contacts', query: { q: item.name } }">{{ item.name }}</RouterLink>
            </li>
          </ul>
        </section>
      </div>

      <section class="panel block">
        <div class="panel-head">
          <h2>
            我需要补充的资料
            <span v-if="(dashboard?.qualityIssueTotal ?? 0) > 0" class="quality-total">
              共 {{ dashboard?.qualityIssueTotal }} 条
            </span>
          </h2>
          <RouterLink v-if="auth.canView('customer_map')" to="/data-quality">查看待补资料</RouterLink>
        </div>
        <el-empty
          v-if="!dashboard?.myQualityIssues.length"
          description="当前没有需要你处理的资料问题"
        />
        <el-table v-else :data="dashboard.myQualityIssues" size="small">
          <el-table-column prop="title" label="类型" />
          <el-table-column prop="name" label="对象" />
          <el-table-column prop="summary" label="说明" />
        </el-table>
      </section>

      <section v-if="health" class="health-bar">
        <h2>运行情况</h2>
        <p class="hint">
          {{ health.status === 'ok' ? '系统运行正常' : '系统暂时不可用，请稍后重试或联系管理员' }}
        </p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.page-head h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.03em;
}

.quality-total {
  margin-left: 8px;
  color: var(--rd-muted);
  font-size: 13px;
  font-weight: 400;
}

.hint {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 12px;
}

.partial-alert {
  margin: 0;
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.widget-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-height: 108px;
  padding: 14px 14px 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: var(--rd-paper-raised);
  color: inherit;
  font: inherit;
  text-align: left;
}

.widget-card.clickable {
  cursor: pointer;
}

.widget-card.clickable:hover {
  border-color: color-mix(in srgb, var(--rd-accent) 45%, var(--rd-line));
}

.widget-card.alert {
  border-color: color-mix(in srgb, var(--rd-alert) 35%, var(--rd-line));
  background: color-mix(in srgb, var(--rd-alert) 7%, var(--rd-paper-raised));
}

.widget-card.watch {
  border-color: color-mix(in srgb, var(--rd-watch) 35%, var(--rd-line));
}

.widget-label {
  margin-bottom: 8px;
  color: var(--rd-muted);
  font-size: 12px;
}

.widget-value {
  font-size: 22px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.03em;
  line-height: 1.15;
}

.widget-card.money .widget-value {
  font-size: 20px;
}

.widget-sub {
  margin-top: auto;
  padding-top: 8px;
  color: var(--rd-muted);
  font-size: 12px;
}

.stat-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.stat-tile {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border-top: 2px solid var(--rd-accent);
  background: var(--rd-paper-raised);
}

.stat-tile span {
  color: var(--rd-muted);
  font-size: 12px;
}

.stat-tile strong {
  font-size: 24px;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.03em;
}

.home-split {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.panel {
  padding: 4px 0;
}

.panel h2,
.panel-head h2 {
  margin: 0 0 10px;
  font-size: 15px;
  font-weight: 600;
}

.panel-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.plain-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.plain-list li + li {
  border-top: 1px solid var(--rd-line);
}

.plain-list a {
  display: block;
  padding: 8px 0;
  color: var(--rd-ink);
  text-decoration: none;
}

.plain-list a:hover {
  color: var(--rd-accent);
}

.health-bar {
  margin: 8px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--rd-line);
}

.health-bar h2 {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 600;
}

@media (max-width: 1100px) {
  .metric-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 800px) {
  .metric-grid,
  .stat-row,
  .home-split {
    grid-template-columns: 1fr;
  }
}
</style>
