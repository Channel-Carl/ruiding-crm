<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import ProductReviewPanel from '../../components/ProductReviewPanel.vue';
import ProductMaintenanceConfig from '../../components/ProductMaintenanceConfig.vue';
import { useProductReview } from '../../composables/useProductReview';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import { ElMessage } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import { productMaintenanceConfigSchema, type ProductPublic, type ProductMaintenanceItem } from '@ruiding/shared';
import {
  activateProduct,
  createProduct,
  deactivateProduct,
  getProduct,
  listProducts,
  listProductBrands,
  patchProduct,
} from '../../api/catalog';
import { listSuppliers } from '../../api/supplier';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';
import SupplierQuickCreateDialog from '../../components/SupplierQuickCreateDialog.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: prodColsAll,
  displayColumns: prodColsDisplay,
  savePersonalConfig: saveProdPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetProdDefault,
  saveAsSystemDefault: saveProdSystem,
  isSavingSystem: isProdSavingSystem,
} = useListColumns('product-list', getListDefaultColumns('product-list'));

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('system'));
const canViewContractAmount = computed(
  () => auth.canView('contract') && auth.canViewContractField('canViewAmount'),
);

function goToPricingAnalysis(productId: number) {
  void router.push({
    path: '/system/pricing-analysis',
    query: { productId: String(productId) },
  });
}

const items = ref<ProductPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const review=useProductReview();
const editorOpen = ref(false);
const editing = ref<ProductPublic | null>(null);
const maintenanceItems = ref<ProductMaintenanceItem[]>([]);
const suppliersList = ref<Array<{ id: number; name: string }>>([]);

interface FormSupplierRow {
  supplierId: number | undefined;
  isDefault: boolean;
  remark: string;
}

const form = ref({
  brand: '',
  model: '',
  specification: '',
  name: '',
  category: '',
  description: '',
  inventoryMode: null as string | null,
  unit: '',
  createsCustomerAsset: true,
  suppliers: [] as FormSupplierRow[],
});
const detail = ref<ProductPublic | null>(null);

async function ensureSuppliers() {
  if (suppliersList.value.length === 0) {
    try {
      const res = await listSuppliers({ page: 1, pageSize: 100, isActive: true });
      suppliersList.value = res.items;
    } catch {
      // 忽略错误
    }
  }
}

function addSupplierRow() {
  const isFirst = form.value.suppliers.length === 0;
  form.value.suppliers.push({
    supplierId: undefined,
    isDefault: isFirst,
    remark: isFirst ? '直采原厂' : '国内总代',
  });
}

function removeSupplierRow(idx: number) {
  form.value.suppliers.splice(idx, 1);
  const first = form.value.suppliers[0];
  if (first && !form.value.suppliers.some((s) => s.isDefault)) {
    first.isDefault = true;
  }
}

function setDefaultSupplier(idx: number) {
  form.value.suppliers.forEach((s, i) => {
    s.isDefault = i === idx;
  });
}

const quickSupplierOpen = ref(false);
const quickSupplierFilterQuery = ref('');
const quickSupplierTargetIdx = ref<number | null>(null);

function onSupplierFilter(query: string) {
  quickSupplierFilterQuery.value = query;
}

function openQuickSupplier(idx?: number) {
  quickSupplierTargetIdx.value = idx !== undefined ? idx : null;
  quickSupplierOpen.value = true;
}

function onSupplierCreated(created: { id: number; name: string }) {
  if (!suppliersList.value.some((s) => s.id === created.id)) {
    suppliersList.value.push({ id: created.id, name: created.name });
  }
  const idx = quickSupplierTargetIdx.value;
  if (idx !== null && form.value.suppliers[idx]) {
    form.value.suppliers[idx].supplierId = created.id;
  } else {
    form.value.suppliers.push({
      supplierId: created.id,
      isDefault: form.value.suppliers.length === 0,
      remark: form.value.suppliers.length === 0 ? '直采原厂' : '国内总代',
    });
  }
  quickSupplierFilterQuery.value = '';
}

const { setQuery } = useListRouteQuery();

