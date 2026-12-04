<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: assetColsAll,
  displayColumns: assetColsDisplay,
  savePersonalConfig: saveAssetPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetAssetDefault,
  saveAsSystemDefault: saveAssetSystem,
  isSavingSystem: isAssetSavingSystem,
} = useListColumns('asset-list', getListDefaultColumns('asset-list'));
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import type { AssetPublic } from '@ruiding/shared';
import {
  createAsset,
  getAssetAggregations,
  listAssets,
  type AssetAggregations,
} from '../../api/asset';
import { listProductBrands } from '../../api/catalog';
import { getOrg } from '../../api/organization';
import { fetchOrganizationSuggestions } from '../../lib/org-search';
import { createAutocompleteSelection } from '../../lib/autocomplete-selection';
import {
  contentEmptyDescription,
  formatApiError,
  parseContentLoadFailure,
} from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';
import AssetMaintenancePlans from '../../components/AssetMaintenancePlans.vue';
import { useListRouteQuery, useStablePageMeta } from '../../composables/useListRouteQuery';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';

const route = useRoute();
const router = useRouter();
const { setQuery } = useListRouteQuery();
const queryClient = useQueryClient();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('asset'));

type DisplayAsset = AssetPublic & { rowKey: string };

const editorOpen = ref(false);
const maintenanceOpen = ref(false);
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
const ownerOrganizationSelection = createAutocompleteSelection(() => {
  form.value.ownerOrganizationUnitId = 0;
});
const installedOrganizationSelection = createAutocompleteSelection(() => {
  form.value.installedOrganizationUnitId = 0;
});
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
  placeholderData: keepPreviousData,
});

const { data: aggregationsData } = useQuery({
  queryKey: computed(() => ['assets', 'aggregations', baseFilters.value]),
  queryFn: ({ signal }) => getAssetAggregations(baseFilters.value, signal),
});

const items = computed(() => listResult.value?.items ?? []);
const { stableTotal } = useStablePageMeta(() => listResult.value?.total);
const total = stableTotal;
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
const listTableRef = ref<TableInstanceLike | null>(null);
const { onTableScroll } = useListScrollRestore({
  ready: () => !listPending.value && !!listResult.value,
  table: listTableRef,
});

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

const contractFilterLabel = computed(() => {
  if (!contractId.value) return '';
  const hit = aggregations.value?.byContract.find((c) => String(c.contractId) === contractId.value);
  return hit ? hit.contractNo || hit.label : `合同 #${contractId.value}`;
});

const deviceFilterLabel = computed(() => {
  if (!brandFilter.value && !modelFilter.value) return '';
  return [brandFilter.value, modelFilter.value].filter(Boolean).join(' ');
});

const hasScopedFilter = computed(() =>
  Boolean(contractId.value || brandFilter.value || modelFilter.value),
);

function clearScopedFilters() {
  setQuery({ contractId: undefined, brand: undefined, model: undefined, page: 1 });
}

function toDisplayAssets(records: typeof items.value): DisplayAsset[] {
  const result: DisplayAsset[] = [];
  for (const item of records) {
    const qty = item.quantity > 0 ? item.quantity : 1;
    for (let index = 0; index < qty; index += 1) {
      result.push({
        ...item,
        rowKey: `${item.id}-${index}`,
      });
    }
  }
  return result;
}
const displayItems = computed(() => toDisplayAssets(items.value));

onMounted(async () => {
  if (route.query.create !== '1') {
    return;
  }
  form.value = {
    sourceType: 'competitor',
    brand: '',
    model: '',
    serialNo: '',
    ownerOrganizationUnitId: Number(route.query.ownerOrganizationUnitId || 0) || 0,
    ownerOrganizationLabel: '',
    installedOrganizationUnitId: Number(route.query.ownerOrganizationUnitId || 0) || 0,
    installedOrganizationLabel: '',
  };
  if (form.value.ownerOrganizationUnitId) {
    try {
      const org = await getOrg(form.value.ownerOrganizationUnitId);
      const label = org.path.join(' / ');
      form.value.ownerOrganizationLabel = label;
      form.value.installedOrganizationLabel = label;
    } catch {
      // The owner id is still retained so the new asset stays associated with this customer.
    }
  }
  editorOpen.value = true;
  setQuery({ create: undefined });
});

