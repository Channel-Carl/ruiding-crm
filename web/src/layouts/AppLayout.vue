<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterView, useRoute, useRouter } from 'vue-router';
import { Bell, Expand, Fold, Menu as MenuIcon, Search } from '@element-plus/icons-vue';
import { getUnreadNotificationCount } from '../api/notification';
import { globalSearch } from '../api/search';
import type { SearchHit } from '@ruiding/shared';
import { canIdlePrefetch, prefetchRoute, prefetchWhenIdle } from '../lib/prefetch';
import { useAuthStore } from '../stores/auth';
import AppNavMenu from './AppNavMenu.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const displayName = computed(() => auth.account?.displayName ?? '');
const userInitial = computed(() => displayName.value.trim().slice(0, 1) || '瑞');
const drawerOpen = ref(false);
const SIDEBAR_COLLAPSED_KEY = 'crm.sidebarCollapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

const collapsed = ref(readCollapsed());

function toggleCollapse() {
  collapsed.value = !collapsed.value;
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed.value ? '1' : '0');
  } catch {
    // ignore storage failures
  }
}

const PAGE_TITLES: Array<readonly [string, string]> = [
  ['/customer-map', '客户地图'],
  ['/contacts', '联系人'],
  ['/opportunities', '销售机会'],
  ['/workbench', '跟进与待办'],
  ['/contracts', '合同'],
  ['/payments', '应收货款'],
  ['/assets', '设备台账'],
  ['/service-cases', '售后中心'],
  ['/notifications', '通知'],
  ['/system/products', '产品型号'],
  ['/system/topics', '研究方向'],
  ['/system/accounts', '账号管理'],
  ['/system/audit', '操作记录'],
];

const pageTitle = computed(() => {
  const path = route.path;
  if (path === '/') return '经营看板';
  const hit = [...PAGE_TITLES]
    .filter(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))
    .sort((left, right) => right[0].length - left[0].length)[0];
  if (!hit) return '';
  return path.length > hit[0].length ? `${hit[1]}详情` : hit[1];
});

const searchQuery = ref('');
const searchHits = ref<SearchHit[]>([]);
const searchOpen = ref(false);
let searchTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

watch(searchQuery, (value) => {
  if (searchTimer) globalThis.clearTimeout(searchTimer);
  const trimmed = value.trim();
  if (!trimmed) {
    searchHits.value = [];
    searchOpen.value = false;
    return;
  }
  // 6C: debounce 300ms before hitting /api/v1/search.
  searchTimer = globalThis.setTimeout(async () => {
    try {
      const result = await globalSearch(trimmed);
      searchHits.value = result.items;
      searchOpen.value = true;
    } catch {
      searchHits.value = [];
    }
  }, 300);
});

function onHitClick(hit: SearchHit) {
  searchOpen.value = false;
  searchQuery.value = '';
  void router.push(hit.href);
}

function onSearchEnter() {
  const first = searchHits.value[0];
  if (first) onHitClick(first);
}

const TYPE_LABELS: Record<string, string> = {
  organization: '机构',
  contact: '联系人',
  opportunity: '销售机会',
  contract: '合同',
  asset: '设备',
};

const MENU_PREFIXES = [
  '/customer-map',
  '/contacts',
  '/opportunities',
  '/workbench',
  '/contracts',
  '/payments',
  '/assets',
  '/service-cases',
  '/notifications',
  '/system/products',
  '/system/topics',
  '/system/accounts',
  '/system/audit',
] as const;

const activeMenu = computed(() => {
  const path = route.path;
  if (path === '/') return '/';
  return (
    [...MENU_PREFIXES]
      .filter((prefix) => path === prefix || path.startsWith(`${prefix}/`))
      .sort((left, right) => right.length - left.length)[0] ?? path
  );
});

const { data: unreadCount } = useQuery({
  queryKey: ['notifications', 'unread-count'],
  queryFn: getUnreadNotificationCount,
  enabled: computed(() => !!auth.account),
  refetchInterval: 60_000,
});

watch(
  () => route.fullPath,
  () => {
    drawerOpen.value = false;
  },
);

onMounted(() => {
  prefetchWhenIdle(() => {
    if (!canIdlePrefetch()) {
      return;
    }
    const paths: string[] = [];
    if (auth.canView('customer_map')) {
      paths.push('/contacts', '/customer-map');
    }
    if (auth.canView('opportunity') || auth.canView('research')) {
      paths.push('/opportunities');
    }
    if (auth.canView('work')) {
      paths.push('/workbench');
    }
    if (auth.canView('contract')) {
      paths.push('/contracts');
    }
    paths.forEach((path, index) => {
      window.setTimeout(() => prefetchRoute(router, path), index * 80);
    });
  });
});

async function onLogout() {
  await auth.logout();
  await router.replace('/login');
}

function onUserCommand(command: string) {
  if (command === 'logout') {
    void onLogout();
  }
}
</script>