const q = computed(() => String(route.query.q ?? ''));
const brand = computed(() => String(route.query.brand ?? ''));
const category = computed(() => String(route.query.category ?? ''));
const inventoryMode = computed(() => String(route.query.inventoryMode ?? ''));
const includeInactive = computed(() => route.query.includeInactive === '1');
const page = computed(() => Number(route.query.page ?? '1') || 1);

async function load() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const data = await requestTableRows(page.value, 20);
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载产品');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
  void ensureBrands();
});
watch(
  () => [q.value, brand.value, category.value, inventoryMode.value, includeInactive.value, page.value],
  () => {
    void load();
  },
);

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
  editing.value = null;
  maintenanceItems.value = [];
  form.value = {
    brand: '',
    model: '',
  specification: '',
    name: '',
    category: '',
    description: '',
    inventoryMode: null,
    unit: '',
    createsCustomerAsset: true,
    suppliers: [
      {
        supplierId: undefined,
        isDefault: true,
        remark: '直采原厂',
      },
    ],
  };
  quickSupplierFilterQuery.value = '';
  void ensureSuppliers();
  editorOpen.value = true;
}

function openEdit(row: ProductPublic) {
  editing.value = row;
  const existingSuppliers: FormSupplierRow[] = (row.suppliers || []).map((s) => ({
    supplierId: s.supplierId,
    isDefault: s.isDefault,
    remark: s.remark || '',
  }));
  if (existingSuppliers.length === 0 && row.supplierId) {
    existingSuppliers.push({
      supplierId: row.supplierId,
      isDefault: true,
      remark: '直采原厂',
    });
  }
  if (existingSuppliers.length === 0) {
    existingSuppliers.push({
      supplierId: undefined,
      isDefault: true,
      remark: '直采原厂',
    });
  }
  form.value = {
    brand: row.brand,
    model: row.model,
    specification: row.specification || '',
    name: row.name,
    category: row.category,
    description: row.description ?? '',
    inventoryMode: row.inventoryMode ?? null,
    unit: row.unit ?? '',
    createsCustomerAsset: row.createsCustomerAsset,
    suppliers: existingSuppliers,
  };
  quickSupplierFilterQuery.value = '';
  void ensureSuppliers();
  editorOpen.value = true;
}

function onInventoryModeChange(mode: string | null) {
  if (mode === 'batch' || mode === 'none') {
    form.value.createsCustomerAsset = false;
  } else if (mode === 'serial') {
    form.value.createsCustomerAsset = true;
  }
}

function conflictText(error: unknown): string {
  return formatApiError(error, '保存失败');
}

watch(()=>[form.value.brand,form.value.model,form.value.name,form.value.specification],()=>review.reset());
async function useExistingProduct(product: ProductPublic) {
  detail.value=await getProduct(product.id);editorOpen.value=false;
}
async function onSave() {
  try {
    const validSuppliers = form.value.suppliers
      .filter((s) => typeof s.supplierId === 'number')
      .map((s) => ({
        supplierId: s.supplierId!,
        isDefault: s.isDefault,
        remark: s.remark.trim() || null,
      }));
    const payload = {
      brand: form.value.brand,
      model: form.value.model,
      specification: form.value.specification,
      ...review.payload(),
      name: form.value.name,
      category: form.value.category,
      description: form.value.description,
      unit: form.value.unit || null,
      inventoryMode: form.value.inventoryMode || null,
      createsCustomerAsset: form.value.createsCustomerAsset,
      suppliers: validSuppliers,
    };
    if (editing.value) {
      await patchProduct(editing.value.id, {
        ...payload,
        rowVersion: editing.value.rowVersion,
      });
    } else {
      const parsed = productMaintenanceConfigSchema.shape.items.safeParse(maintenanceItems.value);
      if (!parsed.success) {
        ElMessage.warning(parsed.error.issues[0]?.message ?? '请检查维护配置');
        return;
      }
      await createProduct({ ...payload, maintenanceItems: parsed.data });
    }
    editorOpen.value = false;
    await load();
  } catch (error) {
    review.handle(error);
    errorMessage.value = conflictText(error);
  }
}

