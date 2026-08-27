<script setup lang="ts">
import {
  Bell,
  Box,
  Calendar,
  CollectionTag,
  Document,
  House,
  Money,
  Monitor,
  OfficeBuilding,
  Service,
  Tickets,
  TrendCharts,
  User,
  UserFilled,
} from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';
import { prefetchRoute } from '../lib/prefetch';
import { useAuthStore } from '../stores/auth';

defineProps<{
  activeMenu: string;
  unreadCount?: number;
  collapsed?: boolean;
}>();

const emit = defineEmits<{
  navigate: [];
}>();

const auth = useAuthStore();
const router = useRouter();

function onSelect() {
  emit('navigate');
}

function prefetchPath(path: string) {
  prefetchRoute(router, path);
}
</script>

<template>
  <el-menu
    :key="activeMenu"
    router
    :default-active="activeMenu"
    :collapse="collapsed"
    class="side-menu"
    @select="onSelect"
  >
    <el-menu-item-group title="工作台">
      <el-menu-item index="/" @mouseenter="prefetchPath('/')">
        <el-icon><House /></el-icon>
        <template #title>首页</template>
      </el-menu-item>
      <el-menu-item
        index="/notifications"
        :class="{ 'menu-notify-item': !!unreadCount }"
        @mouseenter="prefetchPath('/notifications')"
      >
        <el-icon><Bell /></el-icon>
        <template #title>
          <span class="menu-notify-row">
            <span>通知</span>
            <span v-if="unreadCount" class="menu-notify-count">{{ unreadCount > 99 ? '99+' : unreadCount }}</span>
          </span>
        </template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group
      v-if="auth.canView('customer_map') || auth.canView('research') || auth.canView('opportunity')"
      title="客户与商机"
    >
      <el-menu-item
        v-if="auth.canView('customer_map')"
        index="/customer-map"
        @mouseenter="prefetchPath('/customer-map')"
      >
        <el-icon><OfficeBuilding /></el-icon>
        <template #title>客户地图</template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('customer_map')"
        index="/contacts"
        @mouseenter="prefetchPath('/contacts')"
      >
        <el-icon><User /></el-icon>
        <template #title>联系人</template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('opportunity') || auth.canView('research')"
        index="/opportunities"
        @mouseenter="prefetchPath('/opportunities')"
      >
        <el-icon><TrendCharts /></el-icon>
        <template #title>销售机会</template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group v-if="auth.canView('work') || auth.canView('contract')" title="跟进与交易">
      <el-menu-item v-if="auth.canView('work')" index="/workbench" @mouseenter="prefetchPath('/workbench')">
        <el-icon><Calendar /></el-icon>
        <template #title>跟进与待办</template>
      </el-menu-item>
      <el-menu-item v-if="auth.canView('contract')" index="/contracts" @mouseenter="prefetchPath('/contracts')">
        <el-icon><Document /></el-icon>
        <template #title>合同</template>
      </el-menu-item>
      <el-menu-item v-if="auth.canView('contract')" index="/payments" @mouseenter="prefetchPath('/payments')">
        <el-icon><Money /></el-icon>
        <template #title>应收货款</template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group v-if="auth.canView('asset') || auth.canView('service')" title="设备与服务">
      <el-menu-item v-if="auth.canView('asset')" index="/assets" @mouseenter="prefetchPath('/assets')">
        <el-icon><Monitor /></el-icon>
        <template #title>设备台账</template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('service')"
        index="/service-cases"
        @mouseenter="prefetchPath('/service-cases')"
      >
        <el-icon><Service /></el-icon>
        <template #title>售后中心</template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group title="知识与产品">
      <el-menu-item index="/system/topics" @mouseenter="prefetchPath('/system/topics')">
        <el-icon><CollectionTag /></el-icon>
        <template #title>研究方向</template>
      </el-menu-item>
      <el-menu-item index="/system/products" @mouseenter="prefetchPath('/system/products')">
        <el-icon><Box /></el-icon>
        <template #title>产品型号</template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group v-if="auth.isAdmin" title="系统管理">
      <el-menu-item
        v-if="auth.isAdmin"
        index="/system/accounts"
        @mouseenter="prefetchPath('/system/accounts')"
      >
        <el-icon><UserFilled /></el-icon>
        <template #title>账号管理</template>
      </el-menu-item>
      <el-menu-item v-if="auth.isAdmin" index="/system/audit" @mouseenter="prefetchPath('/system/audit')">
        <el-icon><Tickets /></el-icon>
        <template #title>操作记录</template>
      </el-menu-item>
    </el-menu-item-group>
  </el-menu>
</template>
