<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ServiceCasePublic } from '@ruiding/shared';
import { createServiceCase, listServiceCases } from '../../api/service-case';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('service'));

const items = ref<ServiceCasePublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const editorOpen = ref(false);
const form = ref({
  assetId: '',
  type: 'repair',
  subject: '',
  problemDescription: '',
  priority: 'normal',
});

const q = computed(() => String(route.query.q ?? ''));
const statusFilter = computed(() => String(route.query.status ?? ''));
const priorityFilter = computed(() => String(route.query.priority ?? ''));
const typeFilter = computed(() => String(route.query.type ?? ''));
const overdue = computed(() => route.query.overdue === 'true');
const assetId = computed(() => String(route.query.assetId ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);

const STATUS_LABELS: Record<string, string> = {
  new: '新建',
  diagnosing: '诊断中',
  waiting_customer: '待客户',
  waiting_part: '待配件',
  scheduled: '已预约',
  in_progress: '处理中',
  resolved: '已解决',
  closed: '已关闭',
  cancelled: '已取消',
};

const TYPE_LABELS: Record<string, string> = {
  repair: '维修',
  maintenance: '保养',
  calibration: '校准',
  consumable: '耗材',
  installation: '安装',
  training: '培训',
  inspection: '巡检',
  other: '其他',
};

const PRIORITY_LABELS: Record<string, string> = {
  low: '低',
  normal: '普通',
  high: '高',
  urgent: '紧急',
};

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
    const data = await listServiceCases({
      q: q.value || undefined,
      status: statusFilter.value || undefined,
      priority: priorityFilter.value || undefined,
      type: typeFilter.value || undefined,
      overdue: overdue.value || undefined,
      assetId: assetId.value || undefined,
      page: page.value,
      pageSize: 20,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载售后事件';
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (route.query.createForAsset) {
    form.value.assetId = String(route.query.createForAsset);
    editorOpen.value = true;
    const { createForAsset: _, ...rest } = route.query;
    void router.replace({ query: rest });
  }
  void load();
});
watch([q, statusFilter, priorityFilter, typeFilter, overdue, assetId, page], load);

async function onCreate() {
  try {
    const created = await createServiceCase({
      assetId: Number(form.value.assetId),
      type: form.value.type,
      subject: form.value.subject,
      problemDescription: form.value.problemDescription,
      priority: form.value.priority,
    });
    editorOpen.value = false;
    void router.push(`/service-cases/${created.id}`);
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '创建失败';
  }
}
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>售后中心</span>
        <el-button v-if="canEdit" type="primary" @click="editorOpen = true">新建事件</el-button>
      </div>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索编号/主题"
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-select
        :model-value="statusFilter"
        placeholder="状态"
        clearable
        @update:model-value="setQuery({ status: $event ?? '', page: 1 })"
      >
        <el-option v-for="(label, key) in STATUS_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
      <el-select
        :model-value="priorityFilter"
        placeholder="优先级"
        clearable
        @update:model-value="setQuery({ priority: $event ?? '', page: 1 })"
      >
        <el-option v-for="(label, key) in PRIORITY_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
      <el-select
        :model-value="typeFilter"
        placeholder="类型"
        clearable
        @update:model-value="setQuery({ type: $event ?? '', page: 1 })"
      >
        <el-option v-for="(label, key) in TYPE_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
      <el-checkbox
        :model-value="overdue"
        @update:model-value="setQuery({ overdue: $event ? 'true' : '', page: 1 })"
      >
        逾期未处理
      </el-checkbox>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="items.length === 0" description="没有匹配的售后事件" />
    <el-table
      v-else
      :data="items"
      @row-click="(row: ServiceCasePublic) => router.push(`/service-cases/${row.id}`)"
    >
      <el-table-column prop="caseNo" label="编号" width="140" />
      <el-table-column prop="subject" label="主题" min-width="200" />
      <el-table-column label="类型" width="90">
        <template #default="{ row }">{{ TYPE_LABELS[row.type] ?? row.type }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">{{ STATUS_LABELS[row.status] ?? row.status }}</template>
      </el-table-column>
      <el-table-column label="优先级" width="80">
        <template #default="{ row }">{{ PRIORITY_LABELS[row.priority] ?? row.priority }}</template>
      </el-table-column>
      <el-table-column prop="assetId" label="设备 ID" width="90" />
      <el-table-column prop="reportedAt" label="报告时间" width="170" />
    </el-table>
    <el-pagination
      v-if="total > 20"
      layout="prev, pager, next"
      :total="total"
      :page-size="20"
      :current-page="page"
      @current-change="setQuery({ page: $event })"
    />

    <el-dialog v-model="editorOpen" title="新建售后事件" width="560px">
      <el-form label-position="top">
        <el-form-item label="设备 ID"><el-input v-model="form.assetId" /></el-form-item>
        <el-form-item label="类型">
          <el-select v-model="form.type">
            <el-option v-for="(label, key) in TYPE_LABELS" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item label="优先级">
          <el-select v-model="form.priority">
            <el-option v-for="(label, key) in PRIORITY_LABELS" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item label="主题"><el-input v-model="form.subject" /></el-form-item>
        <el-form-item label="问题描述">
          <el-input v-model="form.problemDescription" type="textarea" :rows="4" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreate">创建</el-button>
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
  flex-wrap: wrap;
}
.header-row {
  justify-content: space-between;
}
.filters {
  margin-bottom: 12px;
}
</style>
