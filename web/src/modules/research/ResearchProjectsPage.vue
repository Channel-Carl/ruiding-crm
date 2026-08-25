<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ResearchProjectPublic } from '@ruiding/shared';
import { createProject, listProjects, patchProject } from '../../api/research';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('research'));

const items = ref<ResearchProjectPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const editorOpen = ref(false);
const editing = ref<ResearchProjectPublic | null>(null);
const form = ref({
  name: '',
  organizationUnitId: '',
  leaderContactId: '',
  projectType: 'research',
  status: 'planning',
  fundingSource: '',
  projectCode: '',
  budgetCentsYuan: '',
  startDate: '',
  endDate: '',
  description: '',
});

const q = computed(() => String(route.query.q ?? ''));
const status = computed(() => String(route.query.status ?? ''));
const archived = computed(() => route.query.archived === 'true');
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
    const data = await listProjects({
      q: q.value || undefined,
      status: status.value || undefined,
      archived: archived.value || undefined,
      page: page.value,
      pageSize: 20,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 403) {
      errorMessage.value = '没有科研模块查看权限';
    } else {
      errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '无法加载科研项目';
    }
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch([q, status, archived, page], load);

function yuanToCents(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

function openCreate() {
  editing.value = null;
  form.value = {
    name: '',
    organizationUnitId: '',
    leaderContactId: '',
    projectType: 'research',
    status: 'planning',
    fundingSource: '',
    projectCode: '',
    budgetCentsYuan: '',
    startDate: '',
    endDate: '',
    description: '',
  };
  editorOpen.value = true;
}

function openEdit(row: ResearchProjectPublic) {
  editing.value = row;
  form.value = {
    name: row.name,
    organizationUnitId: String(row.organizationUnitId),
    leaderContactId: row.leaderContactId ? String(row.leaderContactId) : '',
    projectType: row.projectType,
    status: row.status,
    fundingSource: row.fundingSource ?? '',
    projectCode: row.projectCode ?? '',
    budgetCentsYuan: row.budgetCents === null ? '' : String(row.budgetCents / 100),
    startDate: row.startDate ?? '',
    endDate: row.endDate ?? '',
    description: row.description ?? '',
  };
  editorOpen.value = true;
}

async function onSave() {
  const payload: Record<string, unknown> = {
    name: form.value.name,
    organizationUnitId: Number(form.value.organizationUnitId),
    projectType: form.value.projectType,
    fundingSource: form.value.fundingSource || null,
    projectCode: form.value.projectCode || null,
    budgetCents: yuanToCents(form.value.budgetCentsYuan),
    startDate: form.value.startDate || null,
    endDate: form.value.endDate || null,
    description: form.value.description || null,
  };
  try {
    if (editing.value) {
      await patchProject(editing.value.id, { ...payload, rowVersion: editing.value.rowVersion });
      editorOpen.value = false;
    } else {
      const created = await createProject(payload);
      editorOpen.value = false;
      void router.push(`/research/projects/${created.id}`);
      return;
    }
    await load();
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '保存失败，请重试';
  }
}

const STATUS_LABELS: Record<string, string> = {
  planning: '规划中',
  applying: '申报中',
  approved: '已批复',
  active: '执行中',
  completed: '已结题',
  cancelled: '已取消',
};

const TYPE_LABELS: Record<string, string> = {
  fund: '基金项目',
  key_laboratory: '重点实验室',
  platform: '平台建设',
  research: '科研课题',
  other: '其他',
};
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>科研项目</span>
        <el-button v-if="canEdit" type="primary" @click="openCreate">新建项目</el-button>
      </div>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索名称/编号/经费来源"
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-select
        :model-value="status"
        placeholder="状态"
        clearable
        @update:model-value="setQuery({ status: $event ?? '', page: 1 })"
      >
        <el-option v-for="(label, key) in STATUS_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
      <el-checkbox
        :model-value="archived"
        @update:model-value="setQuery({ archived: $event ? 'true' : undefined, page: 1 })"
      >
        含归档
      </el-checkbox>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="items.length === 0" description="没有匹配的科研项目" />
    <el-table v-else :data="items" @row-click="(row: ResearchProjectPublic) => router.push(`/research/projects/${row.id}`)">
      <el-table-column prop="name" label="项目名称" min-width="200" />
      <el-table-column label="类型" width="110">
        <template #default="{ row }">{{ TYPE_LABELS[row.projectType as string] ?? row.projectType }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">{{ STATUS_LABELS[row.status as string] ?? row.status }}</template>
      </el-table-column>
      <el-table-column label="预算（元）" width="120">
        <template #default="{ row }">
          {{ row.budgetCents === null ? '未知' : (row.budgetCents / 100).toLocaleString() }}
        </template>
      </el-table-column>
      <el-table-column prop="startDate" label="开始日期" width="110" />
      <el-table-column prop="endDate" label="结束日期" width="110" />
      <el-table-column label="操作" width="90" fixed="right">
        <template #default="{ row }">
          <el-button v-if="canEdit && !row.archivedAt" link type="primary" @click.stop="openEdit(row)">编辑</el-button>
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

    <el-dialog v-model="editorOpen" :title="editing ? '编辑项目' : '新建项目'" width="560px">
      <el-form label-position="top">
        <el-form-item label="项目名称"><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="组织节点 ID"><el-input v-model="form.organizationUnitId" /></el-form-item>
        <el-form-item label="负责人老师联系人 ID"><el-input v-model="form.leaderContactId" placeholder="可空" /></el-form-item>
        <el-form-item label="项目类型">
          <el-select v-model="form.projectType">
            <el-option v-for="(label, key) in TYPE_LABELS" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="editing" label="状态">
          <el-select v-model="form.status">
            <el-option v-for="(label, key) in STATUS_LABELS" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item label="经费来源"><el-input v-model="form.fundingSource" placeholder="未知可留空" /></el-form-item>
        <el-form-item label="项目编号"><el-input v-model="form.projectCode" /></el-form-item>
        <el-form-item label="总预算（元）"><el-input v-model="form.budgetCentsYuan" placeholder="未知留空" /></el-form-item>
        <el-form-item label="开始日期"><el-input v-model="form.startDate" placeholder="YYYY-MM-DD" /></el-form-item>
        <el-form-item label="结束日期"><el-input v-model="form.endDate" placeholder="YYYY-MM-DD" /></el-form-item>
        <el-form-item label="说明"><el-input v-model="form.description" type="textarea" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onSave">保存</el-button>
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