function resetCreateForm() {
  form.value = {
    sourceType: 'competitor',
    brand: '',
    model: '',
    serialNo: '',
    ownerOrganizationUnitId: 0,
    ownerOrganizationLabel: '',
    installedOrganizationUnitId: 0,
    installedOrganizationLabel: '',
  };
}

const brandSuggestions = ref<Array<{ value: string }>>([]);

async function ensureBrands() {
  if (brandSuggestions.value.length > 0) return;
  try {
    const list = await listProductBrands();
    brandSuggestions.value = list.map((b) => ({ value: b }));
  } catch {
    // 忽略加载错误
  }
}

function queryBrandSuggestions(queryString: string, cb: (results: Array<{ value: string }>) => void) {
  const query = queryString?.trim().toLowerCase();
  const results = query
    ? brandSuggestions.value.filter((item) => item.value.toLowerCase().includes(query))
    : brandSuggestions.value;
  cb(results);
}

function openCreate() {
  void ensureBrands();
  resetCreateForm();
  editorOpen.value = true;
}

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

const tableViewActive = ref(false);
async function loadTablePage(page: number, signal: AbortSignal) {
  const result = await listAssets({ ...listFilters.value, page, pageSize: TABLE_FETCH_SIZE }, signal);
  return tablePage({ ...result, items: toDisplayAssets(result.items) });
}
</script>

