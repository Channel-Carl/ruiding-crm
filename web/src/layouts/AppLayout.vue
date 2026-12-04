<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useIsFetching, useQuery } from '@tanstack/vue-query';
import { RouterView, useRoute, useRouter } from 'vue-router';
import { Bell, Expand, Fold, FullScreen, Menu as MenuIcon, Search } from '@element-plus/icons-vue';
import { getUnreadNotificationCount } from '../api/notification';
import { globalSearch } from '../api/search';
import type { SearchHit } from '@ruiding/shared';
import { ASIDE_COLLAPSED_PX, ASIDE_EXPANDED_PX, gsap, motionDuration } from '../lib/motion';
import { useAuthStore } from '../stores/auth';
import AppNavMenu from './AppNavMenu.vue';
import {
  COMMON_ROUTE_CANDIDATES,
  resetPrefetchState,
  scheduleAutoPrefetch,
} from '../lib/route-data-prefetch';
import { hasActiveRequests, subscribeRequestActivity } from '../lib/request-activity';
import { setScrollHost } from '../lib/scroll-host';
import { useDebouncedSearch } from '../composables/useDebouncedSearch';
import { formatApiError } from '../lib/api-error';
import { useFullscreenToggle } from '../composables/useFullscreenToggle';
import GlobalRelationsLoading from '../components/GlobalRelationsLoading.vue';
import ReleaseNoticeDialog from '../components/ReleaseNoticeDialog.vue';

const GlobalRelationsDialog = defineAsyncComponent({
  loader: () => import('../components/GlobalRelationsDialog.vue'),
  loadingComponent: GlobalRelationsLoading,
  errorComponent: GlobalRelationsLoading,
  delay: 100,
});

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const relationsOpen = computed(() => route.hash.startsWith('#relations/'));
const fetching = useIsFetching();
function warmCommonRoutes() {
  if (!auth.account) return;
  scheduleAutoPrefetch(
    router,
    COMMON_ROUTE_CANDIDATES.filter((candidate) => auth.canView(candidate.module)).map(
      (candidate) => candidate.path,
    ),
  );
}
watch(fetching, (count) => {
  if (count === 0) warmCommonRoutes();
});
let requestsActive = hasActiveRequests();
const stopRequestActivity = subscribeRequestActivity(() => {
  const active = hasActiveRequests();
  if (active === requestsActive) return;
  requestsActive = active;
  warmCommonRoutes();
});
watch(
  () => auth.account?.id,
  (accountId) => {
    resetPrefetchState();
    if (accountId) warmCommonRoutes();
  },
);
const displayName = computed(() => auth.account?.displayName ?? '');
const userInitial = computed(() => displayName.value.trim().slice(0, 1) || '瑞');
const drawerOpen = ref(false);
const {
  isPageMaximized,
  isActive: isFullscreenActive,
  tooltipText: fullscreenTooltip,
  toggle: toggleFullscreen,
} = useFullscreenToggle();
const SIDEBAR_COLLAPSED_KEY = 'crm.sidebarCollapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

const collapsed = ref(readCollapsed());
const railNarrowBoot = ref(collapsed.value);
const layoutEl = ref<HTMLElement | null>(null);
const asideEl = ref<HTMLElement | null>(null);
let motionCtx: ReturnType<typeof gsap.context> | undefined;
let collapseTl: gsap.core.Timeline | undefined;
let asidePx = collapsed.value ? ASIDE_COLLAPSED_PX : ASIDE_EXPANDED_PX;

function persistCollapsed() {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed.value ? '1' : '0');
  } catch {
    // ignore storage failures
  }
}

function asideWidth(nextCollapsed: boolean): string {
  return `${nextCollapsed ? ASIDE_COLLAPSED_PX : ASIDE_EXPANDED_PX}px`;
}

function labelTargets(): { items: HTMLElement[]; groups: HTMLElement[] } {
  const root = asideEl.value;
  if (!root) return { items: [], groups: [] };
  return {
    items: [...root.querySelectorAll<HTMLElement>('.aside-label, .aside-collapse-label')],
    groups: [...root.querySelectorAll<HTMLElement>('.el-menu-item-group__title')],
  };
}

function readAsidePx(root: HTMLElement): number {
  const parsed = Number.parseFloat(getComputedStyle(root).getPropertyValue('--rd-aside-width'));
  return Number.isFinite(parsed) ? parsed : asidePx;
}

