<script setup lang="ts">
import { ref, watch, computed } from 'vue';
import { ElMessage } from 'element-plus';
import { updatePurchaseOrder, type PurchaseOrderDetailData } from '../../api/procurement';
import { listSuppliers } from '../../api/supplier';
import { listProducts } from '../../api/catalog';
import ProductQuickCreateDialog from '../../components/ProductQuickCreateDialog.vue';
import SupplierQuickCreateDialog from '../../components/SupplierQuickCreateDialog.vue';
import type { ProductPublic, SupplierPublic } from '@ruiding/shared';
import {
  CURRENCY_CONFIG,
  SUPPORTED_CURRENCIES,
  calculateLandedCosts,
  convertCurrency,
  parseCurrencyAmount,
  type CurrencyCode,
} from '@ruiding/shared';

const props = defineProps<{
  modelValue: boolean;
  orderData: PurchaseOrderDetailData | null;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void;
  (e: 'saved'): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (val) => emit('update:modelValue', val),
});

const submitting = ref(false);
const suppliersList = ref<Array<{ id: number; name: string }>>([]);
const productsList = ref<ProductPublic[]>([]);

function getProductSupplierRelation(p: ProductPublic, supplierId: number | undefined): string {
  if (!supplierId) return '';
  const match = p.suppliers?.find((s) => s.supplierId === supplierId);
  if (match) {
    return match.remark || (match.isDefault ? '直采原厂' : '国内总代');
  }
  if (p.supplierId === supplierId) {
    return '直采原厂';
  }
  return '';
}

const sortedProductsList = computed(() => {
  const sid = form.value.supplierId;
  if (!sid) return productsList.value;
  return [...productsList.value].sort((a, b) => {
    const aRel = getProductSupplierRelation(a, sid);
    const bRel = getProductSupplierRelation(b, sid);
    const aScore = aRel ? (aRel.includes('原厂') ? 2 : 1) : 0;
    const bScore = bRel ? (bRel.includes('原厂') ? 2 : 1) : 0;
    return bScore - aScore;
  });
});

const quickCreateOpen = ref(false);
const quickCreateRow = ref(0);
const quickSupplierOpen = ref(false);

interface ItemFormRow {
  id?: number;
  productId?: number;
  orderedQuantity: number;
  receivedQuantity: number;
  unitPriceText: string;
  rmbUnitPriceText: string;
  remark: string;
}

const form = ref({
  supplierId: undefined as number | undefined,
  currency: 'CNY' as CurrencyCode,
  otherCostText: '',
  expectedDeliveryDate: '',
  remark: '',
  items: [] as ItemFormRow[],
});

const isLockedStatus = computed(() => {
  return props.orderData?.order.status === 'ordered' || props.orderData?.order.status === 'closed';
});

const isClosedStatus = computed(() => {
  return props.orderData?.order.status === 'closed';
});

async function loadOptions() {
  if (suppliersList.value.length === 0) {
    const sRes = await listSuppliers({ page: 1, pageSize: 100 });
    suppliersList.value = sRes.items;
  }
  if (productsList.value.length === 0) {
    const pRes = await listProducts({ page: 1, pageSize: 100 });
    productsList.value = pRes.items.filter(
      (product) => product.inventoryMode === 'serial' || product.inventoryMode === 'batch',
    );
  }
}

watch(
  () => props.modelValue,
  async (newVal) => {
    if (newVal && props.orderData) {
      await loadOptions();
      const po = props.orderData.order;
      form.value.supplierId = po.supplier_id;
      form.value.currency = (po.currency as CurrencyCode) || 'CNY';
      form.value.otherCostText = po.other_cost_cents ? (po.other_cost_cents / 100).toFixed(2) : '';
      form.value.expectedDeliveryDate = po.expected_delivery_date || '';
      form.value.remark = po.remark || '';

      form.value.items = props.orderData.items.map((it) => {
        let unitPriceText = '0';
        if (it.unit_price_cents !== undefined) {
          const cfg = CURRENCY_CONFIG[form.value.currency] || CURRENCY_CONFIG.CNY;
          unitPriceText = (it.unit_price_cents / Math.pow(10, cfg.decimals)).toFixed(cfg.decimals);
        }

        let rmbUnitPriceText = '';
        if (form.value.currency === 'CNY') {
          rmbUnitPriceText = unitPriceText;
        } else if (it.fx_rate && it.fx_rate !== 100_000_000 && it.unit_price_cents !== undefined) {
          const rmbCents = convertCurrency(it.unit_price_cents, it.fx_rate);
          rmbUnitPriceText = (Number(rmbCents) / 100).toFixed(2);
        }

        return {
          id: it.id,
          productId: it.product_id,
          orderedQuantity: it.ordered_quantity,
          receivedQuantity: it.received_quantity || 0,
          unitPriceText,
          rmbUnitPriceText,
          remark: it.remark || '',
        };
      });
    }
  },
);

