<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ProcurementNeedPublic } from '@ruiding/shared';
import { createNeed, listNeeds } from '../../api/research';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('research'));

const items = ref<ProcurementNeedPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const editorOpen = ref(false);
const form = ref({
  title: '',
  organizationUnitId: '',
  researchProjectId: '',
  primaryContactId: '',
  budgetStatus: 'unknown',
  budgetCentsYuan: '',
  expectedPurchaseDate: '',
  procurementMethod: 'undecided',
  researchPurpose: '',
  technicalRequirements: '',
});

const q = computed(() => String(route.query.q ?? ''));
const statusFilter = computed(() => String(route.query.status ?? ''));
const budgetStatus = computed(() => String(route.query.budgetStatus ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);

function setQuery(next: Record<string, string | number | undefined>) {
  const query = { ...route.query, ...next };
  for (const [key, value] of Object.entries(query)) {
    if (value === '' || value === undefined) delete query[key];
  }
  void router.replace({ query });
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await listNeeds({
      q: q.value || undefined,
      status: statusFilter.value || undefined,
      budgetStatus: budgetStatus.value || undefined,
      page: page.value,
      pageSize: 20,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载采购需求';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch([q, statusFilter, budgetStatus, page], load);

function yuanToCents(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

async function onCreate() {
  try {
    await createNeed({
      title: form.value.title,
      organizationUnitId: Number(form.value.organizationUnitId),
      researchProjectId: form.value.researchProjectId ? Number(form.value.researchProjectId) : null,
      primaryContactId: form.value.primaryContactId ? Number(form.value.primaryContactId) : null,
      budgetStatus: form.value.budgetStatus,
      budgetCents: yuanToCents(form.value.budgetCentsYuan),
      expectedPurchaseDate: form.value.expectedPurchaseDate || null,
      procurementMethod: form.value.procurementMethod,
      researchPurpose: form.value.researchPurpose || null,
      technicalRequirements: form.value.technicalRequirements || null,
    });
    editorOpen.value = false;
    await load();
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '创建失败，请重试';
  }
}

const STATUS_LABELS: Record<string, string> = {
  identified: '已识别',
  validating: '验证中',
  active: '推进中',
  fulfilled: '已完结',
  cancelled: '已取消',
};

const BUDGET_LABELS: Record<string, string> = {
  unknown: '未知',
  applying: '申请中',
  pending: '待批复',
  approved: '已批复',
  available: '可用',
  insufficient: '不足',
  cancelled: '已取消',
};

const METHOD_LABELS: Record<string, string> = {
  undecided: '未定',
  direct: '直接采购',
  inquiry: '询价',
  competitive: '竞争性谈判',
  tender: '招标',
  other: '其他',
};
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>采购需求</span>
        <el-button v-if="canEdit" type="primary" @click="editorOpen = true">新建需求</el-button>
      </div>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索标题/研究目的/技术要求"
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-select :model-value="statusFilter" placeholder="状态" clearable @update:model-value="setQuery({ status: $event ?? '', page: 1 })">
        <el-option v-for="(label, key) in STATUS_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
      <el-select :model-value="budgetStatus" placeholder="预算状态" clearable @update:model-value="setQuery({ budgetStatus: $event ?? '', page: 1 })">
        <el-option v-for="(label, key) in BUDGET_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="items.length === 0" description="没有匹配的采购需求" />
    <el-table v-else :data="items" @row-click="(row: ProcurementNeedPublic) => router.push(`/research/needs/${row.id}`)">
      <el-table-column prop="title" label="需求名称" min-width="200" />
      <el-table-column label="状态" width="100">
        <template #default="{ row }">{{ STATUS_LABELS[row.status as string] ?? row.status }}</template>
      </el-table-column>
      <el-table-column label="预算状态" width="100">
        <template #default="{ row }">{{ BUDGET_LABELS[row.budgetStatus as string] ?? row.budgetStatus }}</template>
      </el-table-column>
      <el-table-column label="预算（元）" width="120">
        <template #default="{ row }">
          {{ row.budgetCents === null ? '未知' : (row.budgetCents / 100).toLocaleString() }}
        </template>
      </el-table-column>
      <el-table-column label="预计采购日期" width="130">
        <template #default="{ row }">{{ row.expectedPurchaseDate ?? '未知' }}</template>
      </el-table-column>
      <el-table-column label="采购方式" width="110">
        <template #default="{ row }">{{ METHOD_LABELS[row.procurementMethod as string] ?? row.procurementMethod }}</template>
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

    <el-dialog v-model="editorOpen" title="新建采购需求" width="560px">
      <el-form label-position="top">
        <el-form-item label="需求名称"><el-input v-model="form.title" /></el-form-item>
        <el-form-item label="组织节点 ID"><el-input v-model="form.organizationUnitId" /></el-form-item>
        <el-form-item label="关联项目 ID"><el-input v-model="form.researchProjectId" placeholder="可空" /></el-form-item>
        <el-form-item label="主要联系人 ID"><el-input v-model="form.primaryContactId" placeholder="可空" /></el-form-item>
        <el-form-item label="预算状态">
          <el-select v-model="form.budgetStatus">
            <el-option v-for="(label, key) in BUDGET_LABELS" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item label="预算（元）"><el-input v-model="form.budgetCentsYuan" placeholder="未知留空" /></el-form-item>
        <el-form-item label="预计采购日期"><el-input v-model="form.expectedPurchaseDate" placeholder="YYYY-MM-DD，可空" /></el-form-item>
        <el-form-item label="采购方式">
          <el-select v-model="form.procurementMethod">
            <el-option v-for="(label, key) in METHOD_LABELS" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item label="研究目的"><el-input v-model="form.researchPurpose" type="textarea" /></el-form-item>
        <el-form-item label="技术要求"><el-input v-model="form.technicalRequirements" type="textarea" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreate">保存</el-button>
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
