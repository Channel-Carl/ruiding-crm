<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import type { DataQualityIssue, DataQualitySummary } from '@ruiding/shared';
import { getDataQualitySummary, listDataQualityIssues } from '../../api/data-quality';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';

const route = useRoute();
const router = useRouter();

const summary = ref<DataQualitySummary | null>(null);
const items = ref<DataQualityIssue[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);

const categoryFilter = computed(() => String(route.query.category ?? ''));
const severityFilter = computed(() => String(route.query.severity ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);
const pageSize = 20;

const CATEGORY_LABELS: Record<string, string> = {
  org: '机构',
  contact: '联系人',
  project: '项目',
  need: '需求',
  opportunity: '商机',
  contract: '合同',
  payment: '回款',
  asset: '设备',
  service: '售后',
};

const SEVERITY_LABELS: Record<string, string> = {
  error: '错误',
  warning: '警告',
  info: '提示',
};

const SEVERITY_TAG: Record<string, 'danger' | 'warning' | 'info'> = {
  error: 'danger',
  warning: 'warning',
  info: 'info',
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
  forbiddenEmpty.value = false;
  try {
    const [summaryData, listData] = await Promise.all([
      getDataQualitySummary(),
      listDataQualityIssues({
        category: categoryFilter.value || undefined,
        severity: severityFilter.value || undefined,
        page: page.value,
        pageSize,
      }),
    ]);
    summary.value = summaryData;
    items.value = listData.items;
    total.value = listData.total;
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载待补资料');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
});
watch([categoryFilter, severityFilter, page], load);
</script>

<template>
  <el-card>
    <template #header>待补资料</template>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />

    <div v-if="summary" class="summary">
      <el-statistic title="问题总数" :value="summary.total" />
      <el-tag type="danger">错误 {{ summary.bySeverity.error }}</el-tag>
      <el-tag type="warning">警告 {{ summary.bySeverity.warning }}</el-tag>
      <el-tag type="info">提示 {{ summary.bySeverity.info }}</el-tag>
    </div>

    <div class="filters">
      <el-select
        :model-value="categoryFilter"
        clearable
        placeholder="类别"
        @update:model-value="(v: string) => setQuery({ category: v, page: 1 })"
      >
        <el-option
          v-for="(label, value) in CATEGORY_LABELS"
          :key="value"
          :label="label"
          :value="value"
        />
      </el-select>
      <el-select
        :model-value="severityFilter"
        clearable
        placeholder="紧急程度"
        @update:model-value="(v: string) => setQuery({ severity: v, page: 1 })"
      >
        <el-option
          v-for="(label, value) in SEVERITY_LABELS"
          :key="value"
          :label="label"
          :value="value"
        />
      </el-select>
    </div>

    <el-skeleton v-if="loading" :rows="8" animated />
    <el-empty
      v-else-if="items.length === 0"
      :description="contentEmptyDescription(forbiddenEmpty, '当前没有需要补充的资料')"
    />
    <template v-else>
      <el-table :data="items">
        <el-table-column label="级别" width="90">
          <template #default="{ row }">
            <el-tag :type="SEVERITY_TAG[row.severity]">{{ SEVERITY_LABELS[row.severity] }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="类别" width="90">
          <template #default="{ row }">{{ CATEGORY_LABELS[row.category] }}</template>
        </el-table-column>
        <el-table-column prop="title" label="问题" min-width="140" />
        <el-table-column prop="name" label="对象" min-width="120" />
        <el-table-column prop="detectedValue" label="当前情况" min-width="140" />
        <el-table-column prop="suggestion" label="建议" min-width="180" />
        <el-table-column label="操作" width="80">
          <template #default="{ row }">
            <RouterLink :to="row.href">查看</RouterLink>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination
        class="pager"
        layout="prev, pager, next, total"
        :current-page="page"
        :page-size="pageSize"
        :total="total"
        @current-change="(p: number) => setQuery({ page: p })"
      />
    </template>
  </el-card>
</template>

<style scoped>
.summary {
  display: flex;
  gap: 16px;
  align-items: center;
  margin-bottom: 16px;
  flex-wrap: wrap;
}
.filters {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
}
.pager {
  margin-top: 16px;
  justify-content: flex-end;
}
</style>
