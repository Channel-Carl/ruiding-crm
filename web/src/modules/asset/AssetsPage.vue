<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import type { AssetPublic } from '@ruiding/shared';
import {
  createAsset,
  getAssetAggregations,
  listAssets,
  type AssetAggregations,
} from '../../api/asset';
import { getOrg, searchOrgs } from '../../api/organization';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('asset'));

type DisplayAsset = AssetPublic & { rowKey: string };

const editorOpen = ref(false);
const aggregateTab = ref<'contract' | 'device'>('contract');
const aggregateExpanded = ref(false);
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
const warrantyExpiring = computed(() => route.query.warrantyExpiring === 'true');
const sortKey = computed(() => String(route.query.sort ?? 'warrantyUntil'));
const competitor = computed(() => route.query.competitor === 'true');
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));
const contractId = computed(() => String(route.query.contractId ?? ''));
const brandFilter = computed(() => String(route.query.brand ?? ''));
const modelFilter = computed(() => String(route.query.model ?? ''));
const includeArchived = computed(() => route.query.archived === 'true');
const page = computed(() => Math.max(1, Number(route.query.page) || 1));

const baseFilters = computed(() => ({
  q: q.value || undefined,
  lifecycleStatus: statusFilter.value || undefined,
  warrantyExpiring: warrantyExpiring.value || undefined,
  competitor: competitor.value || undefined,
  ownerOrganizationUnitId: organizationUnitId.value || undefined,
  contractId: contractId.value || undefined,
  brand: brandFilter.value || undefined,
  model: modelFilter.value || undefined,
  archived: includeArchived.value || undefined,
  sort: sortKey.value || undefined,
}));

const listFilters = computed(() => ({
  ...baseFilters.value,
  page: page.value,
  pageSize: 20,
}));

const {
  data: listResult,
  isPending: listPending,
  isError: listIsError,
  error: listError,
} = useQuery({
  queryKey: computed(() => ['assets', listFilters.value]),
  queryFn: ({ signal }) => listAssets(listFilters.value, signal),
});

const { data: aggregationsData } = useQuery({
  queryKey: computed(() => ['assets', 'aggregations', baseFilters.value]),
  queryFn: ({ signal }) => getAssetAggregations(baseFilters.value, signal),
});

const items = computed(() => listResult.value?.items ?? []);
const total = computed(() => listResult.value?.total ?? 0);
const totalUnits = computed(
  () => listResult.value?.totalUnits ?? aggregationsData.value?.totalUnits ?? 0,
);
const aggregations = computed(() => aggregationsData.value ?? null);
const loading = computed(() => listPending.value);
const listFailure = computed(() => {
  if (!listIsError.value || !listError.value) {
    return { errorMessage: '', forbiddenEmpty: false };
  }
  return parseContentLoadFailure(listError.value, '无法加载设备');
});
const errorMessage = computed(() => listFailure.value.errorMessage);
const forbiddenEmpty = computed(() => listFailure.value.forbiddenEmpty);

watch([listResult, page], () => {
  const data = listResult.value;
  if (data && data.items.length === 0 && page.value > 1 && data.total > 0) {
    setQuery({ page: undefined });
  }
});

function invalidateAssets() {
  return queryClient.invalidateQueries({ queryKey: ['assets'] });
}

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

const displayItems = computed<DisplayAsset[]>(() =>
  items.value.flatMap((item) =>
    Array.from({ length: item.quantity }, (_, index) => ({
      ...item,
      rowKey: `${item.id}-${index + 1}`,
    })),
  ),
);

const contractFilterLabel = computed(() => {
  if (!contractId.value) return '';
  const hit = aggregations.value?.byContract.find(
    (row) => row.contractId === Number(contractId.value),
  );
  return hit?.label ?? contractId.value;
});

const deviceFilterLabel = computed(() =>
  brandFilter.value && modelFilter.value ? `${brandFilter.value} ${modelFilter.value}` : '',
);

const hasScopedFilter = computed(() =>
  Boolean(contractId.value || (brandFilter.value && modelFilter.value)),
);

function setQuery(next: Record<string, string | number | undefined>) {
  const merged = { ...route.query, ...next };
  for (const [key, value] of Object.entries(merged)) {
    if (value === '' || value === undefined) delete merged[key];
  }
  void router.replace({ query: merged });
}

function clearScopedFilters() {
  setQuery({ contractId: undefined, brand: undefined, model: undefined, page: 1 });
}

onMounted(async () => {
  if (route.query.create !== '1' || !canEdit.value) return;
  const organizationId = Number(organizationUnitId.value);
  if (organizationId > 0) {
    form.value.ownerOrganizationUnitId = organizationId;
    form.value.installedOrganizationUnitId = organizationId;
    try {
      const org = await getOrg(organizationId);
      const label = org.path.join(' / ');
      form.value.ownerOrganizationLabel = label;
      form.value.installedOrganizationLabel = label;
    } catch {
      // The owner id is still retained so the new asset stays associated with this customer.
    }
  }
  editorOpen.value = true;
  const { create: _, ...rest } = route.query;
  void router.replace({ query: rest });
});

