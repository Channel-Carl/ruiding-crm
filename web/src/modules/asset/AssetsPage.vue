<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { AssetPublic } from '@ruiding/shared';
import { createAsset, listAssets } from '../../api/asset';
import { searchOrgs } from '../../api/organization';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('asset'));

const items = ref<AssetPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const editorOpen = ref(false);
const form = ref({
  sourceType: 'competitor',
  brand: '',
  model: '',
  serialNo: '',
  ownerOrganizationUnitId: 0,
  ownerOrganizationLabel: '',
  installedOrganizationUnitId: 0,
  installedOrganizationLabel: '',
});

const q = computed(() => String(route.query.q ?? ''));
const statusFilter = computed(() => String(route.query.lifecycleStatus ?? ''));
const sourceFilter = computed(() => String(route.query.sourceType ?? ''));
const warrantyExpiring = computed(() => route.query.warrantyExpiring === 'true');
const sortKey = computed(() => String(route.query.sort ?? 'warrantyUntil'));
const competitor = computed(() => route.query.competitor === 'true');
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);

const SOURCE_LABELS: Record<string, string> = {
  our_contract: '我方合同',
  competitor: '竞品',
  customer_reported: '客户口述',
  unknown: '未知',
};

const STATUS_LABELS: Record<string, string> = {
  planned: '计划中',
  delivering: '交付中',
  installing: '安装中',
  active: '在用',
  repairing: '维修中',
  idle: '闲置',
  transferred: '已调拨',
  retired: '已退役',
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
    const data = await listAssets({
      q: q.value || undefined,
      lifecycleStatus: statusFilter.value || undefined,
      sourceType: sourceFilter.value || undefined,
      warrantyExpiring: warrantyExpiring.value || undefined,
      competitor: competitor.value || undefined,
      ownerOrganizationUnitId: organizationUnitId.value || undefined,
      sort: sortKey.value || undefined,
      page: page.value,
      pageSize: 20,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载设备';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch([q, statusFilter, sourceFilter, warrantyExpiring, competitor, organizationUnitId, sortKey, page], load);

async function onCreate() {
  try {
    const created = await createAsset({
      sourceType: form.value.sourceType,
      brand: form.value.brand,
      model: form.value.model,
      serialNo: form.value.serialNo || null,
      ownerOrganizationUnitId: form.value.ownerOrganizationUnitId || undefined,
      installedOrganizationUnitId: form.value.installedOrganizationUnitId || form.value.ownerOrganizationUnitId || undefined,
    });
    editorOpen.value = false;
    void router.push(`/assets/${created.id}`);
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '创建失败';
  }
}

async function searchOrganization(query: string, cb: (items: Array<{ value: string; id: number }>) => void) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await searchOrgs({ q: query, limit: '10' });
    cb(data.items.map((item) => ({ value: item.path.join(' / '), id: item.id })));
  } catch {
    cb([]);
  }
}
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>设备台账</span>
        <el-button v-if="canEdit" type="primary" @click="editorOpen = true">新建设备</el-button>
      </div>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索品牌/型号/序列号"
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-select
        :model-value="statusFilter"
        placeholder="设备状态"
        clearable
        @update:model-value="setQuery({ lifecycleStatus: $event ?? '', page: 1 })"
      >
        <el-option v-for="(label, key) in STATUS_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
      <el-select
        :model-value="sourceFilter"
        placeholder="来源"
        clearable
        @update:model-value="setQuery({ sourceType: $event ?? '', page: 1 })"
      >
        <el-option v-for="(label, key) in SOURCE_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
      <el-checkbox
        :model-value="warrantyExpiring"
        @update:model-value="setQuery({ warrantyExpiring: $event ? 'true' : '', page: 1 })"
      >
        即将过保
      </el-checkbox>
      <el-checkbox
        :model-value="competitor"
        @update:model-value="setQuery({ competitor: $event ? 'true' : '', page: 1 })"
      >
        竞品
      </el-checkbox>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="items.length === 0" description="没有匹配的设备" />
    <el-table
      v-else
      :data="items"
      @row-click="(row: AssetPublic) => router.push(`/assets/${row.id}`)"
    >
      <el-table-column prop="brand" label="品牌" width="120" />
      <el-table-column prop="model" label="型号" min-width="140" />
      <el-table-column label="序列号" width="140">
        <template #default="{ row }">{{ row.serialNo ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="来源" width="100">
        <template #default="{ row }">{{ SOURCE_LABELS[row.sourceType] ?? row.sourceType }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          {{ STATUS_LABELS[row.lifecycleStatus] ?? row.lifecycleStatus }}
        </template>
      </el-table-column>
      <el-table-column prop="warrantyUntil" label="保修至" width="120">
        <template #default="{ row }">{{ row.warrantyUntil ?? '—' }}</template>
      </el-table-column>
      <el-table-column prop="quantity" label="数量" width="70" />
    </el-table>
    <el-pagination
      v-if="total > 20"
      layout="prev, pager, next"
      :total="total"
      :page-size="20"
      :current-page="page"
      @current-change="setQuery({ page: $event })"
    />

    <el-dialog v-model="editorOpen" title="新建设备（竞品/客户报告）" width="520px">
      <el-form label-position="top">
        <el-form-item label="来源">
          <el-select v-model="form.sourceType">
            <el-option label="竞品" value="competitor" />
            <el-option label="客户口述" value="customer_reported" />
            <el-option label="未知" value="unknown" />
          </el-select>
        </el-form-item>
        <el-form-item label="品牌"><el-input v-model="form.brand" /></el-form-item>
        <el-form-item label="型号"><el-input v-model="form.model" /></el-form-item>
        <el-form-item label="序列号（可空）"><el-input v-model="form.serialNo" /></el-form-item>
        <el-form-item label="产权单位">
          <el-autocomplete
            v-model="form.ownerOrganizationLabel"
            :fetch-suggestions="searchOrganization"
            placeholder="搜索机构"
            style="width: 100%"
            @select="(item: { id: number; value: string }) => { form.ownerOrganizationUnitId = item.id; form.ownerOrganizationLabel = item.value; }"
          />
        </el-form-item>
        <el-form-item label="安装单位">
          <el-autocomplete
            v-model="form.installedOrganizationLabel"
            :fetch-suggestions="searchOrganization"
            placeholder="可空，默认与产权单位相同"
            style="width: 100%"
            @select="(item: { id: number; value: string }) => { form.installedOrganizationUnitId = item.id; form.installedOrganizationLabel = item.value; }"
          />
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
