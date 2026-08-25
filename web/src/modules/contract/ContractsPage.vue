<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ContractPublic } from '@ruiding/shared';
import { createContract, listContracts } from '../../api/contract';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('contract'));

const items = ref<ContractPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const editorOpen = ref(false);
const form = ref({ title: '', amountCentsYuan: '', opportunityIds: '' });

const q = computed(() => String(route.query.q ?? ''));
const statusFilter = computed(() => String(route.query.status ?? ''));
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
    const data = await listContracts({
      q: q.value || undefined,
      status: statusFilter.value || undefined,
      page: page.value,
      pageSize: 20,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载合同';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch([q, statusFilter, page], load);

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
}

async function onCreate() {
  try {
    const created = await createContract({
      title: form.value.title,
      amountCents: Math.round(Number(form.value.amountCentsYuan) * 100),
      opportunityIds: form.value.opportunityIds
        ? form.value.opportunityIds.split(',').map((part) => Number(part.trim())).filter(Boolean)
        : [],
    });
    editorOpen.value = false;
    void router.push(`/contracts/${created.id}`);
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '创建失败';
  }
}

const STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  signed: '已签署',
  performing: '履约中',
  completed: '已完成',
  cancelled: '已作废',
};
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>合同</span>
        <el-button v-if="canEdit" type="primary" @click="editorOpen = true">新建合同</el-button>
      </div>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索编号/标题"
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-select :model-value="statusFilter" placeholder="状态" clearable @update:model-value="setQuery({ status: $event ?? '', page: 1 })">
        <el-option v-for="(label, key) in STATUS_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="items.length === 0" description="没有匹配的合同" />
    <el-table v-else :data="items" @row-click="(row: ContractPublic) => router.push(`/contracts/${row.id}`)">
      <el-table-column prop="contractNo" label="合同号" width="140" />
      <el-table-column prop="title" label="标题" min-width="200" />
      <el-table-column label="状态" width="100">
        <template #default="{ row }">{{ STATUS_LABELS[row.status as string] ?? row.status }}</template>
      </el-table-column>
      <el-table-column label="金额（元）" width="130">
        <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
      </el-table-column>
      <el-table-column prop="signDate" label="签约日期" width="120">
        <template #default="{ row }">{{ row.signDate ?? '—' }}</template>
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

    <el-dialog v-model="editorOpen" title="新建合同（草稿）" width="520px">
      <el-form label-position="top">
        <el-form-item label="标题"><el-input v-model="form.title" /></el-form-item>
        <el-form-item label="含税总金额（元）"><el-input v-model="form.amountCentsYuan" /></el-form-item>
        <el-form-item label="关联商机 ID（逗号分隔，可空）"><el-input v-model="form.opportunityIds" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreate">创建草稿</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<style scoped>
.header-row,
.filters {
  display: flex;
  gap: 12px;
  align-items: center;
}
.header-row {
  justify-content: space-between;
  margin-bottom: 0;
}
.filters {
  margin-bottom: 12px;
}
</style>