function applyCollapsedVisuals(nextCollapsed: boolean, instant: boolean) {
  const root = layoutEl.value;
  const aside = asideEl.value;
  if (!root || !aside) return;

  collapseTl?.kill();
  const duration = instant ? 0 : motionDuration(0.42);
  const fadeDur = instant ? 0 : motionDuration(0.2);
  const target = nextCollapsed ? ASIDE_COLLAPSED_PX : ASIDE_EXPANDED_PX;
  const { items, groups } = labelTargets();
  const proxy = { w: readAsidePx(root) };

  motionCtx ??= gsap.context(() => undefined, root);

  const finishWidth = () => {
    asidePx = target;
    root.style.setProperty('--rd-aside-width', asideWidth(nextCollapsed));
    aside.style.willChange = '';
  };

  if (!duration) {
    finishWidth();
    if (items.length) gsap.set(items, { autoAlpha: nextCollapsed ? 0 : 1, x: 0 });
    if (groups.length) {
      gsap.set(
        groups,
        nextCollapsed
          ? { autoAlpha: 0, height: 0, paddingTop: 0, paddingBottom: 0 }
          : { autoAlpha: 1, height: 'auto', paddingTop: 13, paddingBottom: 5 },
      );
    }
    return;
  }

  if (nextCollapsed && groups.length) {
    gsap.set(groups, { height: (_i, el) => (el as HTMLElement).offsetHeight });
  }

  aside.style.willChange = 'width';
  motionCtx.add(() => {
    collapseTl = gsap.timeline({
      defaults: { ease: 'power3.inOut', overwrite: 'auto' },
      onComplete: finishWidth,
    });

    collapseTl.to(
      proxy,
      {
        w: target,
        duration,
        onUpdate() {
          asidePx = proxy.w;
          root.style.setProperty('--rd-aside-width', `${proxy.w}px`);
        },
      },
      0,
    );

    if (items.length) {
      collapseTl.to(
        items,
        {
          autoAlpha: nextCollapsed ? 0 : 1,
          duration: fadeDur,
          stagger: nextCollapsed ? 0.006 : 0.01,
        },
        nextCollapsed ? 0 : 0.1,
      );
    }

    if (groups.length) {
      collapseTl.to(
        groups,
        nextCollapsed
          ? { autoAlpha: 0, height: 0, paddingTop: 0, paddingBottom: 0, duration: fadeDur }
          : { autoAlpha: 1, height: 'auto', paddingTop: 13, paddingBottom: 5, duration: fadeDur },
        nextCollapsed ? 0 : 0.1,
      );
    }
  });
}

function toggleCollapse() {
  collapsed.value = !collapsed.value;
  persistCollapsed();
  applyCollapsedVisuals(collapsed.value, false);
}

const PAGE_TITLES: Array<readonly [string, string]> = [
  ['/acquisition', '公开信息获客'],
  ['/customer-map', '客户地图'],
  ['/contacts', '联系人'],
  ['/opportunities', '销售机会'],
  ['/workbench', '跟进与待办'],
  ['/contracts', '合同'],
  ['/payments', '应收货款'],
  ['/profit-contribution', '品牌与单品贡献'],
  ['/customer-rfm', 'RFM 客户分析'],
  ['/monthly-profit', '月度利润'],
  ['/assets', '设备台账'],
  ['/service-cases', '售后中心'],
  ['/suppliers', '供应商'],
  ['/purchase-orders', '采购管理'],
  ['/inventory-aging', '库存积压分析'],
  ['/inventory/movements', '库存流水'],
  ['/inventory/opening-balances', '期初建账'],
  ['/inventory', '库存台账'],
  ['/deliveries', '交付履约'],
  ['/notifications', '通知'],
  ['/system/products', '产品型号'],
  ['/system/pricing-analysis', '价格分析'],
  ['/system/topics', '研究方向'],
  ['/system/accounts', '系统设置'],
  ['/system/audit', '操作记录'],
  ['/system/archive', '归档中心'],
  ['/system/data-export', '数据导出'],
  ['/system/releases', '更新日志'],
  ['/system/feedback', '意见反馈'],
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
const search = useDebouncedSearch(searchQuery, globalSearch);
const searchHits = computed(() => search.data.value?.items ?? []);
const searchError = computed(() =>
  search.error.value ? formatApiError(search.error.value, '搜索失败，请重试') : '',
);
const searchOpen = ref(false);
const searchContainerRef = ref<HTMLElement | null>(null);

function onDocClick(e: MouseEvent) {
  if (!searchOpen.value) return;
  const target = e.target as Node | null;
  if (searchContainerRef.value && !searchContainerRef.value.contains(target)) {
    searchOpen.value = false;
  }
}

function onDocKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && searchOpen.value) {
    searchOpen.value = false;
  }
}

