<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import { listActivities } from '../../../api/work';
import { formatBeijingDateTime } from '../../../lib/beijing-time';

const router = useRouter();

const { data, isPending, isError } = useQuery({
  queryKey: ['home', 'feed'],
  queryFn: () => listActivities({ page: 1, pageSize: 6, sort: 'occurredAt' }),
});

const items = computed(() => data.value?.items ?? []);

function formatWhen(value: string): string {
  return formatBeijingDateTime(value, 'minute').slice(5);
}

function primaryLabel(item: (typeof items.value)[number]): string {
  const labels = [item.organizationName, item.opportunityTitle].filter((value): value is string =>
    Boolean(value?.trim()),
  );
  return labels.join(' · ') || item.contactName || item.subject || '跟进记录';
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
      <h2>近期跟进动态</h2>
      <el-button link type="primary" @click="router.push('/workbench?tab=activities')"
        >查看更多</el-button
      >
    </header>
    <el-skeleton v-if="isPending" :rows="5" animated />
    <el-alert v-else-if="isError" type="error" :closable="false" show-icon title="动态加载失败" />
    <el-empty v-else-if="!items.length" description="暂无近期跟进" />
    <ul v-else class="feed-list">
      <li v-for="item in items" :key="item.id">
        <button type="button" class="feed-row" @click="openItem(item)">
          <span class="marker" aria-hidden="true">
            <span class="dot" />
          </span>
          <span class="feed-content">
            <span class="feed-main">
              <span class="feed-title">{{ primaryLabel(item) }}</span>
            </span>
            <span class="feed-meta">
              <span v-if="item.contactName">联系人：{{ item.contactName }}</span>
              <span>跟进人：{{ item.createdByName }}</span>
              <time>{{ formatWhen(item.occurredAt) }}</time>
            </span>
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
  grid-template-columns: 18px minmax(0, 1fr);
  gap: 0 10px;
  align-items: stretch;
  width: 100%;
  padding: 8px 0;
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
  top: 12px;
}

.feed-list li:last-child .marker::before {
  bottom: calc(100% - 12px);
}

.dot {
  position: absolute;
  top: 8px;
  left: 50%;
  z-index: 1;
  width: 9px;
  height: 9px;
  transform: translateX(-50%);
  border-radius: 50%;
  background: var(--rd-accent);
  box-shadow: 0 0 0 3px var(--rd-paper-raised);
}

.feed-content {
  min-width: 0;
}

.feed-main,
.feed-meta {
  display: flex;
  align-items: center;
  min-width: 0;
}

.feed-main {
  min-height: 24px;
}

.feed-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}

.feed-row:hover .feed-title {
  color: var(--rd-accent);
}

.feed-meta {
  gap: 0;
  margin-top: 3px;
  color: var(--rd-muted);
  font-size: 11px;
  white-space: nowrap;
}

.feed-meta > span + span::before {
  content: '·';
  margin: 0 7px;
  color: var(--rd-line-strong);
}

.feed-meta time {
  margin-left: auto;
  padding-left: 8px;
  font-family: var(--rd-mono);
}
</style>
