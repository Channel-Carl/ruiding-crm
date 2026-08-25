<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { InstallmentWithDerived } from '@ruiding/shared';
import { listInstallments } from '../../api/contract';
import { listContracts } from '../../api/contract';
import { ApiClientError } from '../../api/client';

const route = useRoute();
const router = useRouter();

const rows = ref<Array<InstallmentWithDerived & { contractNo: string; contractTitle: string }>>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');

const statusFilter = computed(() => String(route.query.status ?? 'overdue'));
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
    const contracts = await listContracts({ pageSize: 100 });
    const all: Array<InstallmentWithDerived & { contractNo: string; contractTitle: string }> = [];
    for (const contract of contracts.items) {
      const feed = await listInstallments(contract.id);
      for (const installment of feed.items) {
        all.push({ ...installment, contractNo: contract.contractNo, contractTitle: contract.title });
      }
    }
    const filtered =
      statusFilter.value === 'all'
        ? all
        : all.filter((row) => row.status === statusFilter.value);
    filtered.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.id - b.id));
    rows.value = filtered;
    total.value = filtered.length;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载回款台账';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch([statusFilter, page], load);

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
}
</script>

<template>
  <el-card>
    <template #header>
      <span>回款台账</span>
    </template>
    <div class="filters">
      <el-select :model-value="statusFilter" @update:model-value="setQuery({ status: $event ?? '', page: 1 })">
        <el-option label="逾期优先" value="overdue" />
        <el-option label="待回款" value="due" />
        <el-option label="部分回款" value="partial" />
        <el-option label="已结清" value="paid" />
        <el-option label="全部" value="all" />
      </el-select>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="rows.length === 0" description="没有匹配的回款期次" />
    <el-table v-else :data="rows" size="small">
      <el-table-column prop="contractNo" label="合同号" width="140" />
      <el-table-column prop="name" label="期次" min-width="140" />
      <el-table-column prop="dueDate" label="到期日" width="110" />
      <el-table-column label="应收（元）" width="120">
        <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
      </el-table-column>
      <el-table-column label="实收（元）" width="120">
        <template #default="{ row }">{{ yuan(row.receivedCents) }}</template>
      </el-table-column>
      <el-table-column label="未收（元）" width="120">
        <template #default="{ row }">{{ yuan(row.outstandingCents) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">{{ row.status }}<template v-if="row.overdueDays">（{{ row.overdueDays }}天）</template></template>
      </el-table-column>
      <el-table-column label="操作" width="90">
        <template #default="{ row }">
          <el-button link type="primary" @click="router.push(`/contracts/${row.contractId}`)">合同</el-button>
        </template>
      </el-table-column>
    </el-table>
  </el-card>
</template>

<style scoped>
.filters {
  margin-bottom: 12px;
}
</style>
