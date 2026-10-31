<script setup lang="ts">
import {
  Warning,
  Bell,
  Box,
  Calendar,
  CollectionTag,
  Document,
  FolderOpened,
  House,
  Money,
  Monitor,
  OfficeBuilding,
  Service,
  Tickets,
  TrendCharts,
  Histogram,
  User,
  UserFilled,
  Van,
  Goods,
  ShoppingBag,
  Files,
  Setting,
} from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';
import { computed, onUnmounted, type Component } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { getFeedbackStats } from '../api/feedback';
import { prefetchRouteIntent } from '../lib/route-data-prefetch';
import { useAuthStore } from '../stores/auth';
import {
  useNavigationLayoutStore,
  NAV_ITEMS_MAP,
  type NavItemDef,
} from '../stores/navigation-layout';

defineProps<{
  activeMenu: string;
  unreadCount?: number;
}>();

const emit = defineEmits<{
  navigate: [];
}>();

const auth = useAuthStore();
const feedbackStats = useQuery({
  queryKey: ['feedback-stats'],
  queryFn: ({ signal }) => getFeedbackStats(signal),
  enabled: computed(() => auth.isAdmin && !auth.mustChangePassword),
  refetchInterval: 60_000,
});
const router = useRouter();
const layoutStore = useNavigationLayoutStore();

function onSelect() {
  emit('navigate');
}

function prefetchPath(path: string) {
  if (hoverTimer) window.clearTimeout(hoverTimer);
  hoverTimer = window.setTimeout(() => prefetchRouteIntent(router, path), 120);
}
let hoverTimer: ReturnType<typeof window.setTimeout> | undefined;
function cancelHoverPrefetch() {
  if (hoverTimer) window.clearTimeout(hoverTimer);
  hoverTimer = undefined;
}
onUnmounted(cancelHoverPrefetch);

const iconComponents: Record<string, Component> = {
  Warning,
  Bell,
  Box,
  Calendar,
  CollectionTag,
  Document,
  FolderOpened,
  House,
  Money,
  Monitor,
  OfficeBuilding,
  Service,
  Tickets,
  TrendCharts,
  Histogram,
  User,
  UserFilled,
  Van,
  Goods,
  ShoppingBag,
  Files,
  Setting,
};

function getIcon(iconName: string) {
  return iconComponents[iconName] || Box;
}

// Filter groups and children based on permissions
const visibleGroups = computed(() => {
  return layoutStore.groups
    .map((group) => {
      const allowedChildren = (group.children || [])
        .map((key) => NAV_ITEMS_MAP.get(key))
        .filter((item): item is NavItemDef => !!item && item.canView(auth));
      return {
        ...group,
        allowedChildren,
      };
    })
    .filter((group) => group.allowedChildren.length > 0);
});

const systemSettingsPath = computed(() => {
  return auth.isAdmin ? '/system/accounts' : '/system/ui';
});
</script>

<template>
  <el-menu
    router
    :default-active="activeMenu"
    class="side-menu"
    @select="onSelect"
    @mouseleave="cancelHoverPrefetch"
    @focusout="cancelHoverPrefetch"
  >
    <!-- 工作台（固定置顶） -->
    <el-menu-item-group title="工作台">
      <el-menu-item
        index="/"
        title="首页"
        @mouseenter="prefetchPath('/')"
        @focusin="prefetchPath('/')"
      >
        <el-icon><House /></el-icon>
        <template #title><span class="aside-label">首页</span></template>
      </el-menu-item>
      <el-menu-item
        index="/notifications"
        title="通知"
        :class="{ 'menu-notify-item': !!unreadCount }"
        @mouseenter="prefetchPath('/notifications')"
        @focusin="prefetchPath('/notifications')"
      >
        <el-icon><Bell /></el-icon>
        <template #title>
          <span class="aside-label menu-notify-row">
            <span>通知</span>
            <span v-if="unreadCount" class="menu-notify-count">{{
              unreadCount > 99 ? '99+' : unreadCount
            }}</span>
          </span>
        </template>
      </el-menu-item>
    </el-menu-item-group>

    <!-- 动态可配置一级模块列表 -->
    <template v-for="group in visibleGroups" :key="group.id">
      <!-- 开启折叠：渲染为 el-sub-menu -->
      <el-sub-menu v-if="group.isCollapsible" :index="group.id">
        <template #title>
          <span class="aside-label">{{ group.title }}</span>
        </template>
        <el-menu-item
          v-for="item in group.allowedChildren"
          :key="item.key"
          :index="item.route"
          :title="item.title"
          @mouseenter="prefetchPath(item.route)"
          @focusin="prefetchPath(item.route)"
        >
          <el-icon><component :is="getIcon(item.icon)" /></el-icon>
          <template #title
            ><span class="aside-label">{{ item.title }}</span></template
          >
        </el-menu-item>
      </el-sub-menu>

      <!-- 未开启折叠：渲染为平铺 el-menu-item-group -->
      <el-menu-item-group v-else :title="group.title">
        <el-menu-item
          v-for="item in group.allowedChildren"
          :key="item.key"
          :index="item.route"
          :title="item.title"
          @mouseenter="prefetchPath(item.route)"
          @focusin="prefetchPath(item.route)"
        >
          <el-icon><component :is="getIcon(item.icon)" /></el-icon>
          <template #title
            ><span class="aside-label">{{ item.title }}</span></template
          >
        </el-menu-item>
      </el-menu-item-group>
    </template>

    <!-- 系统管理（固定置底，方案 A：全员可见系统设置入口，普通员工直达 UI 设置） -->
    <el-menu-item-group title="系统管理">
      <el-menu-item
        :index="systemSettingsPath"
        title="系统设置"
        @mouseenter="prefetchPath(systemSettingsPath)"
        @focusin="prefetchPath(systemSettingsPath)"
      >
        <el-icon><Setting /></el-icon>
        <template #title
          ><span class="aside-label"
            >系统设置
            <span
              v-if="auth.isAdmin && feedbackStats.data.value?.pendingCount"
              class="menu-notify-count"
              >待评估 {{ feedbackStats.data.value.pendingCount }}</span
            ></span
          ></template
        >
      </el-menu-item>
    </el-menu-item-group>
  </el-menu>
</template>
