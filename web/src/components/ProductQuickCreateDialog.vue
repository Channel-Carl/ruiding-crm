<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { InventoryMode, ProductPublic } from '@ruiding/shared';
import ProductReviewPanel from './ProductReviewPanel.vue';
import { useProductReview } from '../composables/useProductReview';
import { createProduct, listProductBrands } from '../api/catalog';
import { formatApiError } from '../lib/api-error';

const props = defineProps<{
  modelValue: boolean;
  /** 弹窗标题里的业务上下文，例如"采购""期初建账"。 */
  context?: string;
  supplierId?: number;
  stockable?: boolean;
  supplierName?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  created: [value: ProductPublic];
}>();

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const review=useProductReview();
const saving = ref(false);
const errorMessage = ref('');
const form = ref({
  brand: '',
  model: '',
  specification: '',
  name: '',
  unit: '',
  inventoryMode: '' as '' | InventoryMode,
  createsCustomerAsset: true,
});

// 服务、运费等没有实物库存的条目按“非库存品”建档：品牌/型号位改填提供方与服务名称，
// 便于和实物商品区分（数据库两列非空且有唯一约束，不能留空或填统一占位值）。
const nonInventory = computed(() => form.value.inventoryMode === 'none');
const brandLabel = computed(() => (nonInventory.value ? '提供方' : '品牌'));
const modelLabel = computed(() => (nonInventory.value ? '服务或项目名称' : '型号'));
const brandPlaceholder = computed(() =>
  nonInventory.value ? '例如：瑞顶、外部服务商' : '例如：EcoFlux',
);
const modelPlaceholder = computed(() =>
  nonInventory.value ? '例如：上门培训服务、年度维保' : '例如：EF-100',
);

function reset() {
  form.value = {
    brand: '',
    model: '',
  specification: '',
    name: '',
    unit: '',
    inventoryMode: '',
    createsCustomerAsset: true,
  };
  errorMessage.value = '';
  review.reset();
}

const brandSuggestions = ref<Array<{ value: string }>>([]);

async function ensureBrands() {
  if (brandSuggestions.value.length > 0) return;
  try {
    const list = await listProductBrands();
    brandSuggestions.value = list.map((b) => ({ value: b }));
  } catch {
    // 忽略加载错误，不影响手工输入
  }
}

function queryBrandSuggestions(queryString: string, cb: (results: Array<{ value: string }>) => void) {
  const query = queryString?.trim().toLowerCase();
  const results = query
    ? brandSuggestions.value.filter((item) => item.value.toLowerCase().includes(query))
    : brandSuggestions.value;
  cb(results);
}

watch(open, (value) => {
  if (value) {
    reset();
    void ensureBrands();
  }
});

// 非库存品（服务/运费/虚拟项）与数量批次（耗材/配件/无SN）不进入设备台账，默认不生成客户设备占位。
watch(
  () => form.value.inventoryMode,
  (mode) => {
    if (mode === 'none' || mode === 'batch') form.value.createsCustomerAsset = false;
    else if (mode === 'serial') form.value.createsCustomerAsset = true;
  },
);

