<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  INVENTORY_MODE_LABELS,
  OPENING_BALANCE_STATUS_LABELS,
  beijingToday,
  labelOf,
  parseCurrencyAmount,
  type OpeningBalancePublic,
  type ProductPublic,
} from '@ruiding/shared';
import {
  confirmOpeningBalance,
  createOpeningBalance,
  listOpeningBalances,
} from '../../api/inventory';
import { listProducts } from '../../api/catalog';
import { formatApiError } from '../../lib/api-error';
import { yuan } from '../../utils/format';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';
import ProductQuickCreateDialog from '../../components/ProductQuickCreateDialog.vue';

const router = useRouter();
const authStore = useAuthStore();

const loading = ref(false);
const errorMessage = ref('');
const items = ref<OpeningBalancePublic[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);

const canEdit = computed(() => authStore.canEdit('inventory'));

async function loadData() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await listOpeningBalances({
      page: page.value,
      pageSize: pageSize.value,
    });
    items.value = res.items;
    total.value = res.total;
  } catch (error) {
    errorMessage.value = formatApiError(error, '加载期初库存失败');
  } finally {
    loading.value = false;
  }
}

type StockableProduct = ProductPublic & { inventoryMode: 'serial' | 'batch' };

// ---- 新建期初 ----
const createOpen = ref(false);
const creating = ref(false);
const createError = ref('');
const productOptions = ref<StockableProduct[]>([]);
const quickCreateOpen = ref(false);
const createForm = ref({
  productId: undefined as number | undefined,
  quantity: 1,
  purchaseCostText: '',
  otherCostText: '0',
  inboundDate: beijingToday(),
  notes: '',
});

const calculatedUnitCost = computed(() => {
  const p = parseFloat(createForm.value.purchaseCostText) || 0;
  const o = parseFloat(createForm.value.otherCostText) || 0;
  return Math.max(0, p + o);
});

const selectedProduct = computed(() =>
  productOptions.value.find((product) => product.id === createForm.value.productId),
);

async function openCreate() {
  createOpen.value = true;
  createError.value = '';
  createForm.value = {
    productId: undefined,
    quantity: 1,
    purchaseCostText: '',
    otherCostText: '0',
    inboundDate: beijingToday(),
    notes: '',
  };
  if (productOptions.value.length === 0) {
    const res = await listProducts({ page: 1, pageSize: 200 });
    productOptions.value = res.items.filter(
      (product): product is StockableProduct =>
        product.inventoryMode === 'serial' || product.inventoryMode === 'batch',
    );
  }
}

function onProductCreated(product: ProductPublic) {
  if (product.inventoryMode === 'serial' || product.inventoryMode === 'batch') {
    productOptions.value.push(product as StockableProduct);
  }
  createForm.value.productId = product.id;
}

async function submitCreate() {
  const product = selectedProduct.value;
  if (!product || !product.inventoryMode) {
    createError.value = '请选择已配置库存模式的产品';
    return;
  }
  if (!createForm.value.inboundDate) {
    createError.value = '请选择入库时间';
    return;
  }
  if (!createForm.value.purchaseCostText.trim()) {
    createError.value = '采购单价必填';
    return;
  }
  creating.value = true;
  createError.value = '';
  try {
    const purchaseCostCents = parseCurrencyAmount(createForm.value.purchaseCostText, 'CNY');
    if (purchaseCostCents === 0) {
      createError.value = '采购单价必须大于 0';
      return;
    }
    const otherCostCents = createForm.value.otherCostText.trim()
      ? parseCurrencyAmount(createForm.value.otherCostText, 'CNY')
      : 0;
    const unitCostCents = purchaseCostCents + otherCostCents;
    if (!Number.isSafeInteger(unitCostCents)) {
      throw new Error('进货成本超出系统可安全处理范围');
    }
    await createOpeningBalance({
      productId: product.id,
      inventoryMode: product.inventoryMode,
      quantity: createForm.value.quantity,
      unitCostCents,
      currency: 'CNY',
      inboundDate: beijingToday(),
      notes: createForm.value.notes.trim() || undefined,
    });
    ElMessage.success('期初记录已保存为草稿，请在列表中确认建账');
    createOpen.value = false;
    page.value = 1;
    await loadData();
  } catch (error) {
    createError.value = formatApiError(error, '保存期初记录失败');
  } finally {
    creating.value = false;
  }
}

