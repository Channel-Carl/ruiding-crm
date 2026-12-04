<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: invColsAll,
  displayColumns: invColsDisplay,
  savePersonalConfig: saveInvPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetInvDefault,
  saveAsSystemDefault: saveInvSystem,
  isSavingSystem: isInvSavingSystem,
} = useListColumns('inventory-list', getListDefaultColumns('inventory-list'));
import { computed, ref, watch } from 'vue';
import { useResponsive } from '../../composables/useResponsive';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import type {
  InventoryBatchGroupPublic,
  InventoryBatchListQuery,
  InventoryItemListQuery,
  InventoryItemPublic,
} from '@ruiding/shared';
import {
  INVENTORY_CUSTODY_STATUS_LABELS,
  INVENTORY_INTENDED_USE_LABELS,
  INVENTORY_OWNERSHIP_LABELS,
  INVENTORY_QUALITY_STATUS_LABELS,
  labelOf,
} from '@ruiding/shared';
import {
  listInventoryBatchGroups,
  listInventoryItems,
  verifyBatchBalance,
} from '../../api/inventory';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';
import BatchGroupDetails from './components/BatchGroupDetails.vue';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';

const authStore = useAuthStore();
const { isMobile } = useResponsive();
const canViewCost = computed(() => authStore.isAdmin || authStore.canView('procurement'));

const totalSerialValueCents = computed(() => {
  return serialItems.value
    .filter((item) => item.custodyStatus === 'company')
    .reduce((sum, item) => sum + (item.inboundCostCents || 0), 0);
});

const totalBatchValueCents = computed(() => {
  return batchGroups.value.flatMap((group) => group.batches)
    .filter((b) => b.custodyStatus === 'company')
    .reduce((sum, b) => sum + (b.inboundCostCents || 0) * (b.onHandQuantity || 0), 0);
});

const route = useRoute();
const router = useRouter();
const activeTab = computed(() => route.query.tab === 'batch' ? 'batch' : 'serial');

const page = computed(() => Number(route.query.page) || 1);
const pageSize = computed(() => Number(route.query.pageSize) || 20);
const q = computed(() => (route.query.q as string) || '');
const qualityStatus = computed(() => (route.query.qualityStatus as string) || '');
const custodyStatus = computed(() => (route.query.custodyStatus as string) || '');
const sellableOnly = computed(() => route.query.sellableOnly === 'true');
const productId = computed(() => route.query.productId ? Number(route.query.productId) : undefined);

const serialItems = ref<InventoryItemPublic[]>([]);
const serialTotal = ref(0);
const batchGroups = ref<InventoryBatchGroupPublic[]>([]);
const expandedBatchProducts = ref<number[]>([]);
const expandedSerialProducts = ref<string[]>([]);
const batchTotal = ref(0);

const loading = ref(false);
const loaded = ref(false);
const errorMessage = ref('');

interface SerialItemGroup {
  key: string;
  brand: string;
  model: string;
  productName: string;
  specification?: string;
  items: InventoryItemPublic[];
  onHandCount: number;
  sellableCount: number;
  allocatedCount: number;
  otherCount: number;
}

const serialGroups = computed<SerialItemGroup[]>(() => {
  const groups = new Map<string, SerialItemGroup>();
  for (const item of serialItems.value) {
    const key = String(item.productId);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        brand: item.brand,
        model: item.model,
        productName: item.productName ?? '',
        specification: item.specification,
        items: [],
        onHandCount: 0,
        sellableCount: 0,
        allocatedCount: 0,
        otherCount: 0,
      };
      groups.set(key, group);
    }
    group.items.push(item);
    if (item.custodyStatus === 'company') {
      group.onHandCount += 1;
      if (item.isSellable) {
        group.sellableCount += 1;
      } else if (item.isAllocated) {
        group.allocatedCount += 1;
      } else {
        group.otherCount += 1;
      }
    } else if (item.isAllocated) {
      group.allocatedCount += 1;
    }
  }
  return [...groups.values()];
});

const SERIAL_PAGE_SIZE = 200;

async function loadAllSerialItems(
  filters: Omit<InventoryItemListQuery, 'page' | 'pageSize'>,
): Promise<{ items: InventoryItemPublic[]; total: number }> {
  const items: InventoryItemPublic[] = [];
  let total = 0;
  for (let pageNo = 1; ; pageNo += 1) {
    const res = await listInventoryItems({ ...filters, page: pageNo, pageSize: SERIAL_PAGE_SIZE });
    items.push(...res.items);
    total = res.total;
    if (items.length >= total || res.items.length === 0) {
      break;
    }
  }
  return { items, total };
}

