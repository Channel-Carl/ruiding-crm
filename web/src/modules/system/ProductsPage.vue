<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import { ElMessage } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import type { ProductPublic } from '@ruiding/shared';
import {
  activateProduct,
  createProduct,
  deactivateProduct,
  getProduct,
  listProducts,
  patchProduct,
} from '../../api/catalog';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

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
const editorOpen = ref(false);
const editing = ref<ProductPublic | null>(null);
const form = ref({
  brand: '',
  model: '',
  name: '',
  category: '',
  description: '',
  inventoryMode: null as string | null,
  unit: '',
  createsCustomerAsset: true,
});
const detail = ref<ProductPublic | null>(null);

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
    const data = await listProducts({
      q: q.value || undefined,
      brand: brand.value || undefined,
      category: category.value || undefined,
      inventoryMode: inventoryMode.value || undefined,
      includeInactive: includeInactive.value,
      page: page.value,
      pageSize: 20,
    });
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
});
watch(
  () => [q.value, brand.value, category.value, inventoryMode.value, includeInactive.value, page.value],
  () => {
    void load();
  },
);

function openCreate() {
  editing.value = null;
  form.value = {
    brand: '',
    model: '',
    name: '',
    category: '',
    description: '',
    inventoryMode: null,
    unit: '',
    createsCustomerAsset: true,
  };
  editorOpen.value = true;
}

function openEdit(row: ProductPublic) {
  editing.value = row;
  form.value = {
    brand: row.brand,
    model: row.model,
    name: row.name,
    category: row.category,
    description: row.description ?? '',
    inventoryMode: row.inventoryMode ?? null,
    unit: row.unit ?? '',
    createsCustomerAsset: row.createsCustomerAsset,
  };
  editorOpen.value = true;
}

function conflictText(error: unknown): string {
  return formatApiError(error, '保存失败');
}

async function onSave() {
  try {
    if (editing.value) {
      await patchProduct(editing.value.id, {
        ...form.value,
        unit: form.value.unit || null,
        inventoryMode: form.value.inventoryMode || null,
        rowVersion: editing.value.rowVersion,
      });
    } else {
      await createProduct({
        ...form.value,
        unit: form.value.unit || null,
        inventoryMode: form.value.inventoryMode || null,
      });
    }
    editorOpen.value = false;
    await load();
  } catch (error) {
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
        <el-input
          :model-value="brand"
          placeholder="品牌"
          clearable
          @update:model-value="setQuery({ brand: $event, page: 1 })"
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
      </div>

      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />

      <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}`">
        <el-skeleton v-if="loading" :rows="5" animated />
        <el-empty
          v-else-if="items.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的产品')"
        />
        <el-table v-else :data="items" class="product-table">
          <el-table-column prop="brand" label="品牌" min-width="120" />
          <el-table-column prop="model" label="型号" min-width="140" />
          <el-table-column prop="name" label="名称" min-width="200" />
          <el-table-column prop="category" label="类别" min-width="110" />
          <el-table-column label="库存模式" width="110">
            <template #default="{ row }">
              <el-tag v-if="row.inventoryMode === 'serial'" type="success" size="small">序列号实物</el-tag>
              <el-tag v-else-if="row.inventoryMode === 'batch'" type="primary" size="small">数量批次</el-tag>
              <el-tag v-else-if="row.inventoryMode === 'none'" type="info" size="small">非库存品</el-tag>
              <el-tag v-else type="warning" size="small">待配置</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="unit" label="单位" width="70">
            <template #default="{ row }">{{ row.unit || '-' }}</template>
          </el-table-column>
          <el-table-column label="状态" width="80">
            <template #default="{ row }">
              <el-tag :type="row.isActive ? 'success' : 'info'" size="small" effect="light">
                {{ row.isActive ? '启用' : '停用' }}
              </el-tag>
            </template>
          </el-table-column>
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
        </el-table>
        <el-pagination
          v-if="total > 20"
          layout="prev, pager, next"
          :total="total"
          :page-size="20"
          :current-page="page"
          @current-change="setQuery({ page: $event })"
        />
      </MotionReveal>
    </el-card>

    <el-dialog v-model="editorOpen" :title="editing ? '编辑产品' : '新建产品'" append-to-body width="560px">
      <el-form label-position="top">
        <el-form-item label="品牌" required><el-input v-model="form.brand" /></el-form-item>
        <el-form-item label="型号" required><el-input v-model="form.model" /></el-form-item>
        <el-form-item label="名称" required><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="类别" required><el-input v-model="form.category" /></el-form-item>
        <el-form-item label="库存管理方式">
          <el-select v-model="form.inventoryMode" placeholder="请选择模式（不选为待配置）" clearable style="width: 100%">
            <el-option label="序列号实物 (一台一档、跟踪SN)" value="serial" />
            <el-option label="数量批次 (按数量收发，无SN)" value="batch" />
            <el-option label="非库存品 (服务/耗材/虚拟项)" value="none" />
          </el-select>
        </el-form-item>
        <el-form-item label="计量单位">
          <el-input v-model="form.unit" placeholder="例如：台、套、件、包、支" maxlength="20" />
        </el-form-item>
        <el-form-item label="合同设备台账">
          <div style="display: flex; align-items: center; gap: 10px;">
            <el-switch v-model="form.createsCustomerAsset" />
            <span style="color: var(--rd-muted); font-size: 13px;">合同签署后是否在设备台账中自动生成客户设备占位</span>
          </div>
        </el-form-item>
        <el-form-item label="说明">
          <el-input v-model="form.description" type="textarea" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onSave">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog
      :model-value="detail !== null"
      title="产品详情"
      append-to-body
      @close="detail = null"
    >
      <el-descriptions v-if="detail" :column="1" border>
        <el-descriptions-item label="品牌">{{ detail.brand }}</el-descriptions-item>
        <el-descriptions-item label="型号">{{ detail.model }}</el-descriptions-item>
        <el-descriptions-item label="名称">{{ detail.name }}</el-descriptions-item>
        <el-descriptions-item label="类别">{{ detail.category }}</el-descriptions-item>
        <el-descriptions-item label="库存模式">
          <el-tag v-if="detail.inventoryMode === 'serial'" type="success" size="small">序列号实物</el-tag>
          <el-tag v-else-if="detail.inventoryMode === 'batch'" type="primary" size="small">数量批次</el-tag>
          <el-tag v-else-if="detail.inventoryMode === 'none'" type="info" size="small">非库存品</el-tag>
          <el-tag v-else type="warning" size="small">待配置</el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="计量单位">{{ detail.unit || '-' }}</el-descriptions-item>
        <el-descriptions-item label="生成设备占位">{{ detail.createsCustomerAsset ? '是' : '否' }}</el-descriptions-item>
        <el-descriptions-item label="状态">{{
          detail.isActive ? '启用' : '停用'
        }}</el-descriptions-item>
        <el-descriptions-item label="说明">{{
          detail.description || '未填写'
        }}</el-descriptions-item>
      </el-descriptions>
    </el-dialog>
  </div>
</template>

<style scoped>
.products-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.page-head h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 650;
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
</style>
