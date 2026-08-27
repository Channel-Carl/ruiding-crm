<script setup lang="ts">
import { useRouter } from 'vue-router';
import type { DashboardWarrantyPreview } from '@ruiding/shared';

defineProps<{
  items: DashboardWarrantyPreview[];
}>();

const router = useRouter();

function openAsset(id: number) {
  void router.push(`/assets/${id}`);
}
</script>

<template>
  <section class="panel">
    <header class="panel-head">
      <h2>即将过保设备 <span class="head-sub">（30 天内）</span></h2>
      <el-button link type="primary" @click="router.push('/assets?warrantyExpiring=true')">查看全部</el-button>
    </header>
    <el-empty v-if="!items.length" description="30 天内暂无过保设备" />
    <ul v-else class="list">
      <li v-for="item in items" :key="item.id">
        <button type="button" class="row" @click="openAsset(item.id)">
          <div class="main">
            <strong>{{ item.brand }} {{ item.model }}</strong>
            <span class="sub">{{ item.organizationName ?? '未填写安装单位' }}</span>
          </div>
          <span class="due">过保日期：{{ item.warrantyUntil }}</span>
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
  margin-bottom: 6px;
}

.panel-head h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.head-sub {
  color: var(--rd-muted);
  font-size: 12px;
  font-weight: 400;
}

.list {
  flex: 1;
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 11px 4px;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 55%, transparent);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.list li:last-child .row {
  border-bottom: 0;
}

.main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.main strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}

.row:hover .main strong {
  color: var(--rd-accent);
}

.sub {
  overflow: hidden;
  color: var(--rd-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.due {
  flex: none;
  color: var(--rd-watch);
  font-size: 12px;
  font-family: var(--rd-mono);
  white-space: nowrap;
}
</style>