<template>
  <div class="assets-page">
    <header class="page-head">
      <div>
        <h1>设备台账</h1>
        <p class="hint">统一管理设备生命周期、保修期与序列号追溯</p>
      </div>
      <div>
        <el-button @click="maintenanceOpen = true">维护到期跟进</el-button>
        <el-button v-if="canEdit" type="primary" @click="openCreate">
          <el-icon class="btn-icon"><Plus /></el-icon>新建设备
        </el-button>
      </div>
    </header>
    <el-drawer
      v-model="maintenanceOpen"
      title="维护到期跟进"
      size="90%"
      append-to-body
      destroy-on-close
    >
      <AssetMaintenancePlans v-if="maintenanceOpen" />
    </el-drawer>

    <section v-if="aggregations" class="aggregate-panel" aria-label="设备聚合">
      <div class="aggregate-toolbar">
        <div class="aggregate-summary">
          <span class="aggregate-summary__item">
            <strong>{{ aggregations.totalUnits }}</strong> 台设备
          </span>
          <span class="aggregate-summary__item">
            <strong>{{ aggregations.contractCount }}</strong> 份合同
          </span>
          <span class="aggregate-summary__item">
            <strong>{{ aggregations.deviceTypeCount }}</strong> 种型号
          </span>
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
        <ListTable
          table-id="assets-by-contract"
          v-if="aggregateTab === 'contract'"
          :data="aggregations.byContract"
          size="small"
          class="aggregate-table"
          :max-height="280"
          :show-header="aggregations.byContract.length > 0"
          @row-click="filterByContract"
        >
          <ListTableColumn field="contract" :value="(row) => [row.contractNo, row.label]" label="合同" min-width="160">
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
          </ListTableColumn>
          <ListTableColumn field="unitCount" label="台数" width="80" align="right">
            <template #default="{ row }"
              ><span class="mono-num">{{ row.unitCount }}</span></template
            >
          </ListTableColumn>
        </ListTable>
        <ListTable
          table-id="assets-by-device"
          v-else
          :data="aggregations.byDevice"
          size="small"
          class="aggregate-table"
          :max-height="280"
          :show-header="aggregations.byDevice.length > 0"
          @row-click="filterByDevice"
        >
          <ListTableColumn label="品牌" width="120" prop="brand" />
          <ListTableColumn label="型号" min-width="140" prop="model" />
          <ListTableColumn field="unitCount" label="台数" width="80" align="right">
            <template #default="{ row }"
              ><span class="mono-num">{{ row.unitCount }}</span></template
            >
          </ListTableColumn>
        </ListTable>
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

    <el-card class="list-card">
      <div class="filters">
        <el-input
          :model-value="q"
          placeholder="搜索品牌/型号/序列号"
          clearable
          class="filter-search"
          @update:model-value="setQuery({ q: $event, page: 1 })"
        />
        <el-select
          :model-value="statusFilter"
          placeholder="设备状态"
          clearable
          class="filter-select"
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
        <ListColumnSettingPopover
          :all-columns="assetColsAll"
          :is-saving-system="isAssetSavingSystem"
          @save-personal="saveAssetPersonal"
          @reset-default="resetAssetDefault"
          @save-system="saveAssetSystem"
        />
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

      <el-alert
        v-if="errorMessage"
        :title="errorMessage"
        type="error"
        :closable="false"
        show-icon
      />

      <MotionReveal :content-key="loading ? 'loading' : `${page}-${totalUnits}`">
        <el-skeleton v-if="loading" :rows="5" animated />
        <el-empty
          v-else-if="displayItems.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的设备')"
        />
        <ListTable
          table-id="assets"
          @update:active="tableViewActive = $event"
          :page-size="20"
          :load-page="loadTablePage"
          :save-width="saveDraggedWidth"
          v-else
          ref="listTableRef"
          :data="displayItems"
          row-key="rowKey"
          class="assets-table"
          @scroll="onTableScroll"
          @row-click="(row: DisplayAsset) => router.push(`/assets/${row.id}`)"
        >
          <template v-for="col in assetColsDisplay" :key="col.key">
            <ListTableColumn
              v-if="col.key === 'brand'"
              prop="brand"
              :label="col.title"
              :width="col.width || 120"
              :resize-min-width="col.minWidth"
            />
            <ListTableColumn
              v-else-if="col.key === 'model'"
              prop="model"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 140"
              :resize-min-width="col.minWidth"
            />
            <ListTableColumn
              field="archived"
              :value="(row) => row.archivedAt ? '已归档' : '未归档'"
              v-else-if="col.key === 'archived'"
              :label="col.title"
              :width="col.width || 82"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag v-if="row.archivedAt" size="small" type="info" effect="light">已归档</el-tag>
                <span v-else class="text-muted">—</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="serialNo"
              v-else-if="col.key === 'serialNo'"
              :label="col.title"
              :width="col.width || 150"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <span class="mono-num">{{ row.serialNo ?? '未填写' }}</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="contractNo"
              v-else-if="col.key === 'contractNo'"
              :label="col.title"
              :width="col.width || 130"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-button
                  v-if="row.contractId && row.contractNo"
                  link
                  type="primary"
                  @click.stop="router.push(`/contracts/${row.contractId}`)"
                >
                  {{ row.contractNo }}
                </el-button>
                <span v-else class="text-muted">—</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="endUser"
              :value="(row) => [row.endUserName, row.endUserOrganizationLabel]"
              v-else-if="col.key === 'endUser'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 160"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <div class="user-cell">
                  <div>{{ row.endUserName || '未填写' }}</div>
                  <div v-if="row.endUserOrganizationLabel" class="user-cell__org">
                    {{ row.endUserOrganizationLabel }}
                  </div>
                </div>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="status"
              :value="(row) => STATUS_LABELS[row.lifecycleStatus] ?? row.lifecycleStatus"
              v-else-if="col.key === 'status'"
              :label="col.title"
              :width="col.width || 100"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag
                  :type="
                    row.lifecycleStatus === 'active'
                      ? 'success'
                      : row.lifecycleStatus === 'repairing'
                        ? 'danger'
                        : row.lifecycleStatus === 'delivering' || row.lifecycleStatus === 'installing'
                          ? 'warning'
                          : 'info'
                  "
                  size="small"
                  effect="light"
                >
                  {{ STATUS_LABELS[row.lifecycleStatus] ?? row.lifecycleStatus }}
                </el-tag>
              </template>
            </ListTableColumn>
            <ListTableColumn
              column-type="date"
              v-else-if="col.key === 'warrantyUntil'"
              prop="warrantyUntil"
              :label="col.title"
              :width="col.width || 120"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <span class="mono-num">{{ row.warrantyUntil ?? '未填写' }}</span>
              </template>
            </ListTableColumn>
          </template>
          <RelatedQueryColumn entity-type="asset" />
        </ListTable>
        <div v-if="displayItems.length > 0" class="table-foot">
          <span class="table-foot__total">共 {{ totalUnits }} 台设备</span>
          <el-pagination
            v-if="!tableViewActive && (total > 20)"
            layout="prev, pager, next"
            :total="total"
            :page-size="20"
            :current-page="page"
            @current-change="setQuery({ page: $event })"
          />
        </div>
      </MotionReveal>
    </el-card>

    <el-dialog
      v-model="editorOpen"
      title="新建设备（竞品/客户报告）"
      width="520px"
      append-to-body
      @closed="resetCreateForm"
    >
      <el-form label-position="top">
        <el-form-item label="来源">
          <el-select v-model="form.sourceType" style="width: 100%">
            <el-option label="竞品" value="competitor" />
            <el-option label="客户口述" value="customer_reported" />
            <el-option label="未知" value="unknown" />
          </el-select>
        </el-form-item>
        <el-form-item label="品牌">
          <el-autocomplete
            v-model="form.brand"
            :fetch-suggestions="queryBrandSuggestions"
            placeholder="输入或选择品牌，例如：Haglof"
            clearable
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="型号"><el-input v-model="form.model" /></el-form-item>
        <el-form-item label="序列号（可空）"><el-input v-model="form.serialNo" /></el-form-item>
        <el-form-item label="产权单位">
          <el-autocomplete
            v-model="form.ownerOrganizationLabel"
            v-bind="ownerOrganizationSelection.events"
            :fetch-suggestions="fetchOrganizationSuggestions"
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
            v-bind="installedOrganizationSelection.events"
            :fetch-suggestions="fetchOrganizationSuggestions"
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
  </div>
