<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Plus, Search, Refresh, Check, Warning } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import type {
  InventoryBatchPublic,
  InventoryItemPublic,
  ProductPublic,
} from '@ruiding/shared';
import {
  INVENTORY_CUSTODY_STATUS_LABELS,
  INVENTORY_INTENDED_USE_LABELS,
  INVENTORY_OWNERSHIP_LABELS,
  INVENTORY_QUALITY_STATUS_LABELS,
  labelOf,
} from '@ruiding/shared';
import {
  initialStockIn,
  listInventoryBatches,
  listInventoryItems,
  verifyBatchBalance,
} from '../../api/inventory';
import { listProducts } from '../../api/catalog';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const canEdit = computed(() => auth.canEdit('inventory'));
const isAdmin = computed(() => auth.isAdmin);

const activeTab = ref<'serial' | 'batch'>((route.query.tab as 'serial' | 'batch') || 'serial');

const page = computed(() => Number(route.query.page) || 1);
const pageSize = computed(() => Number(route.query.pageSize) || 20);
const q = computed(() => (route.query.q as string) || '');
const qualityStatus = computed(() => (route.query.qualityStatus as string) || '');
const custodyStatus = computed(() => (route.query.custodyStatus as string) || '');
const sellableOnly = computed(() => route.query.sellableOnly === 'true');

const serialItems = ref<InventoryItemPublic[]>([]);
const serialTotal = ref(0);
const batchItems = ref<InventoryBatchPublic[]>([]);
const batchTotal = ref(0);

const loading = ref(false);
const errorMessage = ref('');

function setQuery(params: Record<string, string | number | undefined | boolean>) {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...route.query, ...params })) {
    if (v !== undefined && v !== '' && v !== false) {
      next[k] = String(v);
    }
  }
  void router.push({ query: next });
}

async function loadData() {
  loading.value = true;
  errorMessage.value = '';
  try {
    if (activeTab.value === 'serial') {
      const res = await listInventoryItems({
        page: page.value,
        pageSize: pageSize.value,
        q: q.value || undefined,
        qualityStatus: qualityStatus.value ? (qualityStatus.value as any) : undefined,
        custodyStatus: custodyStatus.value ? (custodyStatus.value as any) : undefined,
        sellableOnly: sellableOnly.value,
      });
      serialItems.value = res.items;
      serialTotal.value = res.total;
    } else {
      const res = await listInventoryBatches({
        page: page.value,
        pageSize: pageSize.value,
        q: q.value || undefined,
        qualityStatus: qualityStatus.value ? (qualityStatus.value as any) : undefined,
        custodyStatus: custodyStatus.value ? (custodyStatus.value as any) : undefined,
        sellableOnly: sellableOnly.value,
      });
      batchItems.value = res.items;
      batchTotal.value = res.total;
    }
  } catch (err: any) {
    errorMessage.value = err.message || '加载库存数据失败';
  } finally {
    loading.value = false;
  }
}

watch(
  () => [route.query, activeTab.value],
  () => {
    void loadData();
  },
  { immediate: true },
);

function switchTab(tab: string | number) {
  activeTab.value = tab as 'serial' | 'batch';
  setQuery({ tab: activeTab.value, page: 1 });
}

// Initial Stock In Dialog
const stockInVisible = ref(false);
const stockInSubmitting = ref(false);
const stockInForm = ref({
  productId: undefined as number | undefined,
  mode: 'serial' as 'serial' | 'batch',
  intendedUse: 'sale' as 'sale' | 'demo' | 'internal',
  serialsText: '',
  batchNo: '',
  quantity: 1,
  notes: '',
});
const productsList = ref<ProductPublic[]>([]);

async function openStockInDialog() {
  stockInForm.value = {
    productId: undefined,
    mode: 'serial',
    intendedUse: 'sale',
    serialsText: '',
    batchNo: '',
    quantity: 1,
    notes: '',
  };
  stockInVisible.value = true;
  try {
    const res = await listProducts({ pageSize: 100 });
    productsList.value = res.items.filter((p: ProductPublic) => p.inventoryMode && p.inventoryMode !== 'none');
  } catch {
    // ignore
  }
}

function onProductChange(prodId: number) {
  const p = productsList.value.find((x: ProductPublic) => x.id === prodId);
  if (p && p.inventoryMode === 'batch') {
    stockInForm.value.mode = 'batch';
  } else {
    stockInForm.value.mode = 'serial';
  }
}