async function onToggle(row: ProductPublic) {
  try {
    if (row.isActive) {
      await deactivateProduct(row.id, row.rowVersion);
    } else {
      await activateProduct(row.id, row.rowVersion);
    }
    await load();
  } catch (error) {
    errorMessage.value = formatApiError(error, '更新失败');
  }
}

async function openDetail(row: ProductPublic) {
  try {
    detail.value = await getProduct(row.id);
  } catch (error) {
    ElMessage.error(formatApiError(error, '无法读取详情'));
  }
}

const tableViewActive = ref(false);
function requestTableRows(requestedPage: number, requestedSize: number) {
  return listProducts({
    q: q.value || undefined,
    brand: brand.value || undefined,
    category: category.value || undefined,
    inventoryMode: inventoryMode.value || undefined,
    includeInactive: includeInactive.value,
    page: requestedPage,
    pageSize: requestedSize,
  });
}
async function loadTablePage(page: number) {
  return tablePage(await requestTableRows(page, TABLE_FETCH_SIZE));
}
</script>

<template>
  <div class="products-page">
    <header class="page-head">
      <div>
        <h1>产品型号</h1>
        <p class="hint">统一维护仪器设备品牌、型号与产品基础信息</p>
      </div>
      <el-button v-if="canEdit" type="primary" @click="openCreate">
        <el-icon class="btn-icon"><Plus /></el-icon>新建产品
      </el-button>
    </header>

    <el-card class="list-card">
      <div class="filters">
        <el-input
          :model-value="q"
          placeholder="搜索品牌/型号/名称"
          clearable
          @update:model-value="setQuery({ q: $event, page: 1 })"
        />
        <el-autocomplete
          :model-value="brand"
          :fetch-suggestions="queryBrandSuggestions"
          placeholder="品牌"
          clearable
          @update:model-value="setQuery({ brand: $event, page: 1 })"
          @select="setQuery({ brand: $event.value, page: 1 })"
        />
        <el-input
          :model-value="category"
          placeholder="类别"
          clearable
          @update:model-value="setQuery({ category: $event, page: 1 })"
        />
        <el-select
          :model-value="inventoryMode || undefined"
          placeholder="库存管理模式"
          clearable
          style="width: 140px"
          @update:model-value="setQuery({ inventoryMode: $event ? String($event) : undefined, page: 1 })"
        >
          <el-option label="序列号实物" value="serial" />
          <el-option label="数量批次" value="batch" />
          <el-option label="非库存品" value="none" />
          <el-option label="待配置" value="unconfigured" />
        </el-select>
        <el-checkbox
          :model-value="includeInactive"
          @update:model-value="setQuery({ includeInactive: $event ? '1' : undefined, page: 1 })"
        >
          含停用
        </el-checkbox>
        <ListColumnSettingPopover
          :all-columns="prodColsAll"
          :is-saving-system="isProdSavingSystem"
          @save-personal="saveProdPersonal"
          @reset-default="resetProdDefault"
          @save-system="saveProdSystem"
        />
      </div>

      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />

      <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}`">
        <el-skeleton v-if="loading" :rows="5" animated />
        <el-empty
          v-else-if="items.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的产品')"
        />
        <ListTable
          table-id="products"
          @update:active="tableViewActive = $event"
          :page-size="20"
          :load-page="loadTablePage"
          :save-width="saveDraggedWidth" v-else :data="items" class="product-table">
          <template v-for="col in prodColsDisplay" :key="col.key">
            <ListTableColumn
              v-if="col.key === 'brand'"
              prop="brand"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 120"
              :resize-min-width="col.minWidth"
            />
            <ListTableColumn
              v-else-if="col.key === 'specification'"
              prop="specification"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 140"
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
              v-else-if="col.key === 'name'"
              prop="name"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 200"
              :resize-min-width="col.minWidth"
            />
            <ListTableColumn
              field="suppliers"
              :value="(row) => row.suppliers?.map((supplier: { supplierName: string }) => supplier.supplierName) ?? row.supplierName"
              v-else-if="col.key === 'suppliers'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 190"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <div v-if="row.suppliers && row.suppliers.length > 0" class="supplier-cell">
                  <div
                    v-for="s in row.suppliers.slice(0, 2)"
                    :key="s.supplierId"
                    class="supplier-tag-line"
                  >
                    <span class="supplier-name-text">{{ s.supplierName }}</span>
                    <el-tag
                      :type="s.isDefault ? 'success' : 'info'"
                      size="small"
                      effect="plain"
                      class="supplier-role-tag"
                    >
                      {{ s.remark || (s.isDefault ? '直采原厂' : '国内总代') }}
                    </el-tag>
                  </div>
                  <el-popover
                    v-if="row.suppliers.length > 2"
                    placement="top-start"
                    :width="280"
                    trigger="hover"
                  >
                    <template #reference>
                      <el-link type="primary" :underline="false" style="font-size: 12px; margin-top: 2px">
                        +{{ row.suppliers.length - 2 }} 家更多渠道
                      </el-link>
                    </template>
                    <div class="popover-supplier-list">
                      <div
                        v-for="s in row.suppliers"
                        :key="s.supplierId"
                        class="popover-supplier-item"
                      >
                        <span style="font-weight: 500">{{ s.supplierName }}</span>
                        <el-tag :type="s.isDefault ? 'success' : 'info'" size="small">
                          {{ s.remark || (s.isDefault ? '直采原厂' : '国内总代') }}
                        </el-tag>
                      </div>
                    </div>
                  </el-popover>
                </div>
                <span v-else-if="row.supplierName">{{ row.supplierName }}</span>
                <span v-else style="color: var(--rd-muted)">-</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              v-else-if="col.key === 'category'"
              prop="category"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 110"
              :resize-min-width="col.minWidth"
            />
            <ListTableColumn
              field="inventoryMode"
              :value="(row) => row.inventoryMode === 'serial' ? '序列号' : row.inventoryMode === 'batch' ? '批次' : '无库存'"
              v-else-if="col.key === 'inventoryMode'"
              :label="col.title"
              :width="col.width || 110"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag v-if="row.inventoryMode === 'serial'" type="success" size="small">序列号实物</el-tag>
                <el-tag v-else-if="row.inventoryMode === 'batch'" type="primary" size="small">数量批次</el-tag>
                <el-tag v-else-if="row.inventoryMode === 'none'" type="info" size="small">非库存品</el-tag>
                <el-tag v-else type="warning" size="small">待配置</el-tag>
              </template>
            </ListTableColumn>
            <ListTableColumn
              v-else-if="col.key === 'unit'"
              prop="unit"
              :label="col.title"
              :width="col.width || 70"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">{{ row.unit || '-' }}</template>
            </ListTableColumn>
            <ListTableColumn
              field="contractPerformance"
              :value="(row) => row.salesMetrics?.totalSoldQuantity"
              v-else-if="col.key === 'contractPerformance'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 140"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <div v-if="row.salesMetrics && row.salesMetrics.contractCount > 0" class="product-sales-cell">
                  <span class="product-sales-qty">已签 <strong>{{ row.salesMetrics.totalSoldQuantity }}</strong> {{ row.unit || '件' }}</span>
                  <span v-if="row.salesMetrics.avgPriceCents" class="product-sales-price">
                    均价 ¥{{ Math.round(row.salesMetrics.avgPriceCents / 100).toLocaleString() }}
                  </span>
                </div>
                <span v-else style="color: var(--rd-muted); font-size: 13px;">暂无成交</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="status"
              :value="(row) => row.isActive ? '启用' : '停用'"
              v-else-if="col.key === 'status'"
              :label="col.title"
              :width="col.width || 80"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag :type="row.isActive ? 'success' : 'info'" size="small" effect="light">
                  {{ row.isActive ? '启用' : '停用' }}
                </el-tag>
              </template>
            </ListTableColumn>
          </template>
          <el-table-column label="操作" width="240" align="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openDetail(row)">详情</el-button>
              <el-button
                v-if="canViewContractAmount"
                link
                type="primary"
                @click="goToPricingAnalysis(row.id)"
              >
                价格分析
              </el-button>
              <el-button v-if="canEdit" link type="primary" @click="openEdit(row)">编辑</el-button>
              <el-button
                v-if="canEdit"
                link
                :type="row.isActive ? 'danger' : 'success'"
                @click="onToggle(row)"
              >
                {{ row.isActive ? '停用' : '启用' }}
              </el-button>
            </template>
          </el-table-column>
        <RelatedQueryColumn entity-type="product" />
        </ListTable>
        <el-pagination
          v-if="!tableViewActive && (total > 20)"
          layout="prev, pager, next"
          :total="total"
          :page-size="20"
          :current-page="page"
          @current-change="setQuery({ page: $event })"
        />
      </MotionReveal>
    </el-card>

    <el-dialog v-model="editorOpen" :title="editing ? '编辑产品' : '新建产品'" append-to-body :width="editing ? '640px' : '860px'">
      <el-alert v-if="errorMessage" type="error" :title="errorMessage" :closable="false" style="margin-bottom:12px" />
      <el-form label-position="top">
        <el-form-item label="品牌" required>
          <el-autocomplete
            v-model="form.brand"
            :fetch-suggestions="queryBrandSuggestions"
            placeholder="输入或选择品牌，例如：Haglof"
            clearable
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="型号" required><el-input v-model="form.model" /></el-form-item>
        <el-form-item label="规格/配置"><el-input v-model="form.specification" maxlength="500" placeholder="同品牌型号的不同产品须注明配置差异" /></el-form-item>
        <el-form-item label="名称" required><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="供货渠道 (厂商与总代)">
          <div class="supplier-editor-block">
            <div v-if="form.suppliers.length === 0" class="empty-supplier-box">
              <span style="color: var(--rd-muted); font-size: 13px">暂未关联供货厂商（选填）</span>
              <div style="display: flex; gap: 8px">
                <el-button size="small" @click="addSupplierRow">添加供货渠道</el-button>
                <el-button size="small" type="primary" plain @click="openQuickSupplier()">就地新建供应商</el-button>
              </div>
            </div>
            <div v-else class="supplier-row-list">
              <div
                v-for="(s, idx) in form.suppliers"
                :key="idx"
                class="supplier-channel-row"
              >
                <div class="channel-select-group">
                  <el-select
                    v-model="s.supplierId"
                    placeholder="选择供货厂商或供应商（支持模糊搜索）"
                    clearable
                    filterable
                    @filter="onSupplierFilter"
                    style="flex: 1"
                  >
                    <el-option
                      v-for="sup in suppliersList"
                      :key="sup.id"
                      :label="sup.name"
                      :value="sup.id"
                    />
                    <ProductReviewPanel :candidates="review.candidates.value" v-model:reason="review.reason.value" @select="useExistingProduct" />
      <template #footer>
                      <div class="select-dropdown-footer">
                        <el-button link type="primary" size="small" @click="openQuickSupplier(idx)">
                          <el-icon><Plus /></el-icon> 没找到？就地新建供应商
                        </el-button>
                      </div>
                    </template>
                  </el-select>
                  <el-button link type="primary" @click="openQuickSupplier(idx)">新建</el-button>
                </div>
                <el-input
                  v-model="s.remark"
                  placeholder="身份(直采原厂/国内总代)"
                  style="width: 140px"
                />
                <el-tooltip
                  :content="s.isDefault ? '当前为默认主原厂' : '设为默认主原厂'"
                  placement="top"
                >
                  <el-radio
                    :model-value="s.isDefault"
                    :label="true"
                    class="channel-default-radio"
                    @change="setDefaultSupplier(idx)"
                  >
                    主原厂
                  </el-radio>
                </el-tooltip>
                <el-button
                  link
                  type="danger"
                  @click="removeSupplierRow(idx)"
                >
                  删除
                </el-button>
              </div>
              <div class="add-channel-actions">
                <el-button size="small" :icon="Plus" @click="addSupplierRow">
                  添加其他供货渠道 (如总代)
                </el-button>
                <el-button size="small" type="primary" plain :icon="Plus" @click="openQuickSupplier()">
                  就地新建供应商并添加
                </el-button>
              </div>
            </div>
          </div>
        </el-form-item>
        <el-form-item label="类别" required><el-input v-model="form.category" /></el-form-item>
        <el-form-item label="库存管理方式">
          <el-select v-model="form.inventoryMode" placeholder="请选择模式（不选为待配置）" clearable style="width: 100%" @change="onInventoryModeChange">
            <el-option label="序列号实物 (一台一档、跟踪SN)" value="serial" />
            <el-option label="数量批次 (按数量收发，无SN)" value="batch" />
            <el-option label="非库存品 (服务/耗材/虚拟项)" value="none" />
          </el-select>
        </el-form-item>
        <el-form-item label="计量单位">
          <el-input
            v-model="form.unit"
            placeholder="只填单位名称，例如：台、套、件、包、支"
            maxlength="20"
          />
        </el-form-item>
        <el-form-item label="自动建设备档案">
          <div style="display: flex; align-items: flex-start; gap: 10px;">
            <el-switch v-model="form.createsCustomerAsset" />
            <span style="color: var(--rd-muted); font-size: 13px; line-height: 1.6;">
              选「是」：合同一签，系统就按台数在设备台账里建好设备，序列号以后再填（仪器类选「是」）。<br />
              选「否」：不建设备档案，只在合同和发货里留记录（数据线、耗材、服务类选「否」）。
            </span>
          </div>
        </el-form-item>
        <el-form-item label="说明">
          <el-input v-model="form.description" type="textarea" />
        </el-form-item>
      </el-form>
      <ProductMaintenanceConfig v-if="editorOpen && !editing" v-model="maintenanceItems" />
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onSave">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog
      :model-value="detail !== null"
      title="产品详情"
      width="860px"
      append-to-body
      @close="detail = null"
    >
      <el-descriptions v-if="detail" :column="1" border>
        <el-descriptions-item label="品牌">{{ detail.brand }}</el-descriptions-item>
        <el-descriptions-item label="型号">{{ detail.model }}</el-descriptions-item>
        <el-descriptions-item label="规格/配置">{{ detail.specification || '未注明' }}</el-descriptions-item>
        <el-descriptions-item label="名称">{{ detail.name }}</el-descriptions-item>
        <el-descriptions-item label="主供货厂商">{{ detail.supplierName || '未指定' }}</el-descriptions-item>
        <el-descriptions-item label="类别">{{ detail.category }}</el-descriptions-item>
        <el-descriptions-item label="库存模式">
          <el-tag v-if="detail.inventoryMode === 'serial'" type="success" size="small">序列号实物</el-tag>
          <el-tag v-else-if="detail.inventoryMode === 'batch'" type="primary" size="small">数量批次</el-tag>
          <el-tag v-else-if="detail.inventoryMode === 'none'" type="info" size="small">非库存品</el-tag>
          <el-tag v-else type="warning" size="small">待配置</el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="计量单位">{{ detail.unit || '-' }}</el-descriptions-item>
        <el-descriptions-item label="自动建设备档案">{{ detail.createsCustomerAsset ? '是' : '否' }}</el-descriptions-item>
        <el-descriptions-item label="状态">{{
          detail.isActive ? '启用' : '停用'
        }}</el-descriptions-item>
        <el-descriptions-item label="说明">{{
          detail.description || '未填写'
        }}</el-descriptions-item>
      </el-descriptions>
      <ProductMaintenanceConfig v-if="detail" :key="detail.id" :product-id="detail.id" />

      <div v-if="detail && detail.salesMetrics" style="margin-top: 16px">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px">
          <h4 style="margin: 0; font-size: 14px; font-weight: 600">签约表现与价格看板</h4>
          <el-button
            v-if="canViewContractAmount"
            type="primary"
            size="small"
            plain
            @click="goToPricingAnalysis(detail.id)"
          >
            深入定价与采购成本分析 &gt;
          </el-button>
        </div>
        <el-descriptions :column="3" border size="small">
          <el-descriptions-item label="累计签约销量">
            <strong>{{ detail.salesMetrics.totalSoldQuantity }}</strong> {{ detail.unit || '件' }}
            <span style="color: var(--rd-muted); font-size: 12px; margin-left: 4px;">({{ detail.salesMetrics.contractCount }} 份合同)</span>
          </el-descriptions-item>
          <el-descriptions-item label="历史成交均价">
            <span v-if="detail.salesMetrics.avgPriceCents">¥{{ Math.round(detail.salesMetrics.avgPriceCents / 100).toLocaleString() }}</span>
            <span v-else style="color: var(--rd-muted)">-</span>
          </el-descriptions-item>
          <el-descriptions-item label="最近签约日">
            {{ detail.salesMetrics.lastSoldDate || '暂无成交' }}
          </el-descriptions-item>
          <el-descriptions-item label="成交价格区间" :span="2">
            <span v-if="detail.salesMetrics.minPriceCents && detail.salesMetrics.maxPriceCents">
              ¥{{ Math.round(detail.salesMetrics.minPriceCents / 100).toLocaleString() }} ~ ¥{{ Math.round(detail.salesMetrics.maxPriceCents / 100).toLocaleString() }}
            </span>
            <span v-else style="color: var(--rd-muted)">-</span>
          </el-descriptions-item>
          <el-descriptions-item label="累计签约总额">
            <span v-if="detail.salesMetrics.totalSalesCents">
              ¥{{ Math.round(detail.salesMetrics.totalSalesCents / 100).toLocaleString() }}
            </span>
            <span v-else style="color: var(--rd-muted)">-</span>
          </el-descriptions-item>
        </el-descriptions>
      </div>

      <div v-if="detail && detail.suppliers && detail.suppliers.length > 0" style="margin-top: 16px">
        <h4 style="margin: 0 0 8px; font-size: 14px; font-weight: 600">供货渠道与代理名录</h4>
        <el-table :data="detail.suppliers" size="small" border>
          <el-table-column prop="supplierName" label="供应商/厂商名称" min-width="160" />
          <el-table-column label="渠道身份 / 备注" min-width="120">
            <template #default="{ row: sRow }">
              <el-tag :type="sRow.isDefault ? 'success' : 'info'" size="small">
                {{ sRow.remark || (sRow.isDefault ? '直采原厂' : '国内总代') }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="主原厂" width="90" align="center">
            <template #default="{ row: sRow }">
              <el-tag v-if="sRow.isDefault" type="success" size="small">是</el-tag>
              <span v-else style="color: var(--rd-muted)">-</span>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </el-dialog>

    <SupplierQuickCreateDialog
      v-model="quickSupplierOpen"
      context="产品型号"
      :initial-name="quickSupplierFilterQuery"
      @created="onSupplierCreated"
    />
  </div>
</template>

<style scoped>
.products-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  flex-wrap: wrap;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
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

.product-table {
  width: 100%;
}

.supplier-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.supplier-tag-line {
  display: flex;
  align-items: center;
  gap: 6px;
}

.supplier-name-text {
  font-size: 13px;
  color: var(--rd-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 130px;
}

.supplier-role-tag {
  font-size: 11px;
  padding: 0 4px;
  height: 20px;
  line-height: 18px;
}

.popover-supplier-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.popover-supplier-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
}

.supplier-editor-block {
  width: 100%;
}

.empty-supplier-box {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 14px;
  background: var(--rd-surface-subtle);
  border: 1px dashed var(--rd-line);
  border-radius: var(--rd-radius);
}

.supplier-row-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.supplier-channel-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  background: var(--rd-surface-subtle);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
}

.channel-select-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
}

.select-dropdown-footer {
  padding: 6px 12px;
  border-top: 1px solid var(--rd-line);
  text-align: left;
}

.channel-default-radio {
  margin-right: 0;
}

.add-channel-actions {
  display: flex;
  gap: 10px;
  margin-top: 4px;
}
.product-sales-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.product-sales-qty {
  font-size: 13px;
  color: var(--rd-ink);
}

.product-sales-qty strong {
  color: #2563eb;
  font-weight: 600;
}

.product-sales-price {
  font-size: 12px;
  color: var(--rd-muted);
}
@media (max-width: 640px) {
  .empty-supplier-box, .empty-supplier-box > div, .supplier-channel-row, .add-channel-actions {
    flex-wrap: wrap;
    gap: 8px;
  }
  .channel-select-group { flex-basis: 100%; min-width: 0; }
  .channel-select-group .el-select { min-width: 0; }
  .add-channel-actions .el-button + .el-button { margin-left: 0; }
}
</style>
