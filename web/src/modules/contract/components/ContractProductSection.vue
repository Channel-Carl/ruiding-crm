<script setup lang="ts">
import { ref } from 'vue';
import { Tickets } from '@element-plus/icons-vue';
import type { ProductPublic } from '@ruiding/shared';
import { listProducts } from '../../../api/catalog';
import ProductQuickCreateDialog from '../../../components/ProductQuickCreateDialog.vue';
import { yuan } from '@/utils/format';

export interface ProductRow {
  seqNo: number;
  productId: number | null;
  brandSnapshot: string;
  modelSnapshot: string;
  description: string;
  quantity: number;
  unitPriceYuan: string;
}

const props = defineProps<{
  modelValue: ProductRow[];
  isEditable: boolean;
  canViewAmount: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', val: ProductRow[]): void;
}>();

const productPickerOpen = ref(false);
const productPickerRow = ref(0);
const productSearchQ = ref('');
const productHits = ref<ProductPublic[]>([]);
const quickProductOpen = ref(false);

function productLineTotalYuan(row: ProductRow): string {
  const unitPriceCents = Math.round(Number(row.unitPriceYuan || 0) * 100);
  const quantity = row.quantity > 0 ? row.quantity : 1;
  const totalCents = unitPriceCents * quantity;
  return Number.isSafeInteger(totalCents) ? yuan(totalCents) : '—';
}

function addProductRow() {
  const next = [
    ...props.modelValue,
    {
      seqNo: props.modelValue.length + 1,
      productId: null,
      brandSnapshot: '',
      modelSnapshot: '',
      description: '',
      quantity: 1,
      unitPriceYuan: '',
    },
  ];
  emit('update:modelValue', next);
}

function removeProductRow(index: number) {
  const next = [...props.modelValue];
  next.splice(index, 1);
  emit('update:modelValue', next);
}

async function searchProducts() {
  if (!productSearchQ.value.trim()) {
    productHits.value = [];
    return;
  }
  const data = await listProducts({ q: productSearchQ.value, pageSize: 10 });
  productHits.value = data.items;
}

function openProductPicker(index: number) {
  productPickerRow.value = index;
  productSearchQ.value = '';
  productHits.value = [];
  productPickerOpen.value = true;
}

function pickProduct(product: ProductPublic) {
  const row = props.modelValue[productPickerRow.value];
  if (!row) return;
  row.productId = product.id;
  row.brandSnapshot = product.brand;
  row.modelSnapshot = product.model;
  row.description = product.name;
  productPickerOpen.value = false;
}

function onProductCreated(product: ProductPublic) {
  pickProduct(product);
}
</script>

<template>
  <section id="contract-products" class="detail-panel">
    <div class="panel-heading">
      <div>
        <span class="panel-heading__icon"><Tickets /></span>
        <h2>产品明细</h2>
      </div>
      <span class="panel-heading__note">共 {{ modelValue.length }} 项</span>
    </div>
    <el-table :data="modelValue" size="small" class="detail-table">
      <el-table-column label="品牌" width="100">
        <template #default="{ row }">
          <el-input v-if="isEditable" v-model="row.brandSnapshot" size="small" />
          <span v-else>{{ row.brandSnapshot }}</span>
        </template>
      </el-table-column>
      <el-table-column label="型号" width="100">
        <template #default="{ row }">
          <el-input v-if="isEditable" v-model="row.modelSnapshot" size="small" />
          <span v-else>{{ row.modelSnapshot }}</span>
        </template>
      </el-table-column>
      <el-table-column label="产品名称" min-width="120">
        <template #default="{ row }">
          <el-input v-if="isEditable" v-model="row.description" size="small" />
          <span v-else>{{ row.description }}</span>
        </template>
      </el-table-column>
      <el-table-column label="数量" width="70">
        <template #default="{ row }">
          <el-input
            v-if="isEditable"
            v-model.number="row.quantity"
            size="small"
            type="number"
          />
          <span v-else>{{ row.quantity }}</span>
        </template>
      </el-table-column>
      <el-table-column v-if="canViewAmount" label="成交单价（元）" width="120">
        <template #default="{ row }">
          <el-input v-if="isEditable" v-model="row.unitPriceYuan" size="small" />
          <span v-else>{{ row.unitPriceYuan }}</span>
        </template>
      </el-table-column>
      <el-table-column v-if="canViewAmount" label="成交总价（元）" width="120" align="right">
        <template #default="{ row }">{{ productLineTotalYuan(row) }}</template>
      </el-table-column>
      <el-table-column v-if="isEditable" label="" width="140">
        <template #default="{ $index }">
          <el-button size="small" link type="primary" @click="openProductPicker($index)">
            从产品库选
          </el-button>
          <el-button size="small" link type="danger" @click="removeProductRow($index)">
            删除
          </el-button>
        </template>
      </el-table-column>
    </el-table>
    <div v-if="isEditable" class="panel-actions">
      <el-button size="small" @click="addProductRow">添加产品行</el-button>
    </div>
    <p v-else-if="modelValue.length === 0" class="empty-copy">暂无产品明细</p>

    <el-dialog v-model="productPickerOpen" title="从产品库选择" width="520px" append-to-body>
      <el-input v-model="productSearchQ" placeholder="搜索品牌/型号/名称" @input="searchProducts" />
      <el-table
        :data="productHits"
        size="small"
        class="mt"
        max-height="240"
        @row-click="pickProduct"
      >
        <el-table-column prop="brand" label="品牌" width="90" />
        <el-table-column prop="model" label="型号" width="90" />
        <el-table-column prop="name" label="名称" />
      </el-table>
      <el-button class="mt" link type="primary" @click="quickProductOpen = true">
        找不到？新建产品
      </el-button>
    </el-dialog>

    <ProductQuickCreateDialog
      v-model="quickProductOpen"
      context="合同产品"
      @created="onProductCreated"
    />
  </section>
</template>

<style scoped>
@import './contract-detail-shared.css';

.panel-heading__note {
  color: var(--rd-muted);
  font-size: 12px;
}

.mt {
  margin-top: 8px;
}
</style>