async function submitStockIn() {
  if (!stockInForm.value.productId) {
    ElMessage.warning('请选择产品');
    return;
  }
  stockInSubmitting.value = true;
  try {
    if (stockInForm.value.mode === 'serial') {
      const lines = stockInForm.value.serialsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      if (lines.length === 0) {
        ElMessage.warning('请至少输入一个设备序列号');
        stockInSubmitting.value = false;
        return;
      }
      await initialStockIn({
        productId: stockInForm.value.productId,
        intendedUse: stockInForm.value.intendedUse,
        serialItems: lines.map((s) => ({ serialNo: s })),
        notes: stockInForm.value.notes,
        idempotencyKey: `init-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
    } else {
      if (stockInForm.value.quantity <= 0) {
        ElMessage.warning('批次入库数量必须大于0');
        stockInSubmitting.value = false;
        return;
      }
      await initialStockIn({
        productId: stockInForm.value.productId,
        intendedUse: stockInForm.value.intendedUse,
        batches: [
          {
            batchNo: stockInForm.value.batchNo.trim() || undefined,
            quantity: stockInForm.value.quantity,
          },
        ],
        notes: stockInForm.value.notes,
        idempotencyKey: `init-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
    }

    ElMessage.success('期初库存登记入库成功');
    stockInVisible.value = false;
    void loadData();
  } catch (err: any) {
    ElMessage.error(err.message || '登记期初库存失败');
  } finally {
    stockInSubmitting.value = false;
  }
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
</script>

<template>
  <div class="inventory-list-page">
    <MotionReveal content-key="inventory-head">
      <div class="page-head">
        <div>
          <h1>库存台账与批次管理</h1>
          <p class="hint">按稳定实物（序列号一台一档）与数量批次双轨管理仪器库存，全生命周期不可变流水追溯。</p>
        </div>
        <div class="head-actions">
          <el-button v-if="canEdit" type="primary" :icon="Plus" @click="openStockInDialog">
            期初库存登记
          </el-button>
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
              style="width: 130px"
              @update:model-value="setQuery({ custodyStatus: $event ? String($event) : undefined, page: 1 })"
            >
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

        <!-- Serial Items Table -->
        <el-table
          v-if="activeTab === 'serial'"
          v-loading="loading"
          :data="serialItems"
          style="width: 100%"
          empty-text="暂无实物库存设备"
        >
          <el-table-column label="序列号 / 实物标识" min-width="160">
            <template #default="{ row }">
              <el-link type="primary" @click="router.push(`/inventory/items/${row.id}`)">
                <strong>{{ row.serialNo }}</strong>
              </el-link>
            </template>
          </el-table-column>
          <el-table-column label="品牌 / 型号" min-width="160">
            <template #default="{ row }">
              <div>{{ row.brand }}</div>
              <small style="color: #909399">{{ row.model }}</small>
            </template>
          </el-table-column>
          <el-table-column prop="productName" label="产品名称" min-width="160" />
          <el-table-column label="归属与保管" min-width="150">
            <template #default="{ row }">
              <div>{{ labelOf(INVENTORY_OWNERSHIP_LABELS, row.ownership) }}</div>
              <small style="color: #606266">{{ labelOf(INVENTORY_CUSTODY_STATUS_LABELS, row.custodyStatus) }}</small>
            </template>
          </el-table-column>
          <el-table-column label="用途" width="100">
            <template #default="{ row }">
              {{ labelOf(INVENTORY_INTENDED_USE_LABELS, row.intendedUse) }}
            </template>
          </el-table-column>
          <el-table-column label="品质" width="100">
            <template #default="{ row }">
              <el-tag
                :type="
                  row.qualityStatus === 'qualified'
                    ? 'success'
                    : row.qualityStatus === 'repair'
                      ? 'warning'
                      : row.qualityStatus === 'scrapped' || row.qualityStatus === 'unqualified'
                        ? 'danger'
                        : 'info'
                "
                size="small"
              >
                {{ labelOf(INVENTORY_QUALITY_STATUS_LABELS, row.qualityStatus) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="现货可售" width="100">
            <template #default="{ row }">
              <el-tag :type="row.isSellable ? 'success' : 'info'" size="small">
                {{ row.isSellable ? '可售现货' : '不可售' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="客户设备占位" min-width="140">
            <template #default="{ row }">
              <el-link
                v-if="row.activeAssetId"
                type="primary"
                @click="router.push(`/assets/${row.activeAssetId}`)"
              >
                已绑定设备 #{{ row.activeAssetId }}
                <span v-if="row.activeAssetCustomerName">({{ row.activeAssetCustomerName }})</span>
              </el-link>
              <span v-else style="color: #909399">在库未绑定</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="90" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="router.push(`/inventory/items/${row.id}`)">
                详情
              </el-button>
            </template>
          </el-table-column>
        </el-table>

        <!-- Batch Items Table -->
        <el-table
          v-else
          v-loading="loading"
          :data="batchItems"
          style="width: 100%"
          empty-text="暂无数量批次库存"
        >
          <el-table-column prop="batchNo" label="批次编号" min-width="160">
            <template #default="{ row }">
              <strong>{{ row.batchNo }}</strong>
            </template>
          </el-table-column>
          <el-table-column prop="productName" label="产品名称" min-width="160" />
          <el-table-column label="在库数量" width="120" align="right">
            <template #default="{ row }">
              {{ row.onHandQuantity }} {{ row.productUnit || '件' }}
            </template>
          </el-table-column>
          <el-table-column label="占用数量" width="120" align="right">
            <template #default="{ row }">
              {{ row.allocatedQuantity }} {{ row.productUnit || '件' }}
            </template>
          </el-table-column>
          <el-table-column label="可用数量" width="120" align="right">
            <template #default="{ row }">
              <strong :style="{ color: row.availableQuantity > 0 ? '#67C23A' : '#909399' }">
                {{ row.availableQuantity }} {{ row.productUnit || '件' }}
              </strong>
            </template>
          </el-table-column>
          <el-table-column label="保管位置" min-width="120">
            <template #default="{ row }">
              {{ labelOf(INVENTORY_CUSTODY_STATUS_LABELS, row.custodyStatus) }}
            </template>
          </el-table-column>
          <el-table-column label="品质" width="100">
            <template #default="{ row }">
              <el-tag :type="row.qualityStatus === 'qualified' ? 'success' : 'info'" size="small">
                {{ labelOf(INVENTORY_QUALITY_STATUS_LABELS, row.qualityStatus) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="120" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="onVerifyBatch(row.id)">
                核对流水
              </el-button>
            </template>
          </el-table-column>
        </el-table>

        <div class="pagination-row">
          <el-pagination
            :current-page="page"
            :page-size="pageSize"
            :total="activeTab === 'serial' ? serialTotal : batchTotal"
            :page-sizes="[10, 20, 50, 100]"
            layout="total, sizes, prev, pager, next"
            @current-change="setQuery({ page: $event })"
            @size-change="setQuery({ pageSize: $event, page: 1 })"
          />
        </div>
      </el-card>
    </MotionReveal>

    <!-- Initial Stock In Dialog -->
    <el-dialog
      v-model="stockInVisible"
      title="登记期初库存（受控登记）"
      width="560px"
      :close-on-click-modal="false"
    >
      <el-form :model="stockInForm" label-width="100px">
        <el-form-item label="入库产品" required>
          <el-select
            v-model="stockInForm.productId"
            placeholder="请选择需要录入库存的产品"
            filterable
            style="width: 100%"
            @change="onProductChange"
          >
            <el-option
              v-for="p in productsList"
              :key="p.id"
              :label="`[${p.brand}] ${p.model} - ${p.name} (${p.inventoryMode === 'serial' ? '序列号商品' : '数量批次'})`"
              :value="p.id"
            />
          </el-select>
        </el-form-item>

        <el-form-item label="库存用途">
          <el-radio-group v-model="stockInForm.intendedUse">
            <el-radio label="sale">待售商品</el-radio>
            <el-radio label="demo">展示样机</el-radio>
            <el-radio label="internal">内部自用</el-radio>
          </el-radio-group>
        </el-form-item>

        <template v-if="stockInForm.mode === 'serial'">
          <el-form-item label="设备序列号" required>
            <el-input
              v-model="stockInForm.serialsText"
              type="textarea"
              :rows="5"
              placeholder="每行输入一个实物设备序列号，支持批量录入"
            />
          </el-form-item>
        </template>

        <template v-else>
          <el-form-item label="批次编号">
            <el-input v-model="stockInForm.batchNo" placeholder="选填，留空将由系统自动分配批次号" />
          </el-form-item>
          <el-form-item label="期初入库数量" required>
            <el-input-number v-model="stockInForm.quantity" :min="1" :max="99999" style="width: 160px" />
          </el-form-item>
        </template>

        <el-form-item label="备注说明">
          <el-input v-model="stockInForm.notes" placeholder="选填，例如：上线前盘点实物录入" />
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="stockInVisible = false">取消</el-button>
        <el-button type="primary" :loading="stockInSubmitting" @click="submitStockIn">
          确认入库
        </el-button>
      </template>
    </el-dialog>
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
}

.page-head h1 {
  margin: 0 0 4px 0;
  font-size: 20px;
  font-weight: 600;
  color: #1d2129;
}

.hint {
  margin: 0;
  font-size: 13px;
  color: #86909c;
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

.pagination-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}
</style>

