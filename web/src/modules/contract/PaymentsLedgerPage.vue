<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ContractReceivablePublic } from '@ruiding/shared';
import { listContractReceivables } from '../../api/contract';
import { ApiClientError } from '../../api/client';

const route = useRoute();
const router = useRouter();

const rows = ref<ContractReceivablePublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');

const outstandingOnly = computed(() => route.query.outstandingOnly !== 'false');
const q = computed(() => String(route.query.q ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);

function setQuery(next: Record<string, string | number | undefined>) {
  const merged = { ...route.query, ...next };
  for (const [key, value] of Object.entries(merged)) {
    if (value === '' || value === undefined) delete merged[key];
  }
  void router.replace({ query: merged });
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await listContractReceivables({
      q: q.value || undefined,
      outstandingOnly: outstandingOnly.value ? 'true' : 'false',
      page: page.value,
      pageSize: 20,
    });
    rows.value = data.items;
    total.value = data.total;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载应收货款';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch([outstandingOnly, q, page], load);

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
}
</script>

<template>
  <el-card>
    <template #header>
      <span>应收货款</span>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索合同号/标题"
        style="width: 220px"
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-checkbox
        :model-value="outstandingOnly"
        @update:model-value="setQuery({ outstandingOnly: $event ? undefined : 'false', page: 1 })"
      >
        只显示未收清
      </el-checkbox>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="rows.length === 0" description="没有匹配的合同" />
    <el-table v-else :data="rows" size="small" @row-click="(row: ContractReceivablePublic) => router.push(`/contracts/${row.id}`)">
      <el-table-column prop="contractNo" label="合同号" width="130" />
      <el-table-column prop="title" label="标题" min-width="180" />
      <el-table-column label="合同金额（元）" width="130">
        <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
      </el-table-column>
      <el-table-column label="已到款（元）" width="120">
        <template #default="{ row }">{{ yuan(row.receivedTotalCents) }}</template>
      </el-table-column>
      <el-table-column label="未收（元）" width="120">
        <template #default="{ row }">
          <span :class="{ 'text-alert': row.outstandingCents > 0 }">{{ yuan(row.outstandingCents) }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="signDate" label="签约日" width="110" />
      <el-table-column label="操作" width="90">
        <template #default="{ row }">
          <el-button link type="primary" @click.stop="router.push(`/contracts/${row.id}`)">合同</el-button>
        </template>
      </el-table-column>
    </el-table>
    <el-pagination
      v-if="total > 20"
      layout="prev, pager, next"
      :total="total"
      :page-size="20"
      :current-page="page"
      @current-change="setQuery({ page: $event })"
    />
  </el-card>
</template>

<style scoped>
.filters {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.text-alert {
  color: var(--rd-alert);
  font-weight: 600;
}
</style>
