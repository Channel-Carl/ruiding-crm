<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { AuditLogPublic } from '@ruiding/shared';
import {
  ENTITY_TYPE_LABELS,
  auditActionLabel,
  formatDisplayValue,
  labelOf,
} from '@ruiding/shared';
import { listAuditLogs } from '../../api/foundation';
import { ApiClientError } from '../../api/client';

const route = useRoute();
const router = useRouter();
const items = ref<AuditLogPublic[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const errorMessage = ref('');

const entityType = computed(() => String(route.query.entityType ?? ''));
const accountId = computed(() => String(route.query.accountId ?? ''));
const action = computed(() => String(route.query.action ?? ''));
const from = computed(() => String(route.query.from ?? ''));
const to = computed(() => String(route.query.to ?? ''));

function setQuery(next: Record<string, string | undefined>) {
  const query = { ...route.query, ...next };
  for (const [key, value] of Object.entries(query)) {
    if (!value) delete query[key];
  }
  void router.replace({ query });
}

async function load(cursor?: string) {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await listAuditLogs({
      entityType: entityType.value || undefined,
      accountId: accountId.value || undefined,
      action: action.value || undefined,
      from: from.value || undefined,
      to: to.value || undefined,
      cursor,
    });
    items.value = cursor ? [...items.value, ...data.items] : data.items;
    nextCursor.value = data.page.nextCursor;
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '无法加载操作记录';
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
});
watch([entityType, accountId, action, from, to], () => {
  void load();
});
</script>

<template>
  <el-card>
    <template #header>操作记录</template>
    <div class="filters">
      <el-input :model-value="entityType" placeholder="记录类型" @update:model-value="setQuery({ entityType: $event })" />
      <el-input :model-value="accountId" placeholder="操作人编号" @update:model-value="setQuery({ accountId: $event })" />
      <el-input :model-value="action" placeholder="操作" data-testid="audit-action" @update:model-value="setQuery({ action: $event })" />
      <el-input :model-value="from" placeholder="开始时间" @update:model-value="setQuery({ from: $event })" />
      <el-input :model-value="to" placeholder="结束时间" @update:model-value="setQuery({ to: $event })" />
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading && items.length === 0" :rows="6" animated />
    <el-empty v-else-if="items.length === 0" description="没有匹配的操作记录" />
    <el-table v-else :data="items" data-testid="audit-table">
      <el-table-column prop="createdAt" label="时间" width="200" />
      <el-table-column label="操作">
        <template #default="{ row }">{{ auditActionLabel(row.action) }}</template>
      </el-table-column>
      <el-table-column label="对象类型">
        <template #default="{ row }">{{ labelOf(ENTITY_TYPE_LABELS, row.entityType) }}</template>
      </el-table-column>
      <el-table-column prop="entityId" label="对象编号" width="100" />
      <el-table-column prop="accountId" label="操作人" width="100" />
      <el-table-column label="改了什么">
        <template #default="{ row }">
          <el-empty v-if="row.diffs.length === 0" description="没有字段变化" />
          <ul v-else>
            <li v-for="diff in row.diffs" :key="diff.field">
              {{ diff.field }}：{{ formatDisplayValue(diff.before) }} →
              {{ formatDisplayValue(diff.after) }}
            </li>
          </ul>
        </template>
      </el-table-column>
    </el-table>
    <el-button v-if="nextCursor" :loading="loading" @click="load(nextCursor)">加载更多</el-button>
  </el-card>
</template>

<style scoped>
.filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
</style>