watch([search.data, search.error], ([data, error]) => {
  searchOpen.value = !!data || !!error;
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
  service_case: '售后工单',
  task: '待办',
};

const SUB_ROUTE_TO_MENU: Record<string, string> = {
  '/system/audit': '/system/accounts',
  '/system/archive': '/system/accounts',
};

const MENU_PREFIXES = [
  '/customer-map',
  '/contacts',
  '/opportunities',
  '/workbench',
  '/contracts',
  '/payments',
  '/profit-contribution',
  '/customer-rfm',
  '/monthly-profit',
  '/system/pricing-analysis',
  '/assets',
  '/service-cases',
  '/suppliers',
  '/purchase-orders',
  '/inventory-aging',
  '/inventory/opening-balances',
  '/inventory/movements',
  '/inventory',
  '/deliveries',
  '/notifications',
  '/system/products',
  '/system/topics',
  '/system/accounts',
] as const;

const activeMenu = computed(() => {
  const path = route.path;
  if (path === '/') return '/';
  if (
    path === '/system/ui' ||
    path.startsWith('/system/ui/') ||
    path === '/system/data-export' ||
    path === '/system/releases' ||
    path === '/system/feedback'
  ) {
    return auth.isAdmin ? '/system/accounts' : '/system/ui';
  }
  for (const [subRoute, menuTarget] of Object.entries(SUB_ROUTE_TO_MENU)) {
    if (path === subRoute || path.startsWith(`${subRoute}/`)) {
      return menuTarget;
    }
  }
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
  setScrollHost(layoutEl.value?.querySelector<HTMLElement>('.stage-main') ?? null);
  warmCommonRoutes();
  if (layoutEl.value) {
    layoutEl.value.style.setProperty('--rd-aside-width', asideWidth(collapsed.value));
    motionCtx = gsap.context(() => undefined, layoutEl.value);
  }
  railNarrowBoot.value = false;
  void nextTick(() => applyCollapsedVisuals(collapsed.value, true));
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKeydown);
});

