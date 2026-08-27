<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { TimelineResult } from '../../api/work';
import { getTimeline } from '../../api/work';
import { ApiClientError } from '../../api/client';

const props = defineProps<{ orgId: number }>();
const router = useRouter();
const loading = ref(false);
const errorMessage = ref('');
const items = ref<TimelineResult['items']>([]);

const CATEGORY_TAGS: Record<string, { label: string; className: string }> = {
  work: { label: '跟进', className: 'tag-work' },
  opportunity: { label: '商机', className: 'tag-opportunity' },
  contract: { label: '合同', className: 'tag-contract' },
  asset: { label: '设备', className: 'tag-asset' },
  service: { label: '售后', className: 'tag-service' },
};

const EVENT_TITLE_LABELS: Array<readonly [string, string]> = [
  ['asset.delivery', '设备发货'],
  ['asset.created', '新增设备'],
  ['asset.accepted', '设备验收'],
  ['contract.receipt', '登记回款'],
  ['contract.created', '新建合同'],
  ['contract.signed', '合同签署'],
  ['opportunity.created', '新建销售机会'],
  ['opp.created', '新建销售机会'],
  ['stage.solution_proposed', '推进技术方案'],
  ['task.created', '新建待办'],
  ['task.cancelled', '取消待办'],
  ['task.completed', '完成待办'],
];

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await getTimeline({ entityType: 'organization_unit', entityId: props.orgId, limit: 8 });
    items.value = data.items;
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '无法加载近期动态';
  } finally {
    loading.value = false;
  }
}

watch(() => props.orgId, load, { immediate: true });

function categoryTag(category: string) {
  return CATEGORY_TAGS[category] ?? { label: '动态', className: 'tag-work' };
}

function displayTitle(value: string): string {
  const normalized = value.trim().toLowerCase();
  const matched = EVENT_TITLE_LABELS.find(([prefix]) => normalized.startsWith(prefix));
  if (!matched) return value;
  const identifier = value.match(/(?:#\d+|RD\d+)/i)?.[0];
  return identifier ? `${matched[1]} · ${identifier}` : matched[1];
}

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(5, 16).replace('T', ' ');
  const now = new Date();
  const hm = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, now)) return `今天 ${hm}`;
  if (sameDay(date, yesterday)) return `昨天 ${hm}`;
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${hm}`;
}
</script>

<template>
  <section class="panel-card" aria-label="近期动态">
    <div class="panel-head">
      <h3>近期动态</h3>
    </div>
    <el-skeleton v-if="loading" :rows="4" animated />
    <el-alert v-else-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <p v-else-if="items.length === 0" class="panel-empty">暂无动态，写一条跟进就会出现在这里</p>
    <ul v-else class="feed-list">
      <li v-for="item in items" :key="item.eventId">
        <span class="feed-dot" :class="categoryTag(item.category).className"></span>
        <div class="feed-main">
          <div class="feed-row">
            <el-button link class="feed-title" @click="router.push(item.link)">{{ displayTitle(item.title) }}</el-button>
            <span class="feed-tag" :class="categoryTag(item.category).className">{{ categoryTag(item.category).label }}</span>
            <small>{{ formatWhen(item.occurredAt) }}</small>
          </div>
          <p v-if="item.summary" class="feed-summary">{{ item.summary }}</p>
        </div>
      </li>
    </ul>
    <el-button class="panel-action" size="small" plain @click="router.push('/workbench')">查看全部</el-button>
  </section>
</template>

<style scoped>
.panel-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: #fff;
  min-width: 0;
  min-height: 200px;
}

.panel-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.panel-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.panel-action {
  width: 100%;
  margin-top: auto;
  margin-left: 0;
}

.panel-action.el-button + .el-button {
  margin-left: 0;
}

.panel-empty {
  margin: 0;
  padding: 2px 0 4px;
  color: var(--rd-muted);
  font-size: 12px;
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