// ---- 确认建账 ----
const serialDialogOpen = ref(false);
const serialSubmitting = ref(false);
const serialError = ref('');
const serialTarget = ref<OpeningBalancePublic | null>(null);
const serialNos = ref<string[]>([]);

async function onConfirm(row: OpeningBalancePublic) {
  if (row.inventoryMode === 'serial') {
    serialTarget.value = row;
    serialNos.value = Array.from({ length: row.quantity }, () => '');
    serialError.value = '';
    serialDialogOpen.value = true;
    return;
  }
  try {
    await ElMessageBox.confirm(
      `确认后将为「${row.productBrand} ${row.productModel}」建 ${row.quantity} 件期初数量批次，且不可撤销。`,
      '确认期初建账',
      { type: 'warning', confirmButtonText: '确认建账', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  await submitConfirm(row.id, {});
}

async function submitConfirm(id: number, payload: { serialNos?: string[] }) {
  serialSubmitting.value = true;
  try {
    await confirmOpeningBalance(id, payload);
    ElMessage.success('期初建账完成');
    serialDialogOpen.value = false;
    serialTarget.value = null;
    await loadData();
  } catch (error) {
    const message = formatApiError(error, '期初建账失败');
    if (serialDialogOpen.value) {
      serialError.value = message;
    } else {
      ElMessage.error(message);
    }
  } finally {
    serialSubmitting.value = false;
  }
}

function submitSerialConfirm() {
  const target = serialTarget.value;
  if (!target) return;
  if (serialNos.value.some((serialNo) => !serialNo.trim())) {
    serialError.value = '请逐台填写序列号';
    return;
  }
  serialError.value = '';
  void submitConfirm(target.id, { serialNos: serialNos.value.map((serialNo) => serialNo.trim()) });
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="opening-balance-page">
    <MotionReveal content-key="opening-head">
      <div class="page-head">
        <div>
          <h1>期初建账</h1>
          <p class="hint">
            登记系统上线前已有的存量。先保存为草稿，确认时序列号型产品需逐台登记真实序列号。
          </p>
        </div>
        <el-button v-if="canEdit" type="primary" @click="openCreate">新建期初</el-button>
      </div>
    </MotionReveal>

    <el-card shadow="never" class="table-card">
      <el-alert
        v-if="errorMessage"
        type="error"
        :title="errorMessage"
        show-icon
        style="margin-bottom: 12px"
      />

      <el-table v-loading="loading" :data="items" style="width: 100%" empty-text="暂无期初库存记录">
        <el-table-column label="产品" min-width="200">
          <template #default="{ row }">
            <div>{{ row.productBrand }} {{ row.productModel }}</div>
            <small style="color: #909399">{{ row.productName }}</small>
          </template>
        </el-table-column>
        <el-table-column label="模式" width="120">
          <template #default="{ row }">
            {{ labelOf(INVENTORY_MODE_LABELS, row.inventoryMode) }}
          </template>
        </el-table-column>
        <el-table-column label="数量" width="90" align="right">
          <template #default="{ row }">{{ row.quantity }}</template>
        </el-table-column>
        <el-table-column label="单位成本" width="120" align="right">
          <template #default="{ row }">{{ yuan(row.unitCostCents) }}</template>
        </el-table-column>
        <el-table-column label="入库时间" width="120">
          <template #default="{ row }">{{ row.inboundDate }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="row.status === 'confirmed' ? 'success' : 'info'" size="small">
              {{ labelOf(OPENING_BALANCE_STATUS_LABELS, row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="确认人" width="120">
          <template #default="{ row }">{{ row.confirmedByAccountName || '-' }}</template>
        </el-table-column>
        <el-table-column label="备注" min-width="140" show-overflow-tooltip>
          <template #default="{ row }">{{ row.notes || '-' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="100" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="canEdit && row.status === 'draft'"
              link
              type="primary"
              @click="onConfirm(row)"
            >
              确认建账
            </el-button>
            <el-link
              v-else-if="row.status === 'confirmed'"
              type="primary"
              @click="router.push('/inventory/movements')"
            >
              查看流水
            </el-link>
          </template>
        </el-table-column>
      </el-table>

      <div class="pagination-row">
        <el-pagination
          :current-page="page"
          :page-size="pageSize"
          :total="total"
          :page-sizes="[10, 20, 50, 100]"
          layout="total, sizes, prev, pager, next"
          @current-change="(value: number) => { page = value; loadData(); }"
          @size-change="(value: number) => { pageSize = value; page = 1; loadData(); }"
        />
      </div>
    </el-card>

    <!-- 新建期初 -->
    <el-dialog v-model="createOpen" title="新建期初库存" width="520px" append-to-body>
      <el-alert
        v-if="createError"
        type="error"
        :title="createError"
        show-icon
        :closable="false"
        style="margin-bottom: 12px"
      />
      <el-form label-position="top">
        <el-form-item label="产品" required>
          <div style="display: flex; gap: 8px; width: 100%">
            <el-select
              v-model="createForm.productId"
              placeholder="选择已配置库存模式的产品"
              no-data-text="暂无可建期初的产品，请先在产品型号中配置库存模式"
              filterable
              style="flex: 1"
            >
              <el-option
                v-for="product in productOptions"
                :key="product.id"
                :label="`${product.brand} ${product.model} - ${product.name}`"
                :value="product.id"
              />
            </el-select>
            <el-button link type="primary" @click="quickCreateOpen = true">新建</el-button>
          </div>
        </el-form-item>
        <el-form-item label="库存模式">
          <el-tag v-if="selectedProduct?.inventoryMode" size="small">
            {{ labelOf(INVENTORY_MODE_LABELS, selectedProduct.inventoryMode) }}
          </el-tag>
          <span v-else style="color: #909399">选择产品后自动带出</span>
        </el-form-item>
        <el-form-item label="入库时间" required>
          <el-date-picker
            v-model="createForm.inboundDate"
            type="date"
            placeholder="选择入库日期"
            value-format="YYYY-MM-DD"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="数量" required>
          <el-input-number v-model="createForm.quantity" :min="1" />
          <span v-if="selectedProduct?.inventoryMode === 'serial'" class="field-note">
            序列号型产品需在确认时逐台登记对应数量的真实序列号
          </span>
        </el-form-item>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px">
          <el-form-item label="采购单价（元）" required>
            <el-input v-model="createForm.purchaseCostText" placeholder="例如 12000" />
          </el-form-item>
          <el-form-item label="单件分摊杂费（元）">
            <el-input v-model="createForm.otherCostText" placeholder="如运费关税，例如 500" />
          </el-form-item>
        </div>
        <div style="margin: -6px 0 14px; padding: 8px 12px; background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; font-size: 13px; color: #166534">
          入库到岸单位成本：<strong style="font-family: monospace">¥{{ calculatedUnitCost.toFixed(2) }}</strong>
          <span style="font-size: 12px; color: #4b5563; margin-left: 8px">（采购单价 + 分摊杂费，确认建账时自动沉淀为台账成本）</span>
        </div>
        <el-form-item label="备注">
          <el-input v-model="createForm.notes" type="textarea" :rows="2" placeholder="选填" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="submitCreate">保存草稿</el-button>
      </template>
    </el-dialog>

    <!-- 序列号逐台登记 -->
    <el-dialog v-model="serialDialogOpen" title="逐台登记序列号" width="520px" append-to-body>
      <p class="dialog-hint" v-if="serialTarget">
        「{{ serialTarget.productBrand }} {{ serialTarget.productModel }}」共
        {{ serialTarget.quantity }} 台，请逐台填写真实序列号。
      </p>
      <el-alert
        v-if="serialError"
        type="error"
        :title="serialError"
        show-icon
        :closable="false"
        style="margin-bottom: 12px"
      />
      <div v-for="(_, index) in serialNos" :key="index" class="serial-row">
        <span class="serial-index">第 {{ index + 1 }} 台</span>
        <el-input v-model="serialNos[index]" placeholder="输入序列号" />
      </div>
      <template #footer>
        <el-button @click="serialDialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="serialSubmitting" @click="submitSerialConfirm">
          确认建账
        </el-button>
      </template>
    </el-dialog>

    <ProductQuickCreateDialog
      v-model="quickCreateOpen"
      context="期初建账"
      @created="onProductCreated"
    />
  </div>
</template>

<style scoped>
.opening-balance-page {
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

.table-card :deep(.el-card__body) {
  padding: 16px;
}

.pagination-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

.field-note {
  margin-left: 12px;
  color: #909399;
  font-size: 12px;
}

.dialog-hint {
  margin: 0 0 12px;
  font-size: 13px;
  color: #606266;
}

.serial-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.serial-index {
  width: 64px;
  flex: none;
  color: #606266;
  font-size: 13px;
}
</style>
