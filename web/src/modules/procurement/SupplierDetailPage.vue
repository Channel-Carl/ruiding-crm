<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, Edit, Delete, RefreshRight } from '@element-plus/icons-vue';
import {
  SUPPORTED_CURRENCIES,
  CURRENCY_CONFIG,
  type CurrencyCode,
  type SupplierPublic,
  type ProductPublic,
} from '@ruiding/shared';
import {
  archiveSupplier,
  getSupplier,
  patchSupplier,
  restoreSupplier,
} from '../../api/supplier';
import { listProducts } from '../../api/catalog';
import { formatApiError } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const supplierId = computed(() => Number(route.params.id));
const canEdit = computed(() => auth.canEdit('procurement'));
const canArchive = computed(() => auth.canArchive('procurement'));
const isArchived = computed(() => Boolean(supplier.value?.archivedAt));

const supplier = ref<SupplierPublic | null>(null);
const loading = ref(false);
const errorMessage = ref('');

const products = ref<ProductPublic[]>([]);
const productsLoading = ref(false);

const editorOpen = ref(false);
const form = ref({
  name: '',
  countryRegion: 'CN',
  contactName: '',
  contactPhone: '',
  contactEmail: '',
  defaultCurrency: 'CNY' as CurrencyCode,
  remark: '',
});

async function loadProducts() {
  if (!supplierId.value) return;
  productsLoading.value = true;
  try {
    const res = await listProducts({
      supplierId: supplierId.value,
      includeInactive: true,
      pageSize: 100,
    });
    products.value = res.items;
  } catch {
    // 忽略加载错误
  } finally {
    productsLoading.value = false;
  }
}

function getSupplierRole(product: ProductPublic): { isDefault: boolean; remark: string } {
  const match = product.suppliers?.find((s) => s.supplierId === supplierId.value);
  if (match) {
    return {
      isDefault: match.isDefault,
      remark: match.remark || (match.isDefault ? '直采原厂 (默认)' : '国内总代'),
    };
  }
  return {
    isDefault: product.supplierId === supplierId.value,
    remark: product.supplierId === supplierId.value ? '直采原厂 (默认)' : '国内渠道',
  };
}

async function load() {
  if (!supplierId.value) return;
  loading.value = true;
  errorMessage.value = '';
  try {
    supplier.value = await getSupplier(supplierId.value);
    void loadProducts();
  } catch (error) {
    errorMessage.value = formatApiError(error, '无法加载供应商详情');
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
});

function openEdit() {
  if (!supplier.value) return;
  form.value = {
    name: supplier.value.name,
    countryRegion: supplier.value.countryRegion,
    contactName: supplier.value.contactName ?? '',
    contactPhone: supplier.value.contactPhone ?? '',
    contactEmail: supplier.value.contactEmail ?? '',
    defaultCurrency: supplier.value.defaultCurrency,
    remark: supplier.value.remark ?? '',
  };
  editorOpen.value = true;
}

async function save() {
  if (!supplier.value || !form.value.name.trim()) return;
  try {
    await patchSupplier(supplier.value.id, {
      name: form.value.name.trim(),
      countryRegion: form.value.countryRegion.trim() || 'CN',
      contactName: form.value.contactName.trim() || null,
      contactPhone: form.value.contactPhone.trim() || null,
      contactEmail: form.value.contactEmail.trim() || null,
      defaultCurrency: form.value.defaultCurrency,
      remark: form.value.remark.trim() || null,
      rowVersion: supplier.value.rowVersion,
    });
    ElMessage.success('供应商已更新');
    editorOpen.value = false;
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '更新失败'));
  }
}

async function onArchive() {
  if (!supplier.value || isArchived.value) return;
  try {
    const { value: reason } = await ElMessageBox.prompt(
      '请输入归档原因（选填）：',
      `归档供应商「${supplier.value.name}」`,
      {
        confirmButtonText: '确认归档',
        cancelButtonText: '取消',
        confirmButtonClass: 'el-button--danger',
      },
    );
    supplier.value = await archiveSupplier(supplier.value.id, supplier.value.rowVersion, reason?.trim() || undefined);
    ElMessage.success('供应商已归档');
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error(formatApiError(error, '归档失败'));
    }
  }
}

async function onRestore() {
  if (!supplier.value || !isArchived.value) return;
  try {
    const { value: reason } = await ElMessageBox.prompt(
      '请输入恢复原因（选填）：',
      `恢复供应商「${supplier.value.name}」`,
      { confirmButtonText: '确认恢复', cancelButtonText: '取消' },
    );
    supplier.value = await restoreSupplier(supplier.value.id, supplier.value.rowVersion, reason?.trim() || undefined);
    ElMessage.success('供应商已恢复');
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error(formatApiError(error, '恢复失败'));
    }
  }
}
</script>