function setQuery(params: Record<string, string | number | undefined | boolean>) {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...route.query, ...params })) {
    if (v !== undefined && v !== '' && v !== false) {
      next[k] = String(v);
    }
  }
  void router.push({ query: next });
}

let loadRequest = 0;

async function loadData() {
  const request = ++loadRequest;
  expandedBatchProducts.value = [];
  expandedSerialProducts.value = [];
  loading.value = true;
  errorMessage.value = '';
  try {
    if (activeTab.value === 'serial') {
      const res = await loadAllSerialItems({
        productId: productId.value,
        q: q.value || undefined,
        qualityStatus: qualityStatus.value
          ? (qualityStatus.value as InventoryItemListQuery['qualityStatus'])
          : undefined,
        custodyStatus: custodyStatus.value
          ? (custodyStatus.value as InventoryItemListQuery['custodyStatus'])
          : undefined,
        sellableOnly: sellableOnly.value,
      });
      if (request !== loadRequest) return;
      serialItems.value = res.items;
      serialTotal.value = res.total;
      if (route.query.expand === 'true' && res.items.some((item) => item.productId === productId.value)) {
        expandedSerialProducts.value = [String(productId.value)];
      }
    } else {
      const res = await requestTableRows(page.value, pageSize.value);
      if (request !== loadRequest) return;
      batchGroups.value = res.items;
      batchTotal.value = res.total;
      if (route.query.expand === 'true' && res.items.some((group) => group.productId === productId.value)) {
        expandedBatchProducts.value = [productId.value!];
      }
    }
  } catch (err: any) {
    if (request !== loadRequest) return;
    errorMessage.value = err.message || '加载库存数据失败';
  } finally {
    if (request === loadRequest) {
      loading.value = false;
      loaded.value = true;
    }
  }
}

const listTableRef = ref<TableInstanceLike | null>(null);
const { onTableScroll } = useListScrollRestore({
  ready: () => loaded.value && !loading.value,
  table: listTableRef,
});

watch(
  () => [route.query, activeTab.value],
  () => {
    void loadData();
  },
  { immediate: true },
);

function switchTab(tab: string | number) {
  setQuery({ tab: String(tab), page: 1 });
}

function onSerialExpand(_group: SerialItemGroup, expanded: SerialItemGroup[]) {
  expandedSerialProducts.value = expanded.map((group) => group.key);
}


function onBatchExpand(_group: InventoryBatchGroupPublic, expanded: InventoryBatchGroupPublic[]) {
  expandedBatchProducts.value = expanded.map((group) => group.productId);
}

async function onVerifyBatch(id: number) {
  try {
    const res = await verifyBatchBalance(id);
    if (res.isConsistent) {
      ElMessage.success(`流水校验一致：当前账面余额 ${res.currentOnHand}，不可变流水重建净值 ${res.reconstructedBalance}`);
    } else {
      ElMessage.error(`流水不一致警告！账面余额 ${res.currentOnHand}，流水重建净值 ${res.reconstructedBalance}`);
    }
  } catch (err: any) {
    ElMessage.error(err.message || '流水核对失败');
  }
}

const tableViewActive = ref(false);
function requestTableRows(requestedPage: number, requestedSize: number) {
  return listInventoryBatchGroups({
    productId: productId.value,
    page: requestedPage,
    pageSize: requestedSize,
    q: q.value || undefined,
    qualityStatus: qualityStatus.value ? (qualityStatus.value as InventoryBatchListQuery['qualityStatus']) : undefined,
    custodyStatus: custodyStatus.value ? (custodyStatus.value as InventoryBatchListQuery['custodyStatus']) : undefined,
    sellableOnly: sellableOnly.value,
  });
}
async function loadTablePage(page: number) {
  return tablePage(await requestTableRows(page, TABLE_FETCH_SIZE));
}
</script>

