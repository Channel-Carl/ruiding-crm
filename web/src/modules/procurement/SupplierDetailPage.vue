<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, Edit, Delete } from '@element-plus/icons-vue';
import {
  SUPPORTED_CURRENCIES,
  CURRENCY_CONFIG,
  type CurrencyCode,
  type SupplierPublic,
} from '@ruiding/shared';
import {
  archiveSupplier,
  getSupplier,
  patchSupplier,
} from '../../api/supplier';
import { formatApiError } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const supplierId = computed(() => Number(route.params.id));
const canEdit = computed(() => auth.canEdit('procurement'));
const canArchive = computed(
  () => auth.account?.permissions.some((p) => p.module === 'procurement' && p.canArchive) ?? false,
);

const supplier = ref<SupplierPublic | null>(null);
const loading = ref(false);
const errorMessage = ref('');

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

async function load() {
  if (!supplierId.value) return;
  loading.value = true;
  errorMessage.value = '';
  try {
    supplier.value = await getSupplier(supplierId.value);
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
  if (!supplier.value) return;
  try {
    await ElMessageBox.confirm(
      `确认归档供应商「${supplier.value.name}」？`,
      '归档确认',
      { type: 'warning', confirmButtonText: '确认归档', confirmButtonClass: 'el-button--danger' },
    );
    await archiveSupplier(supplier.value.id, supplier.value.rowVersion);
    ElMessage.success('供应商已归档');
    void router.push('/suppliers');
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error(formatApiError(error, '归档失败'));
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
              <el-tag :type="supplier.isActive ? 'success' : 'info'">
                {{ supplier.isActive ? '正常启用' : '已停用/归档' }}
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
            <el-button v-if="canEdit" :icon="Edit" @click="openEdit">编辑</el-button>
            <el-button v-if="canArchive" type="danger" plain :icon="Delete" @click="onArchive">归档</el-button>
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
