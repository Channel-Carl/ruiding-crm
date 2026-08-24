<script setup lang="ts">
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink } from 'vue-router';
import { getFoundationDashboard } from '../../api/foundation';
import { getHealth } from '../../api/health';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const auth = useAuthStore();
const canDashboard = computed(() => auth.canView('dashboard'));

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
  data: health,
  isPending: healthPending,
  isError: healthError,
  error: healthErr,
} = useQuery({
  queryKey: ['health'],
  queryFn: getHealth,
});

const errorTitle = computed(() => {
  const error = dashboardErr.value ?? healthErr.value;
  if (error instanceof ApiClientError) {
    return error.envelope.error.message;
  }
  return error instanceof Error ? error.message : '无法读取首页数据';
});
</script>

<template>
  <div>
    <el-alert
      v-if="dashboardError || healthError"
      type="error"
      :closable="false"
      show-icon
      :title="errorTitle"
    />
    <el-skeleton v-if="(canDashboard && dashboardPending) || healthPending" :rows="6" animated />
    <template v-else>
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
.block { margin-top: 16px; }
.hint { color: #666; font-size: 12px; margin: 0 0 8px; }
strong { font-size: 28px; }
</style>
