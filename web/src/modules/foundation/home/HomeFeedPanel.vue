<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import { ACTIVITY_TYPE_LABELS, labelOf } from '@ruiding/shared';
import { listActivities } from '../../../api/work';

const router = useRouter();

const { data, isPending, isError } = useQuery({
  queryKey: ['home', 'feed'],
  queryFn: () => listActivities({ page: 1, pageSize: 8, sort: 'occurredAt' }),
});

const items = computed(() => data.value?.items ?? []);

const TONE_COLORS: Record<string, string> = {
  cyan: '#14b8a6',
  blue: '#3b82f6',
  orange: '#f59e0b',
  purple: '#8b5cf6',
  green: '#22c55e',
  gray: '#94a3b8',
};

const TYPE_TONES: Record<string, keyof typeof TONE_COLORS> = {
  phone: 'cyan',
  wechat: 'cyan',
  email: 'cyan',
  visit: 'blue',
  demo: 'blue',
  proposal: 'orange',
  tender: 'orange',
  meeting: 'purple',
  service: 'purple',
  contract: 'green',
  delivery: 'green',
  note: 'gray',
};

function toneOf(type: string): keyof typeof TONE_COLORS {
  return TYPE_TONES[type] ?? 'gray';
}

function toneColor(type: string): string {
  return TONE_COLORS[toneOf(type)] ?? '#94a3b8';
}

function formatWhen(value: string): string {
  return value.replace('T', ' ').slice(5, 16);
}

function openItem(item: (typeof items.value)[number]) {
  if (item.opportunityId) {
    void router.push(`/opportunities/${item.opportunityId}`);
    return;
  }
  if (item.organizationUnitId) {
    void router.push(`/customer-map?id=${item.organizationUnitId}`);
    return;
  }
  void router.push('/workbench?tab=activities');
}
</script>

<template>
  <section class="panel">
    <header class="panel-head">
      <h2>近期项目动态</h2>
      <el-button link type="primary" @click="router.push('/workbench?tab=activities')">查看更多</el-button>
    </header>
    <el-skeleton v-if="isPending" :rows="5" animated />
    <el-alert v-else-if="isError" type="error" :closable="false" show-icon title="动态加载失败" />
    <el-empty v-else-if="!items.length" description="暂无近期跟进" />
    <ul v-else class="feed-list">
      <li v-for="item in items" :key="item.id">
        <button type="button" class="feed-row" @click="openItem(item)">
          <time>{{ formatWhen(item.occurredAt) }}</time>
          <span class="marker" aria-hidden="true">
            <span class="dot" :style="{ background: toneColor(item.type) }" />
          </span>
          <span class="feed-title">{{ item.subject || item.content || '跟进记录' }}</span>
          <span
            class="feed-tag"
            :style="{ background: `color-mix(in srgb, ${toneColor(item.type)} 12%, #fff)`, color: toneColor(item.type) }"
          >
            {{ labelOf(ACTIVITY_TYPE_LABELS, item.type) }}
          </span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  padding: 18px 20px;
  border: 1px solid var(--rd-line);
  border-radius: 12px;
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.panel-head h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.feed-list {
  flex: 1;
  margin: 0;
  padding: 0;
  list-style: none;
}

.feed-row {
  position: relative;
  display: grid;
  grid-template-columns: 84px 18px minmax(0, 1fr) auto;
  gap: 0 12px;
  align-items: center;
  width: 100%;
  padding: 9px 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.marker {
  position: relative;
  align-self: stretch;
}

.marker::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 1px;
  transform: translateX(-50%);
  background: var(--rd-line);
}

.feed-list li:first-child .marker::before {
  top: 13px;
}

.feed-list li:last-child .marker::before {
  bottom: calc(100% - 13px);
}

.dot {
  position: absolute;
  top: 9px;
  left: 50%;
  z-index: 1;
  width: 9px;
  height: 9px;
  transform: translateX(-50%);
  border-radius: 50%;
  box-shadow: 0 0 0 3px var(--rd-paper-raised);
}

.feed-row time {
  color: var(--rd-muted);
  font-size: 12px;
  font-family: var(--rd-mono);
}

.feed-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.feed-row:hover .feed-title {
  color: var(--rd-accent);
}

.feed-tag {
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}
</style>
