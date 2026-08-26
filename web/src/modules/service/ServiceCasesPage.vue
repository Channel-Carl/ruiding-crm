<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import type { ServiceCasePublic } from '@ruiding/shared';
import {
  SERVICE_CASE_TYPE_LABELS,
  isServiceCaseDone,
  labelOf,
  serviceCaseDoneLabel,
} from '@ruiding/shared';
import { getAsset, listAssets } from '../../api/asset';
import { createServiceCase, listServiceCases, resolveServiceCase, closeServiceCase } from '../../api/service-case';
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
  assetId: 0,
  assetLabel: '',
  type: 'repair',
  subject: '',
  problemDescription: '',
  scheduledAt: '',
});

const q = computed(() => String(route.query.q ?? ''));
const doneFilter = computed(() => String(route.query.done ?? ''));
const typeFilter = computed(() => String(route.query.type ?? ''));
const assetId = computed(() => String(route.query.assetId ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);

function setQuery(next: Record<string, string | number | undefined>) {
  const merged = { ...route.query, ...next };
  for (const [key, value] of Object.entries(merged)) {
    if (value === '' || value === undefined) delete merged[key];
  }
  void router.replace({ query: merged });
}

function formatScheduled(value: string | null): string {
  if (!value) return '—';
  return value.replace('T', ' ').slice(0, 16);
}

async function searchAsset(query: string, cb: (items: Array<{ value: string; id: number }>) => void) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await listAssets({ q: query, pageSize: 10 });
    cb(
      data.items.map((asset) => ({
        value: `${asset.brand} ${asset.model}${asset.serialNo ? ` / ${asset.serialNo}` : ''}`,
        id: asset.id,
      })),
    );
  } catch {
    cb([]);
  }
}

function pickAsset(item: { id: number; value: string }) {
  form.value.assetId = item.id;
  form.value.assetLabel = item.value;
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await listServiceCases({
      q: q.value || undefined,
      done: doneFilter.value === 'true' ? true : doneFilter.value === 'false' ? false : undefined,
      type: typeFilter.value || undefined,
      assetId: assetId.value || undefined,
      page: page.value,
      pageSize: 20,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载售后记录';
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  form.value = {
    assetId: 0,
    assetLabel: '',
    type: 'repair',
    subject: '',
    problemDescription: '',
    scheduledAt: '',
  };
  editorOpen.value = true;
}

onMounted(async () => {
  if (route.query.createForAsset) {
    const id = Number(route.query.createForAsset);
    try {
      const asset = await getAsset(id);
      form.value.assetId = asset.id;
      form.value.assetLabel = `${asset.brand} ${asset.model}${asset.serialNo ? ` / ${asset.serialNo}` : ''}`;
    } catch {
      form.value.assetId = id;
    }
    editorOpen.value = true;
    const { createForAsset: _, ...rest } = route.query;
    void router.replace({ query: rest });
  }
  void load();
});
watch([q, doneFilter, typeFilter, assetId, page], load);

async function onMarkDone(row: ServiceCasePublic) {
  if (!canEdit.value) return;
  try {
    const resolved = await resolveServiceCase(row.id, { resolution: '已完成', rowVersion: row.rowVersion });
    await closeServiceCase(resolved.id, resolved.rowVersion);
    ElMessage.success('已标记完成');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

async function onCreate() {
  try {
    const created = await createServiceCase({
      assetId: form.value.assetId || undefined,
      type: form.value.type,
      subject: form.value.subject.trim() || '未填主题',
      problemDescription: form.value.problemDescription.trim() || '—',
      scheduledAt: form.value.scheduledAt ? new Date(form.value.scheduledAt).toISOString() : null,
    }) as ServiceCasePublic & { schedulingWarnings?: string[] };
    if (created.schedulingWarnings?.length) {
      ElMessage.warning(created.schedulingWarnings.join('；'));
    }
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
        <el-button v-if="canEdit" type="primary" @click="openCreate">新建售后</el-button>
      </div>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索主题 / 序列号"
        clearable
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-select
        :model-value="doneFilter"
        placeholder="状态"
        clearable
        @update:model-value="setQuery({ done: $event ?? '', page: 1 })"
      >
        <el-option label="未完成" value="false" />
        <el-option label="已完成" value="true" />
      </el-select>
      <el-select
        :model-value="typeFilter"
        placeholder="售后类型"
        clearable
        @update:model-value="setQuery({ type: $event ?? '', page: 1 })"
      >
        <el-option
          v-for="(label, key) in SERVICE_CASE_TYPE_LABELS"
          :key="key"
          :label="label"
          :value="key"
        />
      </el-select>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="items.length === 0" description="没有匹配的售后记录" />
    <el-table
      v-else
      :data="items"
      @row-click="(row: ServiceCasePublic) => router.push(`/service-cases/${row.id}`)"
    >
      <el-table-column prop="subject" label="主题" min-width="160" />
      <el-table-column label="设备名称" min-width="140">
        <template #default="{ row }">{{ row.assetName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="产品序列号" width="130">
        <template #default="{ row }">{{ row.serialNo ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="售后类型" width="90">
        <template #default="{ row }">{{ labelOf(SERVICE_CASE_TYPE_LABELS, row.type) }}</template>
      </el-table-column>
      <el-table-column label="问题描述" min-width="180" show-overflow-tooltip>
        <template #default="{ row }">{{ row.problemDescription }}</template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">{{ serviceCaseDoneLabel(row.status) }}</template>
      </el-table-column>
      <el-table-column label="预约时间" width="150">
        <template #default="{ row }">{{ formatScheduled(row.scheduledAt) }}</template>
      </el-table-column>
      <el-table-column v-if="canEdit" label="操作" width="100" @click.stop>
        <template #default="{ row }">
          <el-button
            v-if="!isServiceCaseDone(row.status) && row.status !== 'cancelled'"
            size="small"
            link
            type="primary"
            @click.stop="onMarkDone(row)"
          >
            标记完成
          </el-button>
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

    <el-dialog v-model="editorOpen" title="新建售后" width="560px">
      <el-form label-position="top">
        <el-form-item label="设备">
          <el-autocomplete
            v-model="form.assetLabel"
            :fetch-suggestions="searchAsset"
            placeholder="搜索品牌 / 型号 / 序列号"
            style="width: 100%"
            @select="pickAsset"
          />
        </el-form-item>
        <el-form-item label="主题">
          <el-input v-model="form.subject" placeholder="可空" />
        </el-form-item>
        <el-form-item label="售后类型">
          <el-select v-model="form.type" style="width: 100%">
            <el-option
              v-for="(label, key) in SERVICE_CASE_TYPE_LABELS"
              :key="key"
              :label="label"
              :value="key"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="预约时间">
          <el-input v-model="form.scheduledAt" placeholder="年-月-日 时:分，可空" />
        </el-form-item>
        <el-form-item label="问题描述">
          <el-input v-model="form.problemDescription" type="textarea" :rows="4" placeholder="可空" />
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