</template>

<style scoped>
.assets-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.page-head h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.03em;
}

.hint {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.btn-icon {
  margin-right: 4px;
}

.list-card {
  --el-card-border-color: var(--rd-line);
  --el-card-border-radius: var(--rd-radius-lg);
  --el-card-padding: 16px 20px;
}

.aggregate-panel {
  padding: 10px 16px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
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
  gap: 20px;
  align-items: baseline;
  color: var(--rd-muted);
  font-size: 13px;
}

.aggregate-summary__item {
  white-space: nowrap;
}

.aggregate-summary strong {
  margin-right: 4px;
  color: var(--rd-ink);
  font-size: 20px;
  font-weight: 700;
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
}

.aggregate-toggle {
  margin-left: auto;
}

.aggregate-toggle__icon {
  margin-left: 6px;
  transition: transform 160ms ease;
}

.aggregate-toggle__icon.is-expanded {
  transform: rotate(180deg);
}

.aggregate-details {
  margin-top: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--rd-line);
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
  background: color-mix(in srgb, var(--rd-accent) 6%, var(--rd-paper-raised));
}

.aggregate-empty {
  margin: 0;
  color: var(--rd-muted);
  font-size: 12px;
}

.filters {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
  margin-bottom: 14px;
  padding: 8px 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: var(--rd-surface-subtle);
}

.filter-search {
  max-width: 260px;
}

.filter-select {
  width: 140px;
}

.active-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.assets-table {
  width: 100%;
}

.mono-num {
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
}

.text-muted {
  color: var(--rd-muted);
}

.table-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 14px;
}

.table-foot__total {
  color: var(--rd-muted);
  font-size: 13px;
  font-family: var(--rd-mono);
}

.user-cell__org {
  color: var(--rd-muted);
  font-size: 12px;
  line-height: 1.4;
}
</style>