function addItemRow() {
  form.value.items.push({
    productId: undefined,
    orderedQuantity: 1,
    receivedQuantity: 0,
    unitPriceText: '',
    rmbUnitPriceText: '',
    remark: '',
  });
}

function removeItemRow(index: number) {
  if (form.value.items.length > 1) {
    form.value.items.splice(index, 1);
  }
}

function openQuickCreate(index: number) {
  quickCreateRow.value = index;
  quickCreateOpen.value = true;
}

function onProductCreated(product: ProductPublic) {
  productsList.value.push(product);
  const row = form.value.items[quickCreateRow.value];
  if (row) {
    row.productId = product.id;
  }
}

function onSupplierCreated(supplier: SupplierPublic) {
  if (!suppliersList.value.some((s) => s.id === supplier.id)) {
    suppliersList.value.push({ id: supplier.id, name: supplier.name });
  }
  form.value.supplierId = supplier.id;
}

const totalForeignAmount = computed(() => {
  let total = 0;
  for (const it of form.value.items) {
    const price = parseFloat(it.unitPriceText) || 0;
    total += (it.orderedQuantity || 0) * price;
  }
  return total;
});

const totalRmbAmount = computed(() => {
  if (form.value.currency === 'CNY') {
    return totalForeignAmount.value;
  }
  let total = 0;
  let hasAnyRmb = false;
  for (const it of form.value.items) {
    if (it.rmbUnitPriceText.trim()) {
      const price = parseFloat(it.rmbUnitPriceText) || 0;
      total += (it.orderedQuantity || 0) * price;
      hasAnyRmb = true;
    }
  }
  return hasAnyRmb ? total : null;
});

const landedPrices = computed(() => {
  const otherCostCents = Math.round((parseFloat(form.value.otherCostText) || 0) * 100);
  const itemsInput = form.value.items.map((it, idx) => {
    let rmbUnitPriceCents = 0;
    if (form.value.currency === 'CNY') {
      rmbUnitPriceCents = parseCurrencyAmount(it.unitPriceText || '0', 'CNY');
    } else if (it.rmbUnitPriceText.trim()) {
      rmbUnitPriceCents = parseCurrencyAmount(it.rmbUnitPriceText.trim(), 'CNY');
    } else {
      const foreignCents = parseCurrencyAmount(it.unitPriceText || '0', form.value.currency);
      const fxRate = props.orderData?.order.fx_rate ?? 100_000_000;
      rmbUnitPriceCents = Math.round((foreignCents * fxRate) / 100_000_000);
    }
    return {
      id: idx,
      quantity: it.orderedQuantity || 1,
      rmbUnitPriceCents,
    };
  });
  const outputs = calculateLandedCosts(itemsInput, otherCostCents);
  return outputs.map((o) => (o.landedUnitPriceCents / 100).toFixed(2));
});