<template>
  <div class="inventory-list-page">
    <MotionReveal content-key="inventory-head">
      <div class="page-head">
        <div>
          <h1>库存台账与批次管理</h1>
          <p class="hint">按稳定实物（序列号一台一档）与数量批次双轨管理仪器库存，全生命周期不可变流水追溯。</p>
        </div>
        <div v-if="canViewCost" class="cost-summary-badge">
          <span>{{ activeTab === 'serial' ? '在库实物总货值' : '本页在库货值' }}：</span>
          <strong class="cost-summary-amount">
            ¥{{ ((activeTab === 'serial' ? totalSerialValueCents : totalBatchValueCents) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}
          </strong>
        </div>
      </div>
    </MotionReveal>

    <MotionReveal content-key="inventory-filter" :delay="40">
      <el-card shadow="never" class="filter-card">
        <div class="filter-row">
          <el-radio-group :model-value="activeTab" @update:model-value="switchTab">
            <el-radio-button label="serial">序列号实物台账</el-radio-button>
            <el-radio-button label="batch">数量批次台账</el-radio-button>
          </el-radio-group>

          <div class="inputs">
            <el-button v-if="productId" @click="setQuery({ productId: undefined, expand: undefined, page: 1 })">
              取消产品定位
            </el-button>
            <el-input
              :model-value="q"
              placeholder="搜索序列号 / 批次号 / 品牌 / 型号"
              clearable
              style="width: 280px"
              @update:model-value="setQuery({ q: $event ? String($event) : undefined, page: 1 })"
            />
            <el-select
              :model-value="qualityStatus || undefined"
              placeholder="品质状态"
              clearable
              style="width: 130px"
              @update:model-value="setQuery({ qualityStatus: $event ? String($event) : undefined, page: 1 })"
            >
              <el-option
                v-for="(label, key) in INVENTORY_QUALITY_STATUS_LABELS"
                :key="key"
                :label="label"
                :value="key"
              />
            </el-select>
            <el-select
              :model-value="custodyStatus || undefined"
              placeholder="保管位置"
              clearable
              style="width: 140px"
              @update:model-value="setQuery({ custodyStatus: $event ? String($event) : undefined, page: 1 })"
            >
              <el-option label="全部保管位置" value="all" />
              <el-option
                v-for="(label, key) in INVENTORY_CUSTODY_STATUS_LABELS"
                :key="key"
                :label="label"
                :value="key"
              />
            </el-select>
            <el-checkbox
              :model-value="sellableOnly"
              @update:model-value="setQuery({ sellableOnly: $event ? 'true' : undefined, page: 1 })"
            >
              仅看当前可售现货
            </el-checkbox>
            <ListColumnSettingPopover
              :all-columns="invColsAll"
              :is-saving-system="isInvSavingSystem"
              @save-personal="saveInvPersonal"
              @reset-default="resetInvDefault"
              @save-system="saveInvSystem"
            />
          </div>
        </div>
      </el-card>
    </MotionReveal>

    <MotionReveal
      :content-key="loading ? 'loading' : `${activeTab}-${page}-${activeTab === 'serial' ? serialTotal : batchTotal}`"
      :delay="80"
    >
      <el-card shadow="never" class="table-card">
        <el-alert
          v-if="errorMessage"
          type="error"
          :title="errorMessage"
          show-icon
          style="margin-bottom: 12px"
        />

        <!-- 手机端实物库存卡片列表 -->
        <div v-if="activeTab === 'serial' && isMobile" class="inv-mobile-list" data-testid="inv-mobile-serial-list">
          <div v-for="grp in serialGroups" :key="grp.key" class="inv-mobile-card">
            <div class="inv-mobile-card__header">
              <div class="inv-mobile-card__title">
                <strong>{{ grp.brand }} {{ grp.model }}</strong>
                <span v-if="grp.productName" class="inv-mobile-card__sub">{{ grp.productName }}</span>
              </div>
            </div>
            <div class="inv-mobile-card__stats">
              <span class="inv-badge inv-badge--onhand">在库 {{ grp.onHandCount }}</span>
              <span class="inv-badge inv-badge--sellable">可售 {{ grp.sellableCount }}</span>
              <span v-if="grp.allocatedCount" class="inv-badge inv-badge--allocated">锁定 {{ grp.allocatedCount }}</span>
            </div>
            <div class="inv-mobile-items">
              <div
                v-for="item in grp.items"
                :key="item.id"
                class="inv-mobile-item"
                @click="router.push(`/inventory/items/${item.id}`)"
              >
                <div class="inv-item-top">
                  <span class="inv-item-sn">{{ item.serialNo }}</span>
                  <div class="inv-item-tags">
                    <el-tag
                      :type="item.isSellable ? 'success' : item.isAllocated ? 'warning' : 'info'"
                      size="small"
                    >
                      {{ item.isSellable ? "可售现货" : item.isAllocated ? "已锁定" : "不可售" }}
                    </el-tag>
                    <el-tag size="small" type="info">
                      {{ labelOf(INVENTORY_QUALITY_STATUS_LABELS, item.qualityStatus) }}
                    </el-tag>
                  </div>
                </div>
                <div class="inv-item-meta">
                  <span>{{ labelOf(INVENTORY_OWNERSHIP_LABELS, item.ownership) }} · {{ labelOf(INVENTORY_CUSTODY_STATUS_LABELS, item.custodyStatus) }}</span>
                  <span v-if="canViewCost && item.inboundCostCents !== undefined" class="inv-item-cost">
                    成本 ¥{{ (item.inboundCostCents / 100).toFixed(2) }}
                  </span>
                </div>
                <div v-if="item.isAllocated && item.allocatedContractId" class="inv-item-link" @click.stop>
                  <el-link type="warning" @click="router.push(`/contracts/${item.allocatedContractId}`)">
                    锁定至 {{ item.allocatedContractNo }}
                  </el-link>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Serial Items Table: 按品牌 + 型号聚合，展开后逐台看序列号 -->
        <ListTable
          table-id="inventory-serial"
          :save-width="saveDraggedWidth"
          v-else-if="activeTab === 'serial'"
          ref="listTableRef"
          v-loading="loading"
          :data="serialGroups"
          row-key="key"
          :expand-row-keys="expandedSerialProducts"
          style="width: 100%"
          empty-text="暂无实物库存设备"
          @scroll="onTableScroll"
          @expand-change="onSerialExpand"
        >
          <el-table-column type="expand">
            <template #default="{ row }">
              <div class="serial-expand">
                <el-table :data="row.items" size="small" style="width: 100%">
                  <el-table-column label="序列号 / 实物标识" min-width="160">
                    <template #default="{ row: item }">
                      <el-link type="primary" @click="router.push(`/inventory/items/${item.id}`)">
                        <strong>{{ item.serialNo }}</strong>
                      </el-link>
                    </template>
                  </el-table-column>
                  <el-table-column label="入库日期" width="110">
                    <template #default="{ row: item }">
                      <span>{{ item.inboundDate || '-' }}</span>
                    </template>
                  </el-table-column>
                  <el-table-column v-if="canViewCost" label="进货成本" width="110" align="right">
                    <template #default="{ row: item }">
                      <span v-if="item.inboundCostCents !== undefined" class="mono" style="color: var(--rd-ink); font-weight: 600">
                        ¥{{ (item.inboundCostCents / 100).toFixed(2) }}
                      </span>
                      <span v-else class="mono" style="color: var(--rd-muted)">-</span>
                    </template>
                  </el-table-column>
                  <el-table-column label="归属与保管" min-width="150">
                    <template #default="{ row: item }">
                      <div>{{ labelOf(INVENTORY_OWNERSHIP_LABELS, item.ownership) }}</div>
                      <small style="color: var(--rd-ink-soft)">{{
                        labelOf(INVENTORY_CUSTODY_STATUS_LABELS, item.custodyStatus)
                      }}</small>
                    </template>
                  </el-table-column>
                  <el-table-column label="用途" width="100">
                    <template #default="{ row: item }">
                      {{ labelOf(INVENTORY_INTENDED_USE_LABELS, item.intendedUse) }}
                    </template>
                  </el-table-column>
                  <el-table-column label="品质" width="100">
                    <template #default="{ row: item }">
                      <el-tag
                        :type="
                          item.qualityStatus === 'qualified'
                            ? 'success'
                            : item.qualityStatus === 'repair'
                              ? 'warning'
                              : item.qualityStatus === 'scrapped' || item.qualityStatus === 'unqualified'
                                ? 'danger'
                                : 'info'
                        "
                        size="small"
                      >
                        {{ labelOf(INVENTORY_QUALITY_STATUS_LABELS, item.qualityStatus) }}
                      </el-tag>
                    </template>
                  </el-table-column>
                  <el-table-column label="现货可售 / 锁定状态" min-width="150">
                    <template #default="{ row: item }">
                      <div>
                        <el-tag
                          :type="item.isSellable ? 'success' : item.isAllocated ? 'warning' : 'info'"
                          size="small"
                        >
                          {{ item.isSellable ? '可售现货' : item.isAllocated ? '已锁定' : '不可售' }}
                        </el-tag>
                      </div>
                      <div v-if="item.isAllocated && item.allocatedContractId" style="margin-top: 4px; font-size: 12px;">
                        <el-link
                          type="warning"
                          @click="router.push(`/contracts/${item.allocatedContractId}`)"
                        >
                          锁定至 {{ item.allocatedContractNo }}
                        </el-link>
                      </div>
                    </template>
                  </el-table-column>
                  <el-table-column label="客户设备占位" min-width="140">
                    <template #default="{ row: item }">
                      <el-link
                        v-if="item.activeAssetId"
                        type="primary"
                        @click="router.push(`/assets/${item.activeAssetId}`)"
                      >
                        已绑定设备 #{{ item.activeAssetId }}
                        <span v-if="item.activeAssetCustomerName">({{ item.activeAssetCustomerName }})</span>
                      </el-link>
                      <span v-else style="color: var(--rd-muted)">在库未绑定</span>
                    </template>
                  </el-table-column>
                  <el-table-column label="操作" width="90">
                    <template #default="{ row: item }">
                      <el-button link type="primary" @click="router.push(`/inventory/items/${item.id}`)">
                        详情
                      </el-button>
                    </template>
                  </el-table-column>
                <RelatedQueryColumn entity-type="inventory_item" />
                </el-table>
              </div>
            </template>
          </el-table-column>
          <template v-for="col in invColsDisplay" :key="col.key">
            <ListTableColumn
              field="brandModel"
              :value="(row) => [row.brand, row.model, row.specification]"
              v-if="col.key === 'brandModel'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 180"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <div><strong>{{ row.brand }}</strong></div>
                <small style="color: var(--rd-muted)">{{ row.model }}{{ row.specification ? ` · ${row.specification}` : '' }}</small>
              </template>
            </ListTableColumn>
            <ListTableColumn
              v-else-if="col.key === 'productName'"
              prop="productName"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 160"
              :resize-min-width="col.minWidth"
            />
            <ListTableColumn
              field="totalInStock"
              :value="(row) => row.onHandCount"
              v-else-if="col.key === 'totalInStock'"
              :label="col.title"
              :width="col.width || 110"
              :resize-min-width="col.minWidth"
              align="right"
            >
              <template #default="{ row }">
                <strong>{{ row.onHandCount }}</strong>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="available"
              :value="(row) => row.sellableCount"
              v-else-if="col.key === 'available'"
              :label="col.title"
              :width="col.width || 90"
              :resize-min-width="col.minWidth"
              align="right"
            >
              <template #default="{ row }">
                <span :style="{ color: row.sellableCount > 0 ? 'var(--rd-success-ink)' : 'var(--rd-muted)' }">{{ row.sellableCount }}</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="locked"
              :value="(row) => row.allocatedCount"
              v-else-if="col.key === 'locked'"
              :label="col.title"
              :width="col.width || 90"
              :resize-min-width="col.minWidth"
              align="right"
            >
              <template #default="{ row }">
                <span :style="{ color: row.allocatedCount > 0 ? 'var(--rd-warning-ink)' : 'var(--rd-muted)' }">{{ row.allocatedCount }}</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="other"
              :value="(row) => row.otherCount"
              v-else-if="col.key === 'other'"
              :label="col.title"
              :width="col.width || 90"
              :resize-min-width="col.minWidth"
              align="right"
            >
              <template #default="{ row }">
                <span style="color: var(--rd-muted)">{{ row.otherCount }}</span>
              </template>
            </ListTableColumn>
          </template>
        <RelatedQueryColumn entity-type="product" id-field="productId" />
        </ListTable>

        <!-- Products expand to batch rows; each batch expands to its contract allocations. -->
        <ListTable
          table-id="inventory-batch"
          @update:active="tableViewActive = $event"
          :page-size="pageSize"
          :load-page="loadTablePage"
          v-else
          ref="listTableRef"
          v-loading="loading"
          class="batch-table"
          :data="batchGroups"
          row-key="productId"
          :expand-row-keys="expandedBatchProducts"
          style="width: 100%"
          empty-text="暂无数量批次库存"
          @expand-change="onBatchExpand"
          @scroll="onTableScroll"
        >
          <el-table-column type="expand">
            <template #default="{ row }">
              <div v-if="expandedBatchProducts.includes(row.productId)" class="batch-expand">
                <BatchGroupDetails :batches="row.batches" :can-view-cost="canViewCost" @verify="onVerifyBatch" />
              </div>
            </template>
          </el-table-column>
          <ListTableColumn field="brandModel" :value="(row) => [row.brand, row.model, row.specification]" label="品牌 / 型号" min-width="180">
            <template #default="{ row }">
              <div><strong>{{ row.brand || '-' }}</strong></div>
              <small style="color: var(--rd-muted)">{{ row.model || '-' }}{{ row.specification ? ` · ${row.specification}` : '' }}</small>
            </template>
          </ListTableColumn>
          <ListTableColumn prop="productName" label="产品名称" min-width="160" />
          <ListTableColumn field="batches" :value="(row) => row.batches.length" label="批次数" width="90" align="right">
            <template #default="{ row }">{{ row.batches.length }}</template>
          </ListTableColumn>
          <ListTableColumn field="onHandQuantity" label="在库总数" width="110" align="right">
            <template #default="{ row }">{{ row.onHandQuantity }} {{ row.productUnit || '件' }}</template>
          </ListTableColumn>
          <ListTableColumn field="allocatedQuantity" label="占用总数" width="110" align="right">
            <template #default="{ row }">{{ row.allocatedQuantity }} {{ row.productUnit || '件' }}</template>
          </ListTableColumn>
          <ListTableColumn field="availableQuantity" label="可用总数" width="110" align="right">
            <template #default="{ row }">
              <strong :style="{ color: row.availableQuantity > 0 ? 'var(--rd-success-ink)' : 'var(--rd-muted)' }">
                {{ row.availableQuantity }} {{ row.productUnit || '件' }}
              </strong>
            </template>
          </ListTableColumn>
        <RelatedQueryColumn entity-type="product" id-field="productId" />
        </ListTable>

        <div v-if="activeTab === 'batch'" class="pagination-row">
          <el-pagination
            v-if="!tableViewActive"
            :current-page="page"
            :page-size="pageSize"
            :total="batchTotal"
            :page-sizes="[10, 20, 50, 100]"
            layout="total, sizes, prev, pager, next"
            @current-change="setQuery({ page: $event })"
            @size-change="setQuery({ pageSize: $event, page: 1 })"
          />
        </div>
      </el-card>
    </MotionReveal>

  </div>
</template>

<style scoped>
.inventory-list-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.page-head h1 {
  margin: 0 0 4px 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
}

.hint {
  margin: 0;
  font-size: 13px;
  color: var(--rd-muted);
}

.cost-summary-badge {
  display: flex;
  align-items: center;
  background-color: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 8px;
  padding: 8px 16px;
  font-size: 13px;
  color: var(--rd-success-ink);
}

.cost-summary-amount {
  font-size: 16px;
  font-weight: 700;
  margin-left: 6px;
  font-family: var(--rd-mono);
}

.filter-card :deep(.el-card__body) {
  padding: 14px 18px;
}

.filter-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.inputs {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.table-card :deep(.el-card__body) {
  padding: 16px;
}

.serial-expand,
.batch-expand {
  padding: 4px 16px 12px 48px;
  background: var(--rd-surface-subtle);
}

.batch-table {
  container-type: inline-size;
}

.batch-expand {
  width: 100cqw;
  max-width: 100%;
  box-sizing: border-box;
}

@media (max-width: 640px) {
  .batch-expand {
    padding-inline: 12px;
  }
}

.pagination-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

/* 手机端库存卡片样式 */
.inv-mobile-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.inv-mobile-card {
  padding: 12px 14px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
}

.inv-mobile-card__header {
  margin-bottom: 6px;
}

.inv-mobile-card__title strong {
  font-size: 15px;
  color: var(--rd-ink);
}

.inv-mobile-card__sub {
  margin-left: 8px;
  font-size: 12px;
  color: var(--rd-muted);
}

.inv-mobile-card__stats {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
}

.inv-badge {
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
}

.inv-badge--onhand {
  background: var(--rd-surface-subtle);
  color: var(--rd-ink);
}

.inv-badge--sellable {
  background: #f0fdf4;
  color: var(--rd-success-ink);
}

.inv-badge--allocated {
  background: #fffbeb;
  color: var(--rd-warning-ink);
}

.inv-mobile-items {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-top: 1px solid var(--rd-line);
  padding-top: 8px;
}

.inv-mobile-item {
  padding: 8px 10px;
  background: var(--rd-surface-subtle);
  border-radius: 4px;
  cursor: pointer;
}

.inv-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.inv-item-sn {
  font-family: var(--rd-mono);
  font-weight: 600;
  font-size: 13px;
  color: var(--rd-accent-strong);
}

.inv-item-tags {
  display: flex;
  gap: 4px;
}

.inv-item-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 4px;
  font-size: 11px;
  color: var(--rd-muted);
}

.inv-item-cost {
  color: var(--rd-accent);
  font-weight: 500;
}

.inv-item-link {
  margin-top: 4px;
  font-size: 12px;
}
</style>
