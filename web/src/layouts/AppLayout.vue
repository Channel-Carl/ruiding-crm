<script setup lang="ts">
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterView, useRouter } from 'vue-router';
import { getUnreadNotificationCount } from '../api/notification';
import { useAuthStore } from '../stores/auth';

const router = useRouter();
const auth = useAuthStore();
const displayName = computed(() => auth.account?.displayName ?? '');

const { data: unreadCount } = useQuery({
  queryKey: ['notifications', 'unread-count'],
  queryFn: getUnreadNotificationCount,
  enabled: computed(() => !!auth.account),
  refetchInterval: 60_000,
});

async function onLogout() {
  await auth.logout();
  await router.replace('/login');
}
</script>

<template>
  <el-container class="layout">
    <el-aside width="220px" class="aside">
      <div class="brand">瑞顶 CRM</div>
      <el-menu router :default-active="$route.path" background-color="#143c5a" text-color="#dbe7f0" active-text-color="#fff">
        <el-menu-item index="/">首页</el-menu-item>
        <el-menu-item v-if="auth.canView('customer_map')" index="/customer-map">客户地图</el-menu-item>
        <el-menu-item v-if="auth.canView('customer_map')" index="/contacts">联系人</el-menu-item>
        <el-menu-item v-if="auth.canView('customer_map')" index="/data-quality">数据质量</el-menu-item>
        <el-menu-item v-if="auth.canView('research')" index="/research/projects">科研项目</el-menu-item>
        <el-menu-item v-if="auth.canView('research')" index="/research/needs">采购需求</el-menu-item>
        <el-menu-item v-if="auth.canView('opportunity')" index="/opportunities">商机 Pipeline</el-menu-item>
        <el-menu-item v-if="auth.canView('work')" index="/workbench">跟进与待办</el-menu-item>
        <el-menu-item v-if="auth.canView('contract')" index="/contracts">合同</el-menu-item>
        <el-menu-item v-if="auth.canView('contract')" index="/payments">回款</el-menu-item>
        <el-menu-item v-if="auth.canView('asset')" index="/assets">设备台账</el-menu-item>
        <el-menu-item v-if="auth.canView('service')" index="/service-cases">售后中心</el-menu-item>
        <el-menu-item index="/notifications">
          <el-badge
            :value="unreadCount?.count"
            :hidden="!unreadCount?.count"
            :max="99"
            class="menu-badge"
          >
            通知
          </el-badge>
        </el-menu-item>
        <el-menu-item index="/system/products">产品型号</el-menu-item>
        <el-menu-item index="/system/topics">研究方向</el-menu-item>
        <el-menu-item v-if="auth.canView('system')" index="/system/accounts">账号管理</el-menu-item>
        <el-menu-item v-if="auth.canView('system')" index="/system/audit">系统审计</el-menu-item>
      </el-menu>
    </el-aside>
    <el-container>
      <el-header class="header">
        <span>{{ displayName }}</span>
        <el-button type="primary" link @click="onLogout">退出</el-button>
      </el-header>
      <el-main>
        <RouterView />
      </el-main>
    </el-container>
  </el-container>
</template>

<style scoped>
.layout {
  min-height: 100vh;
}
.aside {
  background: #143c5a;
  color: #fff;
}
.brand {
  padding: 16px;
  font-weight: 600;
}
.menu-badge :deep(.el-badge__content) {
  transform: translateY(-50%) translateX(4px);
}
@media (max-width: 800px) {
  .aside {
    width: 160px !important;
  }
}
</style>