<template>
  <el-container
    class="layout"
    :class="{ 'layout--collapsed': collapsed }"
    :style="{ '--rd-aside-width': collapsed ? '68px' : '208px' }"
  >
    <el-aside :width="collapsed ? '68px' : '208px'" class="aside" :class="{ 'aside--collapsed': collapsed }">
      <div class="brand" :class="{ 'brand--collapsed': collapsed }">
        <span class="brand-mark">瑞</span>
        <span v-show="!collapsed" class="brand-name">瑞顶科研仪器 <b>CRM</b></span>
      </div>
      <div class="aside-nav">
        <AppNavMenu
          :active-menu="activeMenu"
          :unread-count="unreadCount?.count"
          :collapsed="collapsed"
        />
      </div>
      <button
        class="aside-collapse"
        type="button"
        data-testid="sidebar-collapse"
        :aria-label="collapsed ? '展开侧边栏' : '收起侧边栏'"
        :title="collapsed ? '展开侧边栏' : '收起侧边栏'"
        @click="toggleCollapse"
      >
        <el-icon :size="16"><Expand v-if="collapsed" /><Fold v-else /></el-icon>
        <span v-if="!collapsed">收起菜单</span>
      </button>
    </el-aside>
    <el-container class="stage">
      <el-header class="header">
        <button class="nav-toggle" type="button" aria-label="打开菜单" @click="drawerOpen = true">
          <el-icon :size="22"><MenuIcon /></el-icon>
        </button>
        <span class="header-brand">瑞顶</span>
        <h1 class="page-title">{{ pageTitle }}</h1>
        <div class="header-search">
          <el-input
            v-model="searchQuery"
            data-testid="global-search"
            placeholder="搜索客户、联系人、商机、合同、设备等"
            clearable
            @keyup.enter="onSearchEnter"
            @focus="searchHits.length && (searchOpen = true)"
          >
            <template #prefix><el-icon><Search /></el-icon></template>
          </el-input>
          <div v-if="searchOpen && searchHits.length" class="search-dropdown">
            <button
              v-for="hit in searchHits"
              :key="`${hit.type}-${hit.id}`"
              type="button"
              class="search-hit"
              @click="onHitClick(hit)"
            >
              <span class="hit-type">{{ TYPE_LABELS[hit.type] ?? hit.type }}</span>
              <span class="hit-title">{{ hit.title }}</span>
              <span v-if="hit.subtitle" class="hit-sub">{{ hit.subtitle }}</span>
            </button>
          </div>
          <div v-else-if="searchOpen && searchQuery.trim() && !searchHits.length" class="search-dropdown">
            <p class="search-empty">没有匹配</p>
          </div>
        </div>
        <div class="header-user">
          <el-badge
            :value="unreadCount?.count"
            :hidden="!unreadCount?.count"
            :max="99"
            class="bell-badge"
          >
            <button
              class="bell-btn"
              type="button"
              aria-label="通知"
              data-testid="bell"
              @click="router.push('/notifications')"
            >
              <el-icon :size="18"><Bell /></el-icon>
            </button>
          </el-badge>
          <span class="user-divider" aria-hidden="true" />
          <el-dropdown trigger="click" @command="onUserCommand">
            <button class="user-trigger" type="button">
              <span class="user-avatar" aria-hidden="true">{{ userInitial }}</span>
              <span class="user-meta">
                <span class="user-name">{{ displayName }}</span>
                <span v-if="auth.isAdmin" class="user-role">管理员</span>
              </span>
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="logout">退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </el-header>
      <el-main>
        <RouterView />
      </el-main>
    </el-container>
  </el-container>
  <el-drawer
    v-model="drawerOpen"
    direction="ltr"
    size="268px"
    title="瑞顶科研仪器 CRM"
    append-to-body
    class="nav-drawer"
  >
    <AppNavMenu
      :active-menu="activeMenu"
      :unread-count="unreadCount?.count"
      @navigate="drawerOpen = false"
    />
  </el-drawer>
</template>

<style scoped>
.layout {
  --rd-aside-width: 208px;
  height: 100dvh;
  overflow: hidden;
}

.aside {
  position: fixed;
  top: 0;
  left: 0;
  bottom: 0;
  z-index: 20;
  display: flex;
  width: var(--rd-aside-width);
  flex-direction: column;
  overflow: hidden;
  background-color: var(--rd-rail);
  color: var(--rd-rail-ink);
  border-right: 1px solid var(--rd-rail-line);
}

.aside-nav {
  flex: 1;
  min-height: 0;
  overflow: hidden auto;
}

.aside--collapsed .aside-nav {
  overflow: hidden;
}

.aside-collapse {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: calc(100% - 20px);
  margin: 8px 10px 12px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--rd-radius);
  background: transparent;
  color: var(--rd-rail-muted);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
}

.aside-collapse:hover {
  border-color: var(--rd-rail-line);
  background: #eef2f7;
  color: var(--rd-ink);
}

.aside-collapse:focus-visible {
  outline: 2px solid var(--rd-accent);
  outline-offset: 2px;
}

