<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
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

const items = ref<ProductPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const editorOpen = ref(false);
const editing = ref<ProductPublic | null>(null);
const form = ref({ brand: '', model: '', name: '', category: '', description: '' });
const detail = ref<ProductPublic | null>(null);

const q = computed(() => String(route.query.q ?? ''));
const brand = computed(() => String(route.query.brand ?? ''));
const category = computed(() => String(route.query.category ?? ''));
const includeInactive = computed(() => route.query.includeInactive === '1');
const page = computed(() => Number(route.query.page ?? '1') || 1);

function setQuery(next: Record<string, string | number | undefined>) {
  const query = { ...route.query, ...next };
  for (const [key, value] of Object.entries(query)) {
    if (value === '' || value === undefined) {
      delete query[key];
    }
  }
  void router.replace({ query });
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const data = await listProducts({
      q: q.value || undefined,
      brand: brand.value || undefined,
      category: category.value || undefined,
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
  () => [q.value, brand.value, category.value, includeInactive.value, page.value],
  () => {
    void load();
  },
);

function openCreate() {
  editing.value = null;
  form.value = { brand: '', model: '', name: '', category: '', description: '' };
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
  };
  editorOpen.value = true;
}

function conflictText(error: unknown): string {
  return formatApiError(error, '保存失败');
}

async function onSave() {
  try {
    if (editing.value) {
      await patchProduct(editing.value.id, { ...form.value, rowVersion: editing.value.rowVersion });
    } else {
      await createProduct(form.value);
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
    errorMessage.value =
      formatApiError(error, '更新失败');
  }
}

async function openDetail(row: ProductPublic) {
  try {
    detail.value = await getProduct(row.id);
  } catch (error) {
    ElMessage.error(
      formatApiError(error, '无法读取详情'),
    );
  }
}
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>产品型号</span>
        <el-button v-if="canEdit" type="primary" @click="openCreate">新建产品</el-button>
      </div>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索品牌/型号/名称"
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-input
        :model-value="brand"
        placeholder="品牌"
        @update:model-value="setQuery({ brand: $event, page: 1 })"
      />
      <el-input
        :model-value="category"
        placeholder="类别"
        @update:model-value="setQuery({ category: $event, page: 1 })"
      />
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
      <el-table v-else :data="items">
        <el-table-column prop="brand" label="品牌" />
        <el-table-column prop="model" label="型号" />
        <el-table-column prop="name" label="名称" />
        <el-table-column prop="category" label="类别" />
        <el-table-column label="状态">
          <template #default="{ row }">{{ row.isActive ? '启用' : '停用' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="260">
          <template #default="{ row }">
            <el-button @click="openDetail(row)">详情</el-button>
            <el-button v-if="canEdit" @click="openEdit(row)">编辑</el-button>
            <el-button v-if="canEdit" @click="onToggle(row)">{{
              row.isActive ? '停用' : '启用'
            }}</el-button>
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

    <el-dialog v-model="editorOpen" :title="editing ? '编辑产品' : '新建产品'" append-to-body>
      <el-form label-position="top">
        <el-form-item label="品牌"><el-input v-model="form.brand" /></el-form-item>
        <el-form-item label="型号"><el-input v-model="form.model" /></el-form-item>
        <el-form-item label="名称"><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="类别"><el-input v-model="form.category" /></el-form-item>
        <el-form-item label="说明"
          ><el-input v-model="form.description" type="textarea"
        /></el-form-item>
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
        <el-descriptions-item label="状态">{{
          detail.isActive ? '启用' : '停用'
        }}</el-descriptions-item>
        <el-descriptions-item label="说明">{{
          detail.description || '未填写'
        }}</el-descriptions-item>
      </el-descriptions>
    </el-dialog>
  </el-card>
</template>

<style scoped>
.header-row,
.filters {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 12px;
}
.header-row {
  justify-content: space-between;
  margin-bottom: 0;
}
</style>