function filterByContract(row: AssetAggregations['byContract'][number]) {
  if (!row.contractId) return;
  setQuery({
    contractId: String(row.contractId),
    brand: undefined,
    model: undefined,
    page: 1,
  });
}

function filterByDevice(row: AssetAggregations['byDevice'][number]) {
  setQuery({
    brand: row.brand,
    model: row.model,
    contractId: undefined,
    page: 1,
  });
}

async function onCreate() {
  try {
    const created = await createAsset({
      sourceType: form.value.sourceType,
      brand: form.value.brand,
      model: form.value.model,
      serialNo: form.value.serialNo || null,
      ownerOrganizationUnitId: form.value.ownerOrganizationUnitId || undefined,
      installedOrganizationUnitId:
        form.value.installedOrganizationUnitId || form.value.ownerOrganizationUnitId || undefined,
    });
    editorOpen.value = false;
    await invalidateAssets();
    void router.push(`/assets/${created.id}`);
  } catch (error) {
    ElMessage.error(formatApiError(error, '创建失败'));
  }
}

async function searchOrganization(
  query: string,
  cb: (items: Array<{ value: string; id: number }>) => void,
) {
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

    <section v-if="aggregations" class="aggregate-panel" aria-label="设备聚合">
      <div class="aggregate-toolbar">
        <div class="aggregate-summary">
          <span class="aggregate-summary__item"
            ><strong>{{ aggregations.totalUnits }}</strong> 台设备</span
          >
          <span class="aggregate-summary__item"
            ><strong>{{ aggregations.contractCount }}</strong> 份合同</span
          >
          <span class="aggregate-summary__item"
            ><strong>{{ aggregations.deviceTypeCount }}</strong> 种型号</span
          >
        </div>
        <el-button
          text
          class="aggregate-toggle"
          :aria-expanded="aggregateExpanded"
          aria-controls="asset-aggregate-details"
          @click="aggregateExpanded = !aggregateExpanded"
        >
          {{ aggregateExpanded ? '收起分组' : '展开分组' }}
          <svg
            class="aggregate-toggle__icon"
            :class="{ 'is-expanded': aggregateExpanded }"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </el-button>
      </div>
      <div v-if="aggregateExpanded" id="asset-aggregate-details" class="aggregate-details">
        <div class="aggregate-head">
          <el-segmented
            v-model="aggregateTab"
            :options="[
              { label: '按合同', value: 'contract' },
              { label: '按设备', value: 'device' },
            ]"
          />
          <span class="aggregate-hint">点击行可筛选下方明细</span>
        </div>
        <el-table
          v-if="aggregateTab === 'contract'"
          :data="aggregations.byContract"
          size="small"
          class="aggregate-table"
          :max-height="280"
          :show-header="aggregations.byContract.length > 0"
          @row-click="filterByContract"
        >
          <el-table-column label="合同" min-width="160">
            <template #default="{ row }">
              <el-button
                v-if="row.contractId && row.contractNo"
                link
                type="primary"
                @click.stop="filterByContract(row)"
              >
                {{ row.contractNo }}
              </el-button>
              <span v-else>{{ row.label }}</span>
            </template>
          </el-table-column>
          <el-table-column label="台数" width="80" align="right">
            <template #default="{ row }">{{ row.unitCount }}</template>
          </el-table-column>
        </el-table>
        <el-table
          v-else
          :data="aggregations.byDevice"
          size="small"
          class="aggregate-table"
          :max-height="280"
          :show-header="aggregations.byDevice.length > 0"
          @row-click="filterByDevice"
        >
          <el-table-column label="品牌" width="120" prop="brand" />
          <el-table-column label="型号" min-width="140" prop="model" />
          <el-table-column label="台数" width="80" align="right">
            <template #default="{ row }">{{ row.unitCount }}</template>
          </el-table-column>
        </el-table>
        <p
          v-if="aggregateTab === 'contract' && aggregations.byContract.length === 0"
          class="aggregate-empty"
        >
          当前筛选下暂无合同聚合
        </p>
        <p
          v-else-if="aggregateTab === 'device' && aggregations.byDevice.length === 0"
          class="aggregate-empty"
        >
          当前筛选下暂无设备聚合
        </p>
      </div>
    </section>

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
      <el-checkbox
        :model-value="includeArchived"
        @update:model-value="setQuery({ archived: $event ? 'true' : '', page: 1 })"
      >
        含已归档
      </el-checkbox>
      <el-button v-if="hasScopedFilter" link type="primary" @click="clearScopedFilters"
        >清除聚合筛选</el-button
      >
    </div>
    <div v-if="hasScopedFilter" class="active-filters">
      <el-tag v-if="contractId" closable @close="setQuery({ contractId: undefined, page: 1 })">
        合同：{{ contractFilterLabel }}
      </el-tag>
      <el-tag
        v-if="deviceFilterLabel"
        closable
        @close="setQuery({ brand: undefined, model: undefined, page: 1 })"
      >
        设备：{{ deviceFilterLabel }}
      </el-tag>
    </div>

    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <MotionReveal :content-key="loading ? 'loading' : `${page}-${totalUnits}`">
      <el-skeleton v-if="loading" :rows="5" animated />
      <el-empty
        v-else-if="displayItems.length === 0"
        :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的设备')"
      />
      <el-table
        v-else
        :data="displayItems"
        row-key="rowKey"
        @row-click="(row: DisplayAsset) => router.push(`/assets/${row.id}`)"
      >
        <el-table-column prop="brand" label="品牌" width="120" />
        <el-table-column prop="model" label="型号" min-width="140" />
        <el-table-column label="归档" width="82">
          <template #default="{ row }">
            <el-tag v-if="row.archivedAt" size="small" type="info">已归档</el-tag>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="序列号" width="140">
          <template #default="{ row }">{{ row.serialNo ?? '未填写' }}</template>
        </el-table-column>
        <el-table-column label="合同号" width="130">
          <template #default="{ row }">
            <el-button
              v-if="row.contractId && row.contractNo"
              link
              type="primary"
              @click.stop="router.push(`/contracts/${row.contractId}`)"
            >
              {{ row.contractNo }}
            </el-button>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="使用者" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">
            <div class="user-cell">
              <div>{{ row.endUserName || '未填写' }}</div>
              <div v-if="row.endUserOrganizationLabel" class="user-cell__org">
                {{ row.endUserOrganizationLabel }}
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            {{ STATUS_LABELS[row.lifecycleStatus] ?? row.lifecycleStatus }}
          </template>
        </el-table-column>
        <el-table-column prop="warrantyUntil" label="保修至" width="120">
          <template #default="{ row }">{{ row.warrantyUntil ?? '未填写' }}</template>
        </el-table-column>
      </el-table>
      <div v-if="displayItems.length > 0" class="table-foot">
        <span class="table-foot__total">共 {{ totalUnits }} 台设备</span>
        <el-pagination
          v-if="total > 20"
          layout="prev, pager, next"
          :total="total"
          :page-size="20"
          :current-page="page"
          @current-change="setQuery({ page: $event })"
        />
      </div>
    </MotionReveal>

    <el-dialog v-model="editorOpen" title="新建设备（竞品/客户报告）" width="520px" append-to-body>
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
            @select="
              (item: { id: number; value: string }) => {
                form.ownerOrganizationUnitId = item.id;
                form.ownerOrganizationLabel = item.value;
              }
            "
          />
        </el-form-item>
        <el-form-item label="安装单位">
          <el-autocomplete
            v-model="form.installedOrganizationLabel"
            :fetch-suggestions="searchOrganization"
            placeholder="可空，默认与产权单位相同"
            style="width: 100%"
            @select="
              (item: { id: number; value: string }) => {
                form.installedOrganizationUnitId = item.id;
                form.installedOrganizationLabel = item.value;
              }
            "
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
.aggregate-panel {
  margin-bottom: 14px;
  padding: 8px 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: #fafbfc;
}
.aggregate-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
}
.aggregate-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: baseline;
  color: var(--rd-muted);
  font-size: 13px;
}
.aggregate-summary__item {
  white-space: nowrap;
}
.aggregate-toggle {
  margin-left: auto;
}
.aggregate-toggle__icon {
  margin-left: 6px;
}
.aggregate-toggle__icon.is-expanded {
  transform: rotate(180deg);
}
.aggregate-details {
  margin-top: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--rd-line);
}
.aggregate-summary strong {
  margin-right: 4px;
  color: var(--rd-ink);
  font-size: 18px;
  font-weight: 600;
}
.aggregate-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.aggregate-hint {
  color: var(--rd-muted);
  font-size: 12px;
}
.aggregate-table {
  cursor: pointer;
}
.aggregate-table :deep(.el-table__row:hover) {
  background: color-mix(in srgb, var(--rd-accent) 6%, #fff);
}
.aggregate-empty {
  margin: 0;
  color: var(--rd-muted);
  font-size: 12px;
}
.active-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.table-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
}
.table-foot__total {
  color: var(--rd-muted);
  font-size: 13px;
}
.user-cell__org {
  color: var(--rd-muted);
  font-size: 12px;
  line-height: 1.4;
}
</style>