async function submitSave() {
  if (!props.orderData) return;
  if (!form.value.supplierId) {
    ElMessage.warning('请选择供应商');
    return;
  }
  for (const it of form.value.items) {
    if (!it.productId || !it.orderedQuantity) {
      ElMessage.warning('请完整填写明细产品和数量');
      return;
    }
    if (!it.unitPriceText.trim() || Number(it.unitPriceText.trim()) <= 0) {
      ElMessage.warning('每项采购单价必填且必须大于 0');
      return;
    }
    if (it.receivedQuantity > 0 && it.orderedQuantity < it.receivedQuantity) {
      ElMessage.warning(`采购数量不能小于已到货数量 ${it.receivedQuantity}`);
      return;
    }
  }

  submitting.value = true;
  try {
    const payloadItems = form.value.items.map((it) => {
      const unitCents = parseCurrencyAmount(it.unitPriceText, form.value.currency);
      let itemFxRate = 100_000_000;

      if (form.value.currency !== 'CNY' && it.rmbUnitPriceText.trim()) {
        const rmbCents = parseCurrencyAmount(it.rmbUnitPriceText.trim(), 'CNY');
        if (unitCents > 0) {
          itemFxRate = Number((BigInt(rmbCents) * 100_000_000n) / BigInt(unitCents));
          if (itemFxRate <= 0) itemFxRate = 100_000_000;
        }
      }

      return {
        id: it.id,
        productId: it.productId!,
        orderedQuantity: it.orderedQuantity,
        unitPriceCents: unitCents,
        currency: form.value.currency,
        fxRate: itemFxRate,
        remark: it.remark || undefined,
      };
    });

    const otherCostCents = Math.round((parseFloat(form.value.otherCostText) || 0) * 100);

    await updatePurchaseOrder(props.orderData.order.id, {
      supplierId: form.value.supplierId,
      currency: form.value.currency,
      otherCostCents,
      expectedDeliveryDate: form.value.expectedDeliveryDate || null,
      remark: form.value.remark || null,
      rowVersion: props.orderData.order.row_version,
      items: payloadItems,
    });

    ElMessage.success('采购单修改成功');
    visible.value = false;
    emit('saved');
  } catch (err: any) {
    ElMessage.error(err.message || '修改采购单失败');
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="`修改采购单 (${orderData?.order.order_no || ''})`"
    width="860px"
    destroy-on-close
  >
    <el-form label-width="110px">
      <div class="form-grid">
        <el-form-item label="供应商" required>
          <div style="display: flex; gap: 8px; width: 100%">
            <el-select
              v-model="form.supplierId"
              placeholder="请选择供应商"
              filterable
              :disabled="isLockedStatus"
              style="flex: 1"
            >
              <el-option
                v-for="s in suppliersList"
                :key="s.id"
                :label="s.name"
                :value="s.id"
              />
            </el-select>
            <el-button
              v-if="!isLockedStatus"
              link
              type="primary"
              @click="quickSupplierOpen = true"
            >
              新建
            </el-button>
          </div>
        </el-form-item>

        <el-form-item label="采购币种">
          <el-select
            v-model="form.currency"
            :disabled="isLockedStatus"
            style="width: 100%"
          >
            <el-option
              v-for="currency in SUPPORTED_CURRENCIES"
              :key="currency"
              :label="`${currency} ${CURRENCY_CONFIG[currency].name}`"
              :value="currency"
            />
          </el-select>
        </el-form-item>

        <el-form-item label="预计交期">
          <el-date-picker
            v-model="form.expectedDeliveryDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择预计到货日期"
            style="width: 100%"
          />
        </el-form-item>

        <el-form-item label="其他杂费(元)">
          <el-input
            v-model="form.otherCostText"
            placeholder="运费/关税/杂费(按货值分摊)"
            :disabled="isLockedStatus"
          />
        </el-form-item>

        <el-form-item label="备注" style="grid-column: 1 / -1">
          <el-input v-model="form.remark" placeholder="采购备注说明" />
        </el-form-item>
      </div>

      <!-- 进口设备核算提示 -->
      <div v-if="form.currency !== 'CNY'" class="import-tip-card">
        <span class="tip-icon">ℹ️</span>
        <div class="tip-content">
          <strong>进口外币设备核算提示：</strong>
          设备到货后，请在下方采购明细中直接填写<strong>【核算人民币单价】</strong>（含关税、增值税及银行结算成本）。系统将据此精准记录人民币实际到货成本。
        </div>
      </div>

      <div class="items-header">
        <div>
          <span style="font-weight: 600; font-size: 14px">采购明细与价格核算</span>
          <span class="items-count-tip">共 {{ form.items.length }} 项</span>
        </div>
        <el-button
          v-if="!isClosedStatus"
          type="primary"
          link
          size="small"
          @click="addItemRow"
        >
          + 添加产品
        </el-button>
      </div>

      <div class="items-table-wrapper">
        <div
          v-for="(it, idx) in form.items"
          :key="it.id || idx"
          class="item-edit-card"
        >
          <div class="item-header-row">
            <span class="item-index-badge">#{{ idx + 1 }}</span>
            <el-select
              v-model="it.productId"
              placeholder="选择产品型号"
              filterable
              :disabled="it.receivedQuantity > 0"
              style="flex: 2"
            >
              <el-option
                v-for="p in sortedProductsList"
                :key="p.id"
                :label="`${getProductSupplierRelation(p, form.supplierId) ? `★ [${getProductSupplierRelation(p, form.supplierId)}] ` : ''}${p.brand} ${p.model} - ${p.name}`"
                :value="p.id"
              />
            </el-select>
            <el-button
              v-if="!it.receivedQuantity && !isLockedStatus"
              link
              type="primary"
              @click="openQuickCreate(idx)"
            >
              新建型号
            </el-button>
            <el-tag v-if="it.receivedQuantity > 0" size="small" type="success">
              已收货: {{ it.receivedQuantity }} 台
            </el-tag>
            <el-button
              v-if="!it.receivedQuantity && !isClosedStatus"
              type="danger"
              link
              :disabled="form.items.length === 1"
              @click="removeItemRow(idx)"
            >
              删除行
            </el-button>
          </div>

          <div class="item-pricing-row">
            <div class="input-cell">
              <label class="cell-label">采购数量</label>
              <el-input-number
                v-model="it.orderedQuantity"
                :min="it.receivedQuantity || 1"
                style="width: 120px"
              />
            </div>

            <div class="input-cell">
              <label class="cell-label">
                {{ form.currency }} 采购单价（必填）
              </label>
              <el-input
                v-model="it.unitPriceText"
                :placeholder="`${form.currency} 单价`"
                style="width: 140px"
              />
            </div>

            <!-- 进口设备独立人民币核算输入框 -->
            <div v-if="form.currency !== 'CNY'" class="input-cell rmb-highlight-cell">
              <label class="cell-label highlight-label">
                ★ 核算人民币单价 (元)
              </label>
              <el-input
                v-model="it.rmbUnitPriceText"
                placeholder="到货后录入，如 72500"
                style="width: 170px"
              />
            </div>

            <div v-if="form.currency !== 'CNY'" class="input-cell summary-cell">
              <label class="cell-label">人民币小计</label>
              <div class="subtotal-val">
                {{ it.rmbUnitPriceText.trim()
                  ? `¥${((parseFloat(it.rmbUnitPriceText) || 0) * (it.orderedQuantity || 0)).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}`
                  : '待到货核算' }}
              </div>
            </div>

            <!-- 分摊后到岸单价提示 -->
            <div v-if="form.otherCostText && parseFloat(form.otherCostText) > 0" class="input-cell">
              <label class="cell-label" style="color: #0284c7">到岸单价(含杂费)</label>
              <div style="padding-top: 6px; font-weight: 600; color: #0284c7; font-family: monospace">
                ¥{{ landedPrices[idx] }}
              </div>
            </div>

            <div class="input-cell flex-1">
              <label class="cell-label">明细备注</label>
              <el-input v-model="it.remark" placeholder="选填" />
            </div>
          </div>
        </div>
      </div>

      <!-- 底部金额汇总卡片 -->
      <div class="order-summary-bar">
        <div class="summary-left">
          <span>采购外币总额：</span>
          <strong class="foreign-sum">
            {{ form.currency }} {{ totalForeignAmount.toLocaleString('zh-CN', { minimumFractionDigits: 2 }) }}
          </strong>
        </div>
        <div v-if="form.otherCostText && parseFloat(form.otherCostText) > 0" class="summary-middle" style="font-size: 13px; color: #4b5563">
          <span>其他杂费：</span>
          <strong style="color: #0284c7; font-family: monospace">¥{{ (parseFloat(form.otherCostText) || 0).toFixed(2) }}</strong>
        </div>
        <div v-if="form.currency !== 'CNY'" class="summary-right">
          <span>核算人民币总额：</span>
          <strong v-if="totalRmbAmount !== null" class="rmb-sum">
            ¥{{ totalRmbAmount.toLocaleString('zh-CN', { minimumFractionDigits: 2 }) }}
          </strong>
          <el-tag v-else type="warning" size="small">待到货核算</el-tag>
        </div>
      </div>
    </el-form>

    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="submitting" @click="submitSave">保存修改</el-button>
    </template>

    <ProductQuickCreateDialog
      v-model="quickCreateOpen"
      context="采购产品"
      @created="onProductCreated"
    />

    <SupplierQuickCreateDialog
      v-model="quickSupplierOpen"
      context="新建采购单"
      @created="onSupplierCreated"
    />
  </el-dialog>
</template>

<style scoped>
.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 16px;
}

.import-tip-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  background-color: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 6px;
  padding: 10px 14px;
  margin: 8px 0 16px;
  font-size: 13px;
  color: #166534;
}
.tip-icon {
  font-size: 15px;
  line-height: 1.3;
}
.tip-content {
  line-height: 1.5;
}

