<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  listPurchaseOrders,
  createPurchaseOrder,
  type PurchaseOrderListItem,
} from '../../api/procurement';
import { listSuppliers } from '../../api/supplier';
import { listProducts } from '../../api/catalog';
import {
  PURCHASE_ORDER_STATUS_LABELS,
} from '@ruiding/shared';
import { yuan } from '../../utils/format';
import { useAuthStore } from '../../stores/auth';

const router = useRouter();
const authStore = useAuthStore();

const loading = ref(false);
const items = ref<PurchaseOrderListItem[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const searchQuery = ref('');
const statusFilter = ref('');

const showCreateDialog = ref(false);
const submitting = ref(false);
const suppliersList = ref<Array<{ id: number; name: string }>>([]);
const productsList = ref<Array<{ id: number; brand: string; model: string; name: string }>>([]);

const createForm = ref({
  supplierId: undefined as number | undefined,
  currency: 'CNY' as const,
  expectedDeliveryDate: '',
  remark: '',
  items: [
    {
      productId: undefined as number | undefined,
      orderedQuantity: 1,
      unitPriceYuan: 0,
      remark: '',
    },
  ],
});

async function loadData() {
  loading.value = true;
  try {
    const res = await listPurchaseOrders({
      page: page.value,
      pageSize: pageSize.value,
      q: searchQuery.value || undefined,
      status: (statusFilter.value as any) || undefined,
    });
    items.value = res.items;
    total.value = res.total;
  } catch (err: any) {
    ElMessage.error(err.message || '加载采购单失败');
  } finally {
    loading.value = false;
  }
}

async function openCreate() {
  showCreateDialog.value = true;
  if (suppliersList.value.length === 0) {
    const sRes = await listSuppliers({ page: 1, pageSize: 100 });
    suppliersList.value = sRes.items;
  }
  if (productsList.value.length === 0) {
    const pRes = await listProducts({ page: 1, pageSize: 100 });
    productsList.value = pRes.items;
  }
}

function addItemRow() {
  createForm.value.items.push({
    productId: undefined,
    orderedQuantity: 1,
    unitPriceYuan: 0,
    remark: '',
  });
}

function removeItemRow(index: number) {
  if (createForm.value.items.length > 1) {
    createForm.value.items.splice(index, 1);
  }
}

async function submitCreate() {
  if (!createForm.value.supplierId) {
    ElMessage.warning('请选择供应商');
    return;
  }
  for (const it of createForm.value.items) {
    if (!it.productId || !it.orderedQuantity) {
      ElMessage.warning('请完整填写明细产品和数量');
      return;
    }
  }

  submitting.value = true;
  try {
    const res = await createPurchaseOrder({
      supplierId: createForm.value.supplierId,
      currency: createForm.value.currency,
      fxRate: 100_000_000,
      isDirectShip: false,
      expectedDeliveryDate: createForm.value.expectedDeliveryDate || undefined,
      remark: createForm.value.remark || undefined,
      items: createForm.value.items.map((it) => ({
        productId: it.productId!,
        orderedQuantity: it.orderedQuantity,
        unitPriceCents: Math.round((it.unitPriceYuan || 0) * 100),
        currency: createForm.value.currency,
        fxRate: 100_000_000,
        remark: it.remark || undefined,
      })),
    });
    ElMessage.success('采购单创建成功');
    showCreateDialog.value = false;
    router.push(`/purchase-orders/${res.id}`);
  } catch (err: any) {
    ElMessage.error(err.message || '创建采购单失败');
  } finally {
    submitting.value = false;
  }
}

onMounted(() => {
  loadData();
});
</script>

<template>
  <div class="purchase-page">
    <div class="header-section">
      <div>
        <h2 class="title">采购管理</h2>
        <p class="subtitle">管理设备与物料采购订单、分批收货与物流在途追踪</p>
      </div>
      <div v-if="authStore.canEdit('procurement')">
        <el-button type="primary" @click="openCreate">新建采购单</el-button>
      </div>
    </div>

    <!-- 筛选 -->
    <div class="filter-bar">
      <el-input
        v-model="searchQuery"
        placeholder="搜索采购单号/供应商"
        clearable
        style="width: 260px"
        @keyup.enter="loadData"
        @clear="loadData"
      />
      <el-select
        v-model="statusFilter"
        placeholder="状态筛选"
        clearable
        style="width: 140px"
        @change="loadData"
      >
        <el-option
          v-for="(label, val) in PURCHASE_ORDER_STATUS_LABELS"
          :key="val"
          :label="label"
          :value="val"
        />
      </el-select>
      <el-button @click="loadData">查询</el-button>
    </div>

    <!-- 表格 -->
    <el-table v-loading="loading" :data="items" border stripe style="width: 100%">
      <el-table-column prop="order_no" label="采购单号" min-width="140">
        <template #default="{ row }">
          <router-link :to="`/purchase-orders/${row.id}`" class="link">
            {{ row.order_no }}
          </router-link>
        </template>
      </el-table-column>
      <el-table-column prop="supplier_name" label="供应商" min-width="160" show-overflow-tooltip />
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag
            :type="
              row.status === 'closed'
                ? 'success'
                : row.status === 'ordered'
                  ? 'primary'
                  : row.status === 'cancelled'
                    ? 'info'
                    : 'warning'
            "
            size="small"
          >
            {{ PURCHASE_ORDER_STATUS_LABELS[row.status] || row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="采购金额" width="130" align="right">
        <template #default="{ row }">
          <span class="mono">
            {{ row.currency }} {{ yuan(row.total_amount_cents) }}
          </span>
        </template>
      </el-table-column>
      <el-table-column prop="owner_name" label="负责人" width="110" />
      <el-table-column prop="order_date" label="下单日期" width="110">
        <template #default="{ row }">{{ row.order_date || '-' }}</template>
      </el-table-column>
      <el-table-column prop="expected_delivery_date" label="预计交期" width="110">
        <template #default="{ row }">{{ row.expected_delivery_date || '-' }}</template>
      </el-table-column>
      <el-table-column prop="created_at" label="创建时间" width="160">
        <template #default="{ row }">{{ row.created_at.slice(0, 16) }}</template>
      </el-table-column>
    </el-table>

    <!-- 分页 -->
    <div class="pagination">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        layout="total, prev, pager, next"
        @current-change="loadData"
      />
    </div>

    <!-- 新建采购单弹窗 -->
    <el-dialog v-model="showCreateDialog" title="新建采购单" width="720px">
      <el-form label-width="100px">
        <el-form-item label="供应商" required>
          <el-select
            v-model="createForm.supplierId"
            placeholder="请选择供应商"
            filterable
            style="width: 100%"
          >
            <el-option
              v-for="s in suppliersList"
              :key="s.id"
              :label="s.name"
              :value="s.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="采购币种">
          <el-select v-model="createForm.currency" style="width: 140px">
            <el-option label="CNY 人民币" value="CNY" />
            <el-option label="USD 美元" value="USD" />
            <el-option label="EUR 欧元" value="EUR" />
            <el-option label="JPY 日元" value="JPY" />
            <el-option label="GBP 英镑" value="GBP" />
            <el-option label="CHF 瑞士法郎" value="CHF" />
            <el-option label="HKD 港币" value="HKD" />
          </el-select>
        </el-form-item>
        <el-form-item label="预计交期">
          <el-date-picker
            v-model="createForm.expectedDeliveryDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择预计到货日期"
          />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="createForm.remark" type="textarea" :rows="2" placeholder="选填" />
        </el-form-item>

        <div class="items-header">
          <span style="font-weight: 600">采购明细</span>
          <el-button type="primary" link size="small" @click="addItemRow">+ 添加产品</el-button>
        </div>

        <div v-for="(it, idx) in createForm.items" :key="idx" class="item-row">
          <el-select
            v-model="it.productId"
            placeholder="选择产品型号"
            filterable
            style="flex: 2"
          >
            <el-option
              v-for="p in productsList"
              :key="p.id"
              :label="`${p.brand} ${p.model} - ${p.name}`"
              :value="p.id"
            />
          </el-select>
          <el-input-number
            v-model="it.orderedQuantity"
            :min="1"
            placeholder="数量"
            style="width: 100px"
          />
          <el-input-number
            v-model="it.unitPriceYuan"
            :min="0"
            :precision="2"
            placeholder="单价"
            style="width: 130px"
          />
          <el-button
            type="danger"
            link
            :disabled="createForm.items.length === 1"
            @click="removeItemRow(idx)"
          >
            删除
          </el-button>
        </div>
      </el-form>

      <template #footer>
        <el-button @click="showCreateDialog = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitCreate">保存草稿</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.purchase-page {
  padding: 24px;
}
.header-section {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}
.title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  color: #1f2937;
}
.subtitle {
  margin: 4px 0 0;
  font-size: 13px;
  color: #6b7280;
}
.filter-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
}
.pagination {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
}
.link {
  color: #2563eb;
  text-decoration: none;
  font-weight: 500;
}
.link:hover {
  text-decoration: underline;
}
.mono {
  font-family: monospace;
}
.items-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 16px 0 8px;
  padding-bottom: 4px;
  border-bottom: 1px solid #e5e7eb;
}
.item-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}
</style>