watch(() => [form.value.brand,form.value.model,form.value.name,form.value.specification],()=>review.reset());
function useExisting(product: ProductPublic) {
  if (!product.isActive || !product.inventoryMode || (props.stockable && !['serial','batch'].includes(product.inventoryMode))) {
    errorMessage.value='该档案已停用或库存模式不适用，请先在产品管理中配置。';return;
  }
  emit('created',product);open.value=false;ElMessage.success('已选择已有产品');
}
async function onSubmit() {
  const brand = form.value.brand.trim();
  const model = form.value.model.trim();
  if (!brand || !model) {
    errorMessage.value = `请填写${brandLabel.value}与${modelLabel.value}`;
    return;
  }
  if (!form.value.inventoryMode) {
    errorMessage.value = '请选择库存管理方式';
    return;
  }

  saving.value = true;
  errorMessage.value = '';
  try {
    const created = await createProduct({
      brand,
      model,
      specification: form.value.specification,
      ...review.payload(),
      name: form.value.name.trim() || `${brand} ${model}`,
      category: form.value.inventoryMode === 'none' ? 'service' : 'instrument',
      inventoryMode: form.value.inventoryMode,
      unit: form.value.unit.trim() || null,
      createsCustomerAsset: form.value.createsCustomerAsset,
      supplierId: props.supplierId ?? null,
    });
    emit('created', created);
    open.value = false;
    ElMessage.success('产品已加入产品库');
  } catch (error) {
    review.handle(error);
    errorMessage.value = formatApiError(error, '新建产品失败');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-dialog
    v-model="open"
    :title="context ? `${context} - 新建产品` : '新建产品'"
    append-to-body
    width="min(720px, 95vw)"
  >
    <el-alert
      v-if="errorMessage"
      type="error"
      :title="errorMessage"
      show-icon
      :closable="false"
      style="margin-bottom: 12px"
    />

    <el-form label-position="top">
      <el-form-item v-if="props.supplierName || props.supplierId" label="关联厂商 / 供应商">
        <el-tag size="large" type="info" style="font-size: 14px">
          {{ props.supplierName || `供应商 #${props.supplierId}` }}
        </el-tag>
      </el-form-item>
      <el-form-item :label="brandLabel" required>
        <el-autocomplete
          v-model="form.brand"
          :fetch-suggestions="queryBrandSuggestions"
          maxlength="100"
          :placeholder="brandPlaceholder"
          clearable
          style="width: 100%"
        />
      </el-form-item>
      <el-form-item :label="modelLabel" required>
        <el-input v-model="form.model" maxlength="100" :placeholder="modelPlaceholder" />
      </el-form-item>
      <el-form-item label="规格/配置"><el-input v-model="form.specification" maxlength="500" placeholder="例如量程、附件组合；同品牌型号的不同产品须注明" /></el-form-item>
      <el-form-item label="名称">
        <el-input v-model="form.name" maxlength="200" placeholder="可空，默认名称 + 型号/服务名" />
      </el-form-item>
      <el-form-item label="库存管理方式" required>
        <el-select v-model="form.inventoryMode" placeholder="请选择模式" style="width: 100%">
          <el-option label="序列号实物 (一台一档、跟踪SN)" value="serial" />
          <el-option label="数量批次 (按数量收发，无SN)" value="batch" />
          <el-option label="非库存品 (服务/运费/虚拟项)" value="none" />
        </el-select>
        <p v-if="nonInventory" style="margin: 6px 0 0; color: var(--rd-muted); font-size: 13px">
          服务、运费、培训等没有实物库存的条目选这个：合同和发货只按数量记录，不占用库存、不建设备档案、不产生采购成本。
        </p>
      </el-form-item>
      <el-form-item label="计量单位">
        <el-input
          v-model="form.unit"
          maxlength="20"
          placeholder="只填单位名称，例如：台、套、件、包、支"
        />
      </el-form-item>
      <el-form-item label="自动建设备档案">
        <div style="display: flex; align-items: flex-start; gap: 10px">
          <el-switch v-model="form.createsCustomerAsset" />
          <span style="color: var(--rd-muted); font-size: 13px; line-height: 1.6">
            选「是」：合同一签，系统就按台数在设备台账里建好设备，序列号以后再填（仪器类选「是」）。<br />
            选「否」：不建设备档案，只在合同和发货里留记录（数据线、耗材、服务类选「否」）。
          </span>
        </div>
      </el-form-item>
    </el-form>

    <ProductReviewPanel v-model:reason="review.reason.value" :candidates="review.candidates.value" @select="useExisting" />
    <template #footer>
      <el-button @click="open = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="onSubmit">保存</el-button>
    </template>
  </el-dialog>
</template>
