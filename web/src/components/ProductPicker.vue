<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { ProductPublic } from '@ruiding/shared';
import { getProduct, listProducts } from '../api/catalog';
import { formatApiError } from '../lib/api-error';

const props = defineProps<{
  modelValue?: number | null;
  stockable?: boolean;
  disabled?: boolean;
  supplierId?: number;
  placeholder?: string;
}>();
const emit = defineEmits<{
  'update:modelValue': [value: number];
  selected: [product: ProductPublic];
}>();
const items = ref<ProductPublic[]>([]),
  selected = ref<ProductPublic | null>(null);
const loading = ref(false),
  error = ref(''),
  q = ref(''),
  page = ref(1),
  total = ref(0);
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const options = computed(() => {
  const values = [...items.value];
  if (selected.value && !values.some((p) => p.id === selected.value?.id))
    values.unshift(selected.value);
  const score = (p: ProductPublic) =>
    p.suppliers?.some(
      (s) => s.supplierId === props.supplierId && (s.isDefault || s.remark?.includes('原厂')),
    )
      ? 2
      : p.suppliers?.some((s) => s.supplierId === props.supplierId)
        ? 1
        : 0;
  return values.sort((a, b) => score(b) - score(a));
});
function label(p: ProductPublic) {
  const supplier = p.suppliers?.find((s) => s.supplierId === props.supplierId);
  return `${supplier ? `★ [${supplier.remark || (supplier.isDefault ? '直采原厂' : '国内总代')}] ` : ''}${p.brand} ${p.model}${p.specification ? ` · ${p.specification}` : ''} - ${p.name}${p.inventoryMode ? '' : '（待配置）'}`;
}
async function load(nextPage = 1, token = ++generation) {
  loading.value = true;
  error.value = '';
  if (nextPage === 1) items.value = [];
  try {
    const response = await listProducts({
      q: q.value,
      inventoryMode: props.stockable ? 'stockable' : undefined,
      page: nextPage,
      pageSize: 20,
    });
    if (token !== generation) return;
    items.value = nextPage === 1 ? response.items : [...items.value, ...response.items];
    page.value = response.page;
    total.value = response.total;
  } catch (err) {
    if (token === generation) error.value = formatApiError(err, '产品加载失败，请重试');
  } finally {
    if (token === generation) loading.value = false;
  }
}
function search(value: string) {
  q.value = value;
  const token = ++generation;
  if (timer) clearTimeout(timer);
  items.value = [];
  total.value = 0;
  loading.value = true;
  timer = setTimeout(() => void load(1, token), 200);
}
function choose(id: number) {
  const product = options.value.find((p) => p.id === id);
  if (!product) return;
  selected.value = product;
  emit('update:modelValue', id);
  emit('selected', product);
}
function refresh() {
  q.value = '';
  void load();
}
watch(
  () => props.modelValue,
  async (id) => {
    selected.value = null;
    if (!id) return;
    try {
      const p = await getProduct(id);
      if (props.modelValue === id) {
        selected.value = p;
        emit('selected', p);
      }
    } catch (err) {
      if (props.modelValue === id) error.value = formatApiError(err, '已选产品读取失败');
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  generation++;
  if (timer) clearTimeout(timer);
});
</script>
<template>
  <div class="product-picker">
    <el-select
      :model-value="modelValue"
      filterable
      remote
      :remote-method="search"
      :loading="loading"
      :disabled="disabled"
      :placeholder="placeholder || '搜索品牌、型号、名称或规格'"
      no-match-text="当前条件无匹配产品"
      style="width: 100%"
      @change="choose"
      @focus="refresh"
    >
      <el-option v-for="p in options" :key="p.id" :value="p.id" :label="label(p)" />
      <template #footer>
        <div v-if="error" role="alert">
          {{ error }} <el-button link @click="load(page)">重试</el-button>
        </div>
        <el-button v-else-if="items.length < total" link :loading="loading" @click="load(page + 1)"
          >加载更多（已显示 {{ items.length }} / {{ total }}）</el-button
        >
      </template>
    </el-select>
    <div v-if="error" class="picker-error" role="alert">
      {{ error }} <el-button link @click="load()">重试</el-button>
    </div>
  </div>
</template>
<style scoped>
.product-picker {
  min-width: 0;
}
.picker-error {
  color: var(--el-color-danger);
  font-size: 12px;
}
</style>