.items-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 16px 0 10px;
  padding-bottom: 6px;
  border-bottom: 1px solid #e5e7eb;
}
.items-count-tip {
  font-size: 12px;
  color: #6b7280;
  margin-left: 8px;
}

.items-table-wrapper {
  max-height: 400px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.item-edit-card {
  background-color: #f9fafb;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  padding: 12px;
}

.item-header-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.item-index-badge {
  font-weight: bold;
  font-size: 12px;
  color: #4b5563;
  width: 24px;
}

.item-pricing-row {
  display: flex;
  align-items: flex-end;
  gap: 12px;
}
.input-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.flex-1 {
  flex: 1;
}
.cell-label {
  font-size: 12px;
  color: #4b5563;
}
.highlight-label {
  color: #059669;
  font-weight: 600;
}
.rmb-highlight-cell {
  background-color: #ecfdf5;
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px dashed #34d399;
}
.summary-cell {
  min-width: 100px;
}
.subtotal-val {
  font-family: monospace;
  font-size: 13px;
  font-weight: 600;
  color: #059669;
  height: 32px;
  display: flex;
  align-items: center;
}

.order-summary-bar {
  margin-top: 16px;
  padding: 12px 16px;
  background-color: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.foreign-sum {
  font-family: monospace;
  font-size: 15px;
  color: #1e293b;
}
.rmb-sum {
  font-family: monospace;
  font-size: 16px;
  color: #059669;
}
</style>