.brand {
  display: flex;
  flex: none;
  align-items: center;
  gap: 11px;
  min-height: 64px;
  padding: 0 17px;
  border-bottom: 1px solid var(--rd-rail-line);
}

.brand--collapsed {
  justify-content: center;
  padding: 0;
}

.brand-mark {
  display: grid;
  flex: 0 0 30px;
  width: 30px;
  height: 30px;
  place-items: center;
  border-radius: 7px;
  background: var(--rd-accent);
  color: #fff;
  box-shadow: 0 1px 2px rgb(23 105 224 / 0.18);
  font-size: 15px;
  font-weight: 700;
}

.brand-name {
  min-width: 0;
  color: var(--rd-ink);
  font-size: 14px;
  font-weight: 650;
  letter-spacing: -0.025em;
  line-height: 1;
  white-space: nowrap;
}

.brand-name b {
  margin-left: 2px;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.stage {
  display: flex;
  width: calc(100% - var(--rd-aside-width));
  height: 100dvh;
  min-width: 0;
  margin-left: var(--rd-aside-width);
  overflow: hidden;
}

.stage :deep(.el-main) {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.header {
  flex: none;
  display: flex;
  align-items: center;
  gap: 16px;
  height: 60px;
  padding: 0 24px;
  border-bottom: 1px solid var(--rd-line);
  background: var(--rd-paper-raised);
}

.page-title {
  display: none;
  flex: none;
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.02em;
  white-space: nowrap;
}

.header-search {
  position: relative;
  flex: 1;
  max-width: 640px;
  margin: 0 auto;
}

.nav-toggle,
.header-brand {
  display: none;
}

.nav-toggle {
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--rd-line);
  border-radius: 6px;
  background: var(--rd-paper-raised);
  color: var(--rd-ink);
  cursor: pointer;
}

.nav-toggle:active {
  transform: scale(0.98);
}

.header-brand {
  font-size: 16px;
  font-weight: 600;
}

.header-search :deep(.el-input__wrapper) {
  min-height: 36px;
  border-radius: 6px;
  background: #f3f5f8;
  box-shadow: 0 0 0 1px transparent inset;
}

.header-search :deep(.el-input__wrapper:hover),
.header-search :deep(.el-input__wrapper.is-focus) {
  background: var(--rd-paper-raised);
  box-shadow: 0 0 0 1px var(--rd-line-strong) inset;
}

.search-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 30;
  max-height: 360px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-lg);
}

.search-hit {
  display: flex;
  width: 100%;
  gap: 8px;
  align-items: baseline;
  padding: 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.search-hit:hover {
  background: var(--rd-void);
}

.hit-type {
  flex: none;
  color: var(--rd-accent);
  font-size: 11px;
  font-family: var(--rd-mono);
}

.hit-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.hit-sub {
  overflow: hidden;
  color: var(--rd-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-empty {
  margin: 0;
  padding: 8px;
  color: var(--rd-muted);
  font-size: 13px;
}

.header-user {
  display: flex;
  flex: none;
  align-items: center;
  gap: 14px;
  color: var(--rd-ink-soft);
  font-size: 13px;
}

.bell-badge {
  display: flex;
}

.bell-badge :deep(.el-badge__content) {
  border: 0;
}

.bell-btn {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--rd-ink-soft);
  cursor: pointer;
}

.bell-btn:hover {
  background: var(--rd-void);
  color: var(--rd-ink);
}

.user-divider {
  width: 1px;
  height: 20px;
  background: var(--rd-line);
}

.user-trigger {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 3px 4px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.user-trigger:focus-visible {
  outline: 2px solid var(--rd-accent);
  outline-offset: 2px;
}

.user-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  line-height: 1.15;
}

.user-name {
  max-width: 140px;
  overflow: hidden;
  color: var(--rd-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}

.user-role {
  color: var(--rd-muted);
  font-size: 11px;
}

.user-avatar {
  display: grid;
  flex: none;
  width: 34px;
  height: 34px;
  place-items: center;
  border: 1px solid #cfe0fb;
  border-radius: 8px;
  background: var(--rd-accent-soft);
  color: var(--rd-accent-strong);
  font-size: 14px;
  font-weight: 600;
}

@media (max-width: 768px) {
  .aside {
    display: none;
  }

  .stage {
    width: 100%;
    margin-left: 0;
  }

  .header {
    flex-wrap: wrap;
    height: auto;
    min-height: 60px;
    padding: 8px 12px 10px;
    padding-left: max(12px, env(safe-area-inset-left));
    padding-right: max(12px, env(safe-area-inset-right));
    row-gap: 8px;
  }

  .page-title {
    display: none;
  }

  .nav-toggle,
  .header-brand {
    display: flex;
  }

  .header-search {
    order: 3;
    flex-basis: 100%;
    max-width: none;
    margin: 0;
  }

  .user-meta {
    display: none;
  }

  .user-divider {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .aside,
  .stage {
    transition: none;
  }

  .nav-toggle:active {
    transform: none;
  }
}
</style>