onUnmounted(() => {
  document.removeEventListener('click', onDocClick);
  document.removeEventListener('keydown', onDocKeydown);
  setScrollHost(null);
  stopRequestActivity();
  resetPrefetchState();
  collapseTl?.kill();
  motionCtx?.revert();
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
  <div
    ref="layoutEl"
    class="layout"
    :class="{
      'layout--collapsed': collapsed,
      'layout--rail-narrow': railNarrowBoot,
      'layout--page-maximized': isPageMaximized,
    }"
  >
    <aside ref="asideEl" class="aside" :class="{ 'aside--collapsed': collapsed }">
      <div class="brand">
        <img
          class="brand-logo"
          :src="collapsed ? '/brand/reading-enviro-mark.png' : '/brand/reading-enviro-logo.png'"
          alt="瑞顶环境"
          fetchpriority="high"
        />
      </div>
      <div class="aside-nav">
        <AppNavMenu :active-menu="activeMenu" :unread-count="unreadCount?.count" />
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
        <span class="aside-collapse-label">收起菜单</span>
      </button>
    </aside>
    <el-container class="stage">
      <el-header class="header">
        <button class="nav-toggle" type="button" aria-label="打开菜单" @click="drawerOpen = true">
          <el-icon :size="22"><MenuIcon /></el-icon>
        </button>
        <img
          class="header-brand-logo"
          src="/brand/reading-enviro-mark.png"
          alt="瑞顶环境"
          fetchpriority="high"
        />
        <h1 class="page-title">{{ pageTitle }}</h1>
        <div ref="searchContainerRef" class="header-search">
          <el-input
            v-model="searchQuery"
            data-testid="global-search"
            enterkeyhint="search"
            placeholder="搜索客户、联系人、商机、合同、设备等"
            clearable
            @keyup.enter="onSearchEnter"
            @keydown.esc="searchOpen = false"
            @focus="searchHits.length && (searchOpen = true)"
            @click="searchHits.length && (searchOpen = true)"
          >
            <template #prefix
              ><el-icon><Search /></el-icon
            ></template>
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
          <div
            v-else-if="searchOpen && searchQuery.trim() && !searchHits.length"
            class="search-dropdown"
          >
            <p class="search-empty" :role="searchError ? 'alert' : undefined">
              {{ searchError || '没有匹配' }}
            </p>
          </div>
        </div>
        <div class="header-user">
          <button
            class="fullscreen-btn"
            :class="{ 'is-active': isFullscreenActive }"
            type="button"
            :aria-label="fullscreenTooltip"
            :title="fullscreenTooltip"
            data-testid="fullscreen-btn"
            @click="toggleFullscreen"
          >
            <el-icon :size="18"><FullScreen /></el-icon>
          </button>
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
      <el-main class="stage-main">
        <RouterView :key="auth.account?.id" />
        <ReleaseNoticeDialog
          v-if="auth.account && !auth.mustChangePassword"
          :key="auth.account.id"
        />
        <GlobalRelationsDialog v-if="relationsOpen" />
      </el-main>
    </el-container>
  </div>
  <el-drawer v-model="drawerOpen" direction="ltr" size="268px" append-to-body class="nav-drawer">
    <template #header>
      <img
        class="drawer-brand-logo"
        src="/brand/reading-enviro-logo.png"
        alt="瑞顶环境 READING ENVIRO"
      />
    </template>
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

.layout--rail-narrow {
  --rd-aside-width: 68px;
}

.layout--page-maximized .aside {
  display: none !important;
}

.layout--page-maximized .stage {
  margin-left: 0 !important;
  width: 100% !important;
}

.aside {
  position: fixed;
  top: 0;
  left: 0;
  bottom: 0;
  z-index: 20;
  display: flex;
  box-sizing: border-box;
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
  justify-content: flex-start;
  gap: 8px;
  width: calc(100% - 20px);
  margin: 8px 10px 12px;
  padding: 8px 10px;
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: var(--rd-radius);
  background: transparent;
  color: var(--rd-rail-muted);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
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
  min-height: 62px;
  padding: 0 16px;
  overflow: hidden;
  border-bottom: 1px solid var(--rd-rail-line);
  background: var(--rd-rail);
}

.brand-logo {
  display: block;
  flex: none;
  width: auto;
  max-width: none;
  height: 36px;
  object-fit: contain;
  object-position: left center;
}

.aside--collapsed .brand {
  justify-content: center;
  padding-inline: 0;
}

.stage {
  display: flex;
  width: calc(100% - var(--rd-aside-width));
  height: 100dvh;
  min-width: 0;
  margin-left: var(--rd-aside-width);
  overflow: hidden;
}

.stage-main {
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-gutter: stable;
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
  height: 62px;
  padding: 0 26px;
  border-bottom: 1px solid var(--rd-line);
  background: var(--rd-paper-raised);
  box-shadow: 0 1px 8px rgb(19 32 53 / 0.025);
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
  max-width: 720px;
  margin: 0;
}

.nav-toggle,
.header-brand-logo {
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

.header-brand-logo {
  flex: none;
  width: 36px;
  height: 36px;
  object-fit: contain;
}

.header-search :deep(.el-input__wrapper) {
  min-height: 38px;
  border-radius: 8px;
  background: var(--rd-paper);
  box-shadow: 0 0 0 1px transparent inset;
}

.header-search :deep(.el-input__wrapper:hover),
.header-search :deep(.el-input__wrapper.is-focus) {
  background: var(--rd-paper-raised);
  box-shadow: 0 0 0 1px var(--rd-accent) inset;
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
  animation: rd-rise 180ms ease;
}

@keyframes rd-rise {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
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
  margin-left: auto;
  color: var(--rd-ink-soft);
  font-size: 13px;
}

.bell-badge {
  display: flex;
}

.bell-badge :deep(.el-badge__content) {
  border: 0;
}

.bell-btn,
.fullscreen-btn {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--rd-ink-soft);
  cursor: pointer;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.bell-btn:hover,
.fullscreen-btn:hover {
  background: var(--rd-void);
  color: var(--rd-ink);
}

.fullscreen-btn.is-active {
  color: var(--rd-accent);
  background: var(--rd-accent-soft);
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
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: background-color 160ms ease;
}

.user-trigger:hover {
  background: var(--rd-void);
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
  border: 1px solid var(--rd-accent);
  border-radius: 6px;
  background: var(--rd-accent);
  color: #fff;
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
  .header-brand-logo {
    display: block;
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

.nav-drawer :deep(.el-drawer__header) {
  margin-bottom: 0;
  padding: 16px 16px 12px;
  border-bottom: 1px solid var(--rd-line);
}

.drawer-brand-logo {
  display: block;
  width: auto;
  max-width: 100%;
  height: 34px;
  object-fit: contain;
  object-position: left center;
}

@media (prefers-reduced-motion: reduce) {
  .aside,
  .stage {
    transition: none;
  }

  .search-dropdown {
    animation: none;
  }

  .nav-toggle:active {
    transform: none;
  }
}
</style>