<template>
  <div class="supplier-detail-page">
    <div class="top-nav">
      <el-button link :icon="ArrowLeft" @click="router.push('/suppliers')">返回供应商列表</el-button>
    </div>

    <el-alert v-if="errorMessage" type="error" :title="errorMessage" show-icon style="margin-bottom: 16px" />

    <div v-if="supplier" v-loading="loading" class="detail-container">
      <MotionReveal :content-key="supplier ? `supplier-${supplier.id}` : 'loading'">
        <div class="head-card">
          <div class="head-info">
            <div class="title-row">
              <h1>{{ supplier.name }}</h1>
              <el-tag v-if="isArchived" type="info" effect="plain">已归档</el-tag>
              <el-tag v-else :type="supplier.isActive ? 'success' : 'info'">
                {{ supplier.isActive ? '正常启用' : '已停用' }}
              </el-tag>
              <el-tag type="warning">{{ supplier.defaultCurrency }} ({{ CURRENCY_CONFIG[supplier.defaultCurrency]?.name }})</el-tag>
            </div>
            <div class="meta-row">
              <span>国家/地区：{{ supplier.countryRegion }}</span>
              <span v-if="supplier.organizationUnitName">关联机构：{{ supplier.organizationUnitName }}</span>
              <span>录入时间：{{ supplier.createdAt.slice(0, 10) }}</span>
            </div>
          </div>
          <div class="actions">
            <template v-if="isArchived">
              <el-button v-if="canArchive" type="primary" :icon="RefreshRight" @click="onRestore">恢复供应商</el-button>
            </template>
            <template v-else>
              <el-button v-if="canEdit" :icon="Edit" @click="openEdit">编辑</el-button>
              <el-button v-if="canArchive" type="danger" plain :icon="Delete" @click="onArchive">归档</el-button>
            </template>
          </div>
        </div>
      </MotionReveal>

      <MotionReveal :content-key="supplier ? `supplier-info-${supplier.id}` : 'loading-info'" :delay="40">
        <el-card shadow="never" header="商务与联系信息" style="margin-top: 16px">
          <el-descriptions :column="2" border>
            <el-descriptions-item label="对接联系人">{{ supplier.contactName || '-' }}</el-descriptions-item>
            <el-descriptions-item label="联系电话">{{ supplier.contactPhone || '-' }}</el-descriptions-item>
            <el-descriptions-item label="业务邮箱">{{ supplier.contactEmail || '-' }}</el-descriptions-item>
            <el-descriptions-item label="结算币种">
              {{ supplier.defaultCurrency }} - {{ CURRENCY_CONFIG[supplier.defaultCurrency]?.name }} ({{ CURRENCY_CONFIG[supplier.defaultCurrency]?.symbol }})
            </el-descriptions-item>
            <el-descriptions-item label="备注说明" :span="2">{{ supplier.remark || '无' }}</el-descriptions-item>
          </el-descriptions>
        </el-card>
      </MotionReveal>

      <MotionReveal :content-key="supplier ? `supplier-products-${supplier.id}` : 'loading-products'" :delay="80">
        <el-card shadow="never" style="margin-top: 16px">
          <template #header>
            <div style="display: flex; justify-content: space-between; align-items: center">
              <span style="font-weight: 600">供货 / 代理产品清单</span>
              <el-tag size="small" type="info">共 {{ products.length }} 款产品</el-tag>
            </div>
          </template>

          <el-table v-loading="productsLoading" :data="products" style="width: 100%">
            <el-table-column prop="brand" label="品牌" width="140" />
            <el-table-column prop="model" label="型号" width="160" />
            <el-table-column prop="specification" label="规格/配置" min-width="140" />
            <el-table-column prop="name" label="产品名称" min-width="200" />
            <el-table-column label="供货身份 / 渠道" width="160">
              <template #default="{ row }">
                <el-tag
                  :type="getSupplierRole(row).isDefault ? 'success' : 'info'"
                  size="small"
                >
                  {{ getSupplierRole(row).remark }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="库存管理模式" width="130">
              <template #default="{ row }">
                <el-tag v-if="row.inventoryMode === 'serial'" type="success" size="small">序列号实物</el-tag>
                <el-tag v-else-if="row.inventoryMode === 'batch'" type="primary" size="small">数量批次</el-tag>
                <el-tag v-else-if="row.inventoryMode === 'none'" type="info" size="small">非库存品</el-tag>
                <el-tag v-else type="warning" size="small">待配置</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="90">
              <template #default="{ row }">
                <el-tag :type="row.isActive ? 'success' : 'info'" size="small">
                  {{ row.isActive ? '启用' : '停用' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="100" align="right">
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  @click="router.push({ path: '/products', query: { q: row.model } })"
                >
                  查看
                </el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </MotionReveal>
    </div>

    <el-dialog v-model="editorOpen" title="编辑供应商" width="520px" append-to-body>
      <el-form label-width="90px">
        <el-form-item label="名称" required>
          <el-input v-model="form.name" maxlength="100" />
        </el-form-item>
        <el-form-item label="国家/地区">
          <el-input v-model="form.countryRegion" maxlength="10" />
        </el-form-item>
        <el-form-item label="联系人">
          <el-input v-model="form.contactName" maxlength="50" />
        </el-form-item>
        <el-form-item label="电话">
          <el-input v-model="form.contactPhone" maxlength="50" />
        </el-form-item>
        <el-form-item label="邮箱">
          <el-input v-model="form.contactEmail" maxlength="100" />
        </el-form-item>
        <el-form-item label="默认币种" required>
          <el-select v-model="form.defaultCurrency" style="width: 100%">
            <el-option
              v-for="code in SUPPORTED_CURRENCIES"
              :key="code"
              :label="`${code} - ${CURRENCY_CONFIG[code].name}`"
              :value="code"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.remark" type="textarea" :rows="3" maxlength="500" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.supplier-detail-page {
  display: flex;
  flex-direction: column;
}
.top-nav {
  margin-bottom: 12px;
}
.head-card {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  padding: 20px 24px;
  background: var(--rd-surface-card);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
}
.title-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.title-row h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 650;
}
.meta-row {
  display: flex;
  gap: 24px;
  margin-top: 8px;
  color: var(--rd-muted);
  font-size: 13px;
}
.actions {
  display: flex;
  gap: 10px;
}
</style>
