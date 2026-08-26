<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterView, useRoute, useRouter } from 'vue-router';
import { getUnreadNotificationCount } from '../api/notification';
import { globalSearch } from '../api/search';
import type { SearchHit } from '@ruiding/shared';
import { useAuthStore } from '../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const displayName = computed(() => auth.account?.displayName ?? '');

const searchQuery = ref('');
const searchHits = ref<SearchHit[]>([]);
const searchOpen = ref(false);
let searchTimer: ReturnType<typeof setTimeout> | null = null;

watch(searchQuery, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  const trimmed = value.trim();
  if (!trimmed) {
    searchHits.value = [];
    searchOpen.value = false;
    return;
  }
  // 6C: debounce 300ms before hitting /api/v1/search.
  searchTimer = setTimeout(async () => {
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

async function onLogout() {
  await auth.logout();
  await router.replace('/login');
}
</script>

<template>
  <el-container class="layout">
    <el-aside width="232px" class="aside">
      <div class="brand">
        <span class="brand-name">瑞顶</span>
        <span class="brand-sub">作战台</span>
      </div>
      <el-menu router :key="activeMenu" :default-active="activeMenu" class="side-menu">
        <el-menu-item-group title="作战">
          <el-menu-item index="/">首页</el-menu-item>
          <el-menu-item v-if="auth.canView('work')" index="/workbench">跟进与待办</el-menu-item>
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
        </el-menu-item-group>
        <el-menu-item-group
          v-if="auth.canView('customer_map') || auth.canView('research') || auth.canView('opportunity')"
          title="客户"
        >
          <el-menu-item v-if="auth.canView('customer_map')" index="/customer-map">客户地图</el-menu-item>
          <el-menu-item v-if="auth.canView('customer_map')" index="/contacts">联系人</el-menu-item>
          <!-- slice-06: single sales object; legacy research permission keeps access (§2.4). -->
          <el-menu-item
            v-if="auth.canView('opportunity') || auth.canView('research')"
            index="/opportunities"
          >
            销售机会
          </el-menu-item>
        </el-menu-item-group>
        <el-menu-item-group
          v-if="auth.canView('contract') || auth.canView('asset') || auth.canView('service')"
          title="成交后"
        >
          <el-menu-item v-if="auth.canView('contract')" index="/contracts">合同</el-menu-item>
          <el-menu-item v-if="auth.canView('contract')" index="/payments">应收货款</el-menu-item>
          <el-menu-item v-if="auth.canView('asset')" index="/assets">设备台账</el-menu-item>
          <el-menu-item v-if="auth.canView('service')" index="/service-cases">售后中心</el-menu-item>
        </el-menu-item-group>
        <el-menu-item-group title="配置">
          <el-menu-item index="/system/products">产品型号</el-menu-item>
          <el-menu-item index="/system/topics">研究方向</el-menu-item>
          <el-menu-item v-if="auth.canView('system')" index="/system/accounts">账号管理</el-menu-item>
          <el-menu-item v-if="auth.canView('system')" index="/system/audit">操作记录</el-menu-item>
        </el-menu-item-group>
      </el-menu>
    </el-aside>
    <el-container>
      <el-header class="header">
        <span class="header-kicker">科研仪器销售</span>
        <div class="header-search">
          <el-input
            v-model="searchQuery"
            data-testid="global-search"
            placeholder="搜索老师 / 机构 / 合同号 / 序列号"
            clearable
            @keyup.enter="onSearchEnter"
            @focus="searchHits.length && (searchOpen = true)"
          />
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
          <span>{{ displayName }}</span>
          <el-button type="primary" link @click="onLogout">退出</el-button>
        </div>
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
  overflow-x: hidden;
  overflow-y: auto;
  background: var(--rd-rail);
  color: var(--rd-rail-ink);
}

.brand {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 20px 20px 12px;
}

.brand-name {
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.04em;
  line-height: 1.1;
}

.brand-sub {
  color: color-mix(in srgb, var(--rd-rail-ink) 62%, transparent);
  font-size: 12px;
}

.side-menu {
  --el-menu-bg-color: transparent;
  --el-menu-text-color: var(--rd-rail-ink);
  --el-menu-hover-bg-color: rgb(255 255 255 / 0.06);
  --el-menu-active-color: #fff;
  border-right: 0;
  background: transparent;
}

.side-menu :deep(.el-menu-item-group__title) {
  padding: 18px 20px 6px;
  color: color-mix(in srgb, var(--rd-rail-ink) 48%, transparent);
  font-size: 12px;
  font-weight: 500;
}

.side-menu :deep(.el-menu-item) {
  height: 40px;
  margin: 0 8px;
  border-radius: 6px;
  line-height: 40px;
}

.side-menu :deep(.el-menu-item.is-active) {
  background: color-mix(in srgb, var(--rd-accent) 78%, #000);
  font-weight: 500;
}

.menu-badge :deep(.el-badge__content) {
  transform: translateY(-50%) translateX(4px);
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  height: 56px;
  padding: 0 24px;
  border-bottom: 1px solid var(--rd-line);
  background: var(--rd-paper-raised);
}

.header-kicker {
  color: var(--rd-muted);
  font-size: 13px;
}

.header-search {
  position: relative;
  flex: 1;
  max-width: 380px;
}

.search-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 30;
  max-height: 320px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: var(--rd-paper-raised);
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.12);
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
  background: color-mix(in srgb, var(--rd-accent) 10%, transparent);
}

.hit-type {
  flex: none;
  color: var(--rd-muted);
  font-size: 11px;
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
  align-items: center;
  gap: 8px;
  color: var(--rd-ink-soft);
  font-size: 13px;
}

@media (max-width: 800px) {
  .aside {
    width: 168px !important;
  }

  .header-kicker {
    display: none;
  }
}

@media (max-width: 480px) {
  .header {
    padding: 0 12px;
  }

  .header-search {
    order: 3;
    flex-basis: 100%;
    max-width: none;
  }

  .header {
    flex-wrap: wrap;
    height: auto;
    padding-top: 8px;
    padding-bottom: 8px;
    row-gap: 8px;
  }
}
</style>
