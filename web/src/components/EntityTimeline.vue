<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { TimelineEvent, TimelineRootType } from '@ruiding/shared';
import { timelineEventTitleLabel } from '@ruiding/shared';
import { getTimeline } from '../api/work';
import { formatApiError, parseContentLoadFailure } from '../lib/api-error';
import { resolveTimelineEventLink } from '../lib/timeline-link';

const props = withDefaults(
  defineProps<{
    entityType: TimelineRootType;
    entityId: number;
    limit?: number;
    title?: string;
    excludeEventTypes?: string[];
    emptyText?: string;
    variant?: 'card' | 'plain';
  }>(),
  {
    limit: 10,
    title: '相关动态',
    excludeEventTypes: () => [],
    emptyText: '暂无相关动态',
    variant: 'card',
  },
);

const router = useRouter();
const loading = ref(false);
const loadingMore = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const items = ref<TimelineEvent[]>([]);
const nextCursor = ref<string | null>(null);

const CATEGORY_TAGS: Record<string, { label: string; className: string }> = {
  work: { label: '跟进', className: 'tag-work' },
  opportunity: { label: '商机', className: 'tag-opportunity' },
  contract: { label: '合同', className: 'tag-contract' },
  asset: { label: '设备', className: 'tag-asset' },
  service: { label: '售后', className: 'tag-service' },
};

const excludeSet = computed(() => new Set(props.excludeEventTypes));

async function load(append = false) {
  if (!props.entityId) return;
  if (append) loadingMore.value = true;
  else {
    loading.value = true;
    errorMessage.value = '';
    forbiddenEmpty.value = false;
  }
  try {
    const data = await getTimeline({
      entityType: props.entityType,
      entityId: props.entityId,
      limit: props.limit,
      cursor: append ? nextCursor.value ?? undefined : undefined,
    });
    const filtered = data.items.filter((item) => !excludeSet.value.has(item.eventType));
    items.value = append ? [...items.value, ...filtered] : filtered;
    nextCursor.value = data.nextCursor;
  } catch (error) {
    if (!append) {
      const failure = parseContentLoadFailure(error, '无法加载相关动态');
      errorMessage.value = failure.errorMessage;
      forbiddenEmpty.value = failure.forbiddenEmpty;
      items.value = [];
      nextCursor.value = null;
    } else {
      errorMessage.value = formatApiError(error, '加载更多失败');
    }
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
}

watch(
  () => [props.entityType, props.entityId, props.limit, props.excludeEventTypes.join(',')],
  () => load(),
  { immediate: true },
);

function categoryTag(category: string) {
  return CATEGORY_TAGS[category] ?? { label: '动态', className: 'tag-work' };
}

function displayTitle(value: string): string {
  return timelineEventTitleLabel(value);
}

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(5, 16).replace('T', ' ');
  const now = new Date();
  const hm = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, now)) return `今天 ${hm}`;
  if (sameDay(date, yesterday)) return `昨天 ${hm}`;
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${hm}`;
}

function openEvent(item: TimelineEvent) {
  void router.push(resolveTimelineEventLink(item));
}

defineExpose({ reload: () => load() });
</script>

<template>
  <section
    class="entity-timeline"
    :class="{ 'entity-timeline--plain': variant === 'plain' }"
    :aria-label="title"
  >
    <div class="entity-timeline__head">
      <h3>{{ title }}</h3>
    </div>
    <el-skeleton v-if="loading" :rows="4" animated />
    <el-alert
      v-else-if="errorMessage"
      :title="errorMessage"
      type="error"
      :closable="false"
      show-icon
    />
    <p v-else-if="forbiddenEmpty" class="entity-timeline__empty">暂无</p>
    <p v-else-if="items.length === 0" class="entity-timeline__empty">{{ emptyText }}</p>
    <ul v-else class="feed-list">
      <li v-for="item in items" :key="item.eventId" :class="{ 'is-voided': item.isVoided }">
        <span class="feed-dot" :class="categoryTag(item.category).className" />
        <div class="feed-main">
          <div class="feed-row">
            <el-button link class="feed-title" @click="openEvent(item)">
              {{ displayTitle(item.title) }}
            </el-button>
            <span class="feed-tag" :class="categoryTag(item.category).className">
              {{ categoryTag(item.category).label }}
            </span>
            <small>{{ formatWhen(item.occurredAt) }}</small>
          </div>
          <p v-if="item.summary" class="feed-summary">{{ item.summary }}</p>
        </div>
      </li>
    </ul>
    <div v-if="nextCursor && items.length" class="entity-timeline__more">
      <el-button size="small" plain :loading="loadingMore" @click="load(true)">加载更多</el-button>
    </div>
  </section>
</template>

<style scoped>
.entity-timeline {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: #fff;
  min-width: 0;
}

.entity-timeline--plain {
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
}

.entity-timeline__head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.entity-timeline__empty {
  margin: 0;
  padding: 2px 0 4px;
  color: var(--rd-muted);
  font-size: 12px;
}

.entity-timeline__more {
  padding-top: 4px;
}

.feed-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.feed-list li {
  display: flex;
  gap: 8px;
  min-width: 0;
  padding: 4px 0;
}

.feed-list li.is-voided {
  opacity: 0.65;
}

.feed-dot {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  margin-top: 5px;
  border-radius: 50%;
  background: var(--rd-muted);
}

.feed-dot.tag-work {
  background: #1a7f37;
}

.feed-dot.tag-opportunity {
  background: #1f6feb;
}

.feed-dot.tag-contract {
  background: #b7791f;
}

.feed-dot.tag-asset {
  background: #6941c6;
}

.feed-dot.tag-service {
  background: #d93025;
}

.feed-main {
  flex: 1;
  min-width: 0;
}

.feed-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.feed-title {
  flex: 1;
  min-width: 0;
  height: auto;
  justify-content: flex-start;
  padding: 1px 0;
  color: var(--rd-ink);
  font-size: 13px;
  text-align: left;
  white-space: normal;
}

.feed-title:hover {
  color: var(--rd-accent-strong);
}

.feed-tag {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 18px;
}

.feed-tag.tag-work {
  background: color-mix(in srgb, #1a7f37 10%, #fff);
  color: #1a7f37;
}

.feed-tag.tag-opportunity {
  background: color-mix(in srgb, #1f6feb 10%, #fff);
  color: #1f6feb;
}

.feed-tag.tag-contract {
  background: color-mix(in srgb, #b7791f 12%, #fff);
  color: #b7791f;
}

.feed-tag.tag-asset {
  background: color-mix(in srgb, #6941c6 10%, #fff);
  color: #6941c6;
}

.feed-tag.tag-service {
  background: color-mix(in srgb, #d93025 10%, #fff);
  color: #d93025;
}

.feed-row small {
  flex-shrink: 0;
  color: var(--rd-muted);
  font-family: var(--rd-mono);
  font-size: 11px;
}

.feed-summary {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  color: var(--rd-muted);
  font-size: 12px;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
</style>
