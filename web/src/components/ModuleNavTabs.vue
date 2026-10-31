<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';

export interface NavTabItem {
  label: string;
  path: string;
  count?: number;
}

const props = defineProps<{
  tabs: NavTabItem[];
}>();

const route = useRoute();
const router = useRouter();

const currentPath = computed(() => route.path);

function isActive(tabPath: string): boolean {
  if (currentPath.value === tabPath) return true;
  return currentPath.value.startsWith(`${tabPath}/`);
}

function onSelect(tab: NavTabItem) {
  if (route.path !== tab.path) {
    void router.push(tab.path);
  }
}
</script>

<template>
  <nav class="module-nav-tabs" aria-label="模块子导航">
    <button
      v-for="tab in tabs"
      :key="tab.path"
      type="button"
      class="module-nav-tab"
      :class="{ 'module-nav-tab--active': isActive(tab.path) }"
      @click="onSelect(tab)"
    >
      <span class="tab-label">{{ tab.label }}</span>
      <span v-if="typeof tab.count === 'number'" class="tab-badge">{{ tab.count }}</span>
    </button>
  </nav>
</template>

<style scoped>
.module-nav-tabs {
  display: inline-flex;
  box-sizing: border-box;
  max-width: 100%;
  overflow-x: auto;
  align-items: center;
  gap: 2px;
  padding: 3px;
  margin-bottom: 16px;
  background-color: var(--rd-void, #edf2f7);
  border: 1px solid var(--rd-line, #d8e0eb);
  border-radius: var(--rd-radius-lg, 8px);
  user-select: none;
}

.module-nav-tab {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 14px;
  border: none;
  border-radius: calc(var(--rd-radius-lg, 8px) - 2px);
  background: transparent;
  color: var(--rd-ink-soft, #46556d);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease-in-out;
  white-space: nowrap;
}

.module-nav-tab:hover:not(.module-nav-tab--active) {
  color: var(--rd-ink, #132035);
  background-color: rgba(255, 255, 255, 0.5);
}

.module-nav-tab--active {
  background-color: var(--rd-paper-raised, #ffffff);
  color: var(--rd-accent, #1468dc);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(19, 32, 53, 0.08), 0 1px 2px rgba(19, 32, 53, 0.04);
}

.tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 8px;
  background-color: var(--rd-accent-soft, #eaf2ff);
  color: var(--rd-accent, #1468dc);
}
</style>
