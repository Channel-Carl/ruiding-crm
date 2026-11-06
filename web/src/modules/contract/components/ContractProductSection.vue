<script setup lang="ts">
import ProductPicker from '../../../components/ProductPicker.vue';
import { computed, ref, watch } from 'vue';
import { Refresh, Tickets } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { useQueryClient } from '@tanstack/vue-query';
import type { AssetPublic, DeliveryContractOption, ProductPublic } from '@ruiding/shared';
import type { ContractDetail } from '../../../api/contract';
import { linkContractItemProduct, updateContractItemDeliveryDate } from '../../../api/contract';
import { listAssets, patchAsset } from '../../../api/asset';
import { getDeliveryOptions } from '../../../api/delivery';
import ProductQuickCreateDialog from '../../../components/ProductQuickCreateDialog.vue';
import { formatApiError } from '../../../lib/api-error';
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

interface LocalAssetItem {
  id: number;
  contractItemId: number | null;
  brand: string;
  model: string;
  serialNo: string | null | undefined;
  initialSerialNo: string | null | undefined;
  deliveryDate: string | null;
  rowVersion: number;
  saving: boolean;
}

function cleanSerial(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

const props = withDefaults(
  defineProps<{
    modelValue: ProductRow[];
    contract?: ContractDetail | null;
    isEditable: boolean;
    canViewAmount: boolean;
    canEditContract?: boolean;
    canViewAsset?: boolean;
    canEditAsset?: boolean;
  }>(),
  {
    contract: null,
    canEditContract: false,
    canViewAsset: true,
    canEditAsset: false,
  },
);

const emit = defineEmits<{
  (e: 'update:modelValue', val: ProductRow[]): void;
  (e: 'update:assetCount', count: number): void;
  (e: 'linked', contract: ContractDetail): void;
  (e: 'delivery-date-updated', contract: ContractDetail): void;
}>();

const queryClient = useQueryClient();

const deliveryDates = ref<Record<number, string>>({});
const deliveryReasons = ref<Record<number, string>>({});
const savingDeliveryDate = ref<number | null>(null);
watch(
  () => props.contract?.items,
  (items, previous) => {
    const previousDates = new Map(
      (previous ?? []).map((item) => [item.id, item.requiredDeliveryDate ?? '']),
    );
    deliveryDates.value = Object.fromEntries(
      (items ?? []).map((item) => {
        const draft = deliveryDates.value[item.id];
        return [
          item.id,
          draft !== undefined && draft !== previousDates.get(item.id)
            ? draft
            : (item.requiredDeliveryDate ?? ''),
        ];
      }),
    );
  },
  { immediate: true },
);
const canEditDeliveryDate = computed(
  () =>
    props.canEditContract &&
    !props.contract?.archivedAt &&
    ['draft', 'signed', 'performing'].includes(props.contract?.status ?? ''),
);
async function saveDeliveryDate(itemId: number) {
  if (!props.contract || savingDeliveryDate.value !== null) return;
  const reason = deliveryReasons.value[itemId]?.trim();
  if (!reason) {
    ElMessage.warning('请填写交货日期的录入或调整原因');
    return;
  }
  savingDeliveryDate.value = itemId;
  try {
    const updated = await updateContractItemDeliveryDate(props.contract.id, itemId, {
      requiredDeliveryDate: deliveryDates.value[itemId] || null,
      reason,
      rowVersion: props.contract.rowVersion,
    });
    emit('delivery-date-updated', updated);
    deliveryReasons.value[itemId] = '';
    ElMessage.success('交货日期已保存');
    await queryClient.invalidateQueries({ queryKey: ['contracts'] });
  } catch (error) {
    ElMessage.error(formatApiError(error, '交货日期保存失败，请刷新合同后重试'));
  } finally {
    savingDeliveryDate.value = null;
  }
}

// ==================== 草稿编辑模式逻辑 ====================
const productPickerOpen = ref(false);
const productPickerRow = ref(0);
const pickerAddsRow = ref(false);
const quickProductOpen = ref(false);

function productLineTotalYuan(row: ProductRow): string {
  const unitPriceCents = Math.round(Number(row.unitPriceYuan || 0) * 100);
  const quantity = row.quantity > 0 ? row.quantity : 1;
  const totalCents = unitPriceCents * quantity;
  return Number.isSafeInteger(totalCents) ? yuan(totalCents) : '—';
}

/** 新增明细行只能从产品库选：不再接受手打品牌型号。 */
function openProductPickerForNewRow() {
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
  pickerAddsRow.value = true;
  openProductPicker(next.length - 1);
}

function removeProductRow(index: number) {
  const next = [...props.modelValue];
  next.splice(index, 1);
  emit('update:modelValue', next);
}

/** 取消选择时丢掉刚新增、还没选产品的空行。 */
function onProductPickerClosed() {
  const index = productPickerRow.value;
  const row = props.modelValue[index];
  if (pickerAddsRow.value && row && row.productId === null) {
    removeProductRow(index);
  }
}

function openProductPicker(index: number) {
  pickerAddsRow.value = false;
  productPickerRow.value = index;
  productPickerOpen.value = true;
}

function pickProduct(product: ProductPublic) {
  const row = props.modelValue[productPickerRow.value];
  if (!row) return;
  row.productId = product.id;
  row.brandSnapshot = product.brand;
  row.modelSnapshot = product.model;
  row.description = [product.name, product.specification].filter(Boolean).join(' · ');
  productPickerOpen.value = false;
}

function onProductCreated(product: ProductPublic) {
  pickProduct(product);
}

// ==================== 已签合同：补挂产品 ====================
const linkOpen = ref(false);
const linkTarget = ref<MergedProductItem | null>(null);
const linkQuickOpen = ref(false);
const linking = ref(false);

const canLinkProduct = computed(
  () =>
    props.canEditContract &&
    !props.contract?.archivedAt &&
    ['signed', 'performing'].includes(props.contract?.status ?? ''),
);

function openLinkProduct(item: MergedProductItem) {
  linkTarget.value = item;
  linkOpen.value = true;
}

async function confirmLinkProduct(product: ProductPublic) {
  const contract = props.contract;
  const item = linkTarget.value;
  if (!contract || !item || linking.value) return;
  linking.value = true;
  try {
    const updated = await linkContractItemProduct(
      contract.id,
      item.contractItemId,
      product.id,
      contract.rowVersion,
    );
    linkOpen.value = false;
    ElMessage.success('产品已补挂，这一行现在可以锁定现货、登记发货');
    emit('linked', updated);
  } catch (error) {
    ElMessage.error(formatApiError(error, '补挂产品失败'));
  } finally {
    linking.value = false;
  }
}

function onLinkPick(product: ProductPublic) {
  void confirmLinkProduct(product);
}

// ==================== 签署执行模式逻辑（表格排版与序列号一体化） ====================
const isDraft = computed(() => !props.contract || props.contract.status === 'draft');
const executionLoading = ref(false);
const assetItems = ref<LocalAssetItem[]>([]);
const deliveryOptions = ref<DeliveryContractOption[]>([]);

async function loadExecutionData() {
  if (isDraft.value || !props.contract) {
    assetItems.value = [];
    deliveryOptions.value = [];
    emit('update:assetCount', 0);
    return;
  }

  executionLoading.value = true;
  try {
    const contractId = props.contract.id;
    const [assetRes, deliveryRes] = await Promise.all([
      props.canViewAsset
        ? listAssets({ contractId, pageSize: 100 })
        : Promise.resolve({ items: [] }),
      getDeliveryOptions(contractId).catch(() => [] as DeliveryContractOption[]),
    ]);
    deliveryOptions.value = deliveryRes;

    if (props.canViewAsset) {
      assetItems.value = assetRes.items.map((asset) => ({
        id: asset.id,
        contractItemId: asset.contractItemId,
        brand: asset.brand,
        model: asset.model,
        serialNo: asset.serialNo ?? '',
        initialSerialNo: asset.serialNo ?? '',
        deliveryDate: asset.deliveryDate ?? null,
        rowVersion: asset.rowVersion,
        saving: false,
      }));
      emit('update:assetCount', assetRes.items.length);
    } else {
      assetItems.value = [];
      emit('update:assetCount', 0);
    }
  } catch (err: any) {
    ElMessage.error(formatApiError(err, '加载设备序列号数据失败'));
  } finally {
    executionLoading.value = false;
  }
}

export interface MergedProductItem {
  contractItemId: number;
  seqNo: number;
  productId: number | null;
  brand: string;
  model: string;
  description: string;
  quantity: number;
  lockedQuantity: number;
  shippedQuantity: number;
  remainingQuantity: number;
  unitPriceCents: number;
  totalCents: number;
  createsCustomerAsset: boolean;
  assets: LocalAssetItem[];
}

const mergedProductItems = computed<MergedProductItem[]>(() => {
  if (isDraft.value || !props.contract) return [];

  const items = props.contract.items || [];
  return items.map((item: ContractDetail['items'][number]) => {
    const assets = assetItems.value.filter((a) => a.contractItemId === item.id);
    const shippedQuantity = item.shippedQuantity ?? 0;
    const remainingQuantity =
      item.remainingQuantity ?? Math.max(0, item.quantity - shippedQuantity);
    return {
      contractItemId: item.id,
      seqNo: item.seqNo,
      productId: item.productId,
      brand: item.brandSnapshot,
      model: item.modelSnapshot,
      description: item.description,
      quantity: item.quantity,
      lockedQuantity: item.lockedQuantity ?? 0,
      shippedQuantity,
      remainingQuantity,
      unitPriceCents: item.unitPriceCents,
      totalCents: item.amountCents,
      createsCustomerAsset: Boolean(item.createsCustomerAsset),
      assets,
    };
  });
});

function formatMoneyClean(cents: number): string {
  return yuan(cents, { minimumFractionDigits: cents % 100 === 0 ? 0 : 2 });
}

function hasAnyChangedSerials(item: MergedProductItem): boolean {
  return item.assets.some((a) => cleanSerial(a.serialNo) !== cleanSerial(a.initialSerialNo));
}

function getDeliveryOption(contractItemId: number): DeliveryContractOption | undefined {
  return deliveryOptions.value.find((opt) => opt.contractItemId === contractItemId);
}

interface CandidateOption {
  serialNo: string;
  label: string;
  disabled: boolean;
}

function getCandidateOptions(
  item: MergedProductItem,
  currentAsset: LocalAssetItem,
): CandidateOption[] {
  const opt = getDeliveryOption(item.contractItemId);
  const options: CandidateOption[] = [];
  const seen = new Set<string>();

  if (opt && opt.assets) {
    for (const a of opt.assets) {
      const sn = cleanSerial(a.serialNo);
      if (!sn || seen.has(sn)) continue;
      seen.add(sn);
      const usedByOther = item.assets.some(
        (other) => other.id !== currentAsset.id && cleanSerial(other.serialNo) === sn,
      );
      const statusTag = a.isLocked ? ' · 已锁定' : a.inventoryItemId ? ' · 在库' : '';
      const dateTag = a.inboundDate ? ` (入库: ${a.inboundDate})` : '';
      const label = `${sn}${dateTag}${statusTag}${usedByOther ? ' (已被其他台占用)' : ''}`;
      options.push({
        serialNo: sn,
        label,
        disabled: usedByOther,
      });
    }
  }

  const currentSn = cleanSerial(currentAsset.serialNo);
  if (currentSn && !seen.has(currentSn)) {
    options.unshift({
      serialNo: currentSn,
      label: `${currentSn} (已填)`,
      disabled: false,
    });
  }

  return options;
}

function canApplyFifo(item: MergedProductItem): boolean {
  const opt = getDeliveryOption(item.contractItemId);
  if (!opt || !opt.assets || opt.assets.length === 0) return false;
  const unshippedAssets = item.assets.filter((a) => !a.deliveryDate);
  return unshippedAssets.length > 0;
}

function applyFifoToItem(item: MergedProductItem) {
  const opt = getDeliveryOption(item.contractItemId);
  if (!opt || !opt.assets || opt.assets.length === 0) {
    ElMessage.warning('当前产品暂无可用的在库设备序列号');
    return;
  }

  const candidateSerials: string[] = [];
  for (const a of opt.assets) {
    const sn = cleanSerial(a.serialNo);
    if (sn && !candidateSerials.includes(sn)) {
      candidateSerials.push(sn);
    }
  }

  if (candidateSerials.length === 0) {
    ElMessage.warning('暂无可用的设备序列号');
    return;
  }

  let candIdx = 0;
  let filledCount = 0;
  for (const asset of item.assets) {
    if (asset.deliveryDate) continue;
    if (candIdx < candidateSerials.length) {
      asset.serialNo = candidateSerials[candIdx]!;
      candIdx += 1;
      filledCount += 1;
    }
  }

  if (filledCount > 0) {
    ElMessage.info(`已按先进先出(FIFO)填入 ${filledCount} 台序列号，请核对后点击保存`);
  } else {
    ElMessage.warning('未找到可填入的序列号');
  }
}

async function saveSingleAssetSerial(asset: LocalAssetItem) {
  if (!props.canEditAsset) return;
  asset.saving = true;
  try {
    const updated = await patchAsset(asset.id, {
      serialNo: cleanSerial(asset.serialNo) || null,
      rowVersion: asset.rowVersion,
    });
    asset.rowVersion = updated.rowVersion;
    asset.serialNo = updated.serialNo ?? '';
    asset.initialSerialNo = updated.serialNo ?? '';
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['assets'] }),
      queryClient.invalidateQueries({ queryKey: ['inventory'] }),
      queryClient.invalidateQueries({ queryKey: ['contracts'] }),
    ]);
    if (props.contract?.id) {
      getDeliveryOptions(props.contract.id)
        .then((opts) => {
          deliveryOptions.value = opts;
        })
        .catch((error) => {
          ElMessage.warning(formatApiError(error, '发货选项刷新失败，请重新进入页面后重试'));
        });
    }
    ElMessage.success('序列号已保存');
  } catch (error) {
    ElMessage.error(formatApiError(error, '保存序列号失败'));
  } finally {
    asset.saving = false;
  }
}

async function saveProductRowSerials(item: MergedProductItem) {
  if (!props.canEditAsset) return;
  const changed = item.assets.filter(
    (a) => cleanSerial(a.serialNo) !== cleanSerial(a.initialSerialNo),
  );
  if (changed.length === 0) {
    ElMessage.info('序列号没有改动');
    return;
  }

  for (const asset of changed) {
    await saveSingleAssetSerial(asset);
  }
}

watch(
  () => [props.contract?.id, props.contract?.status, props.contract?.rowVersion],
  () => {
    loadExecutionData();
  },
  { immediate: true },
);
</script>

<template>
  <section id="contract-products" class="detail-panel">
    <!-- 面板标头 -->
    <div class="panel-heading">
      <div>
        <span class="panel-heading__icon"><Tickets /></span>
        <h2>产品明细</h2>
      </div>
      <div class="panel-heading__meta">
        <span class="panel-heading__note"
          >共 {{ isDraft ? modelValue.length : mergedProductItems.length }} 项</span
        >
        <el-button
          v-if="!isDraft"
          size="small"
          link
          type="primary"
          :icon="Refresh"
          :loading="executionLoading"
          @click="loadExecutionData"
        >
          刷新
        </el-button>
      </div>
    </div>

    <!-- 1. 草稿编辑期：标准表格编辑 -->
    <template v-if="isDraft">
      <el-table :data="modelValue" size="small" class="detail-table">
        <el-table-column label="品牌" width="100">
          <template #default="{ row }">{{ row.brandSnapshot || '—' }}</template>
        </el-table-column>
        <el-table-column label="型号" width="100">
          <template #default="{ row }">{{ row.modelSnapshot || '—' }}</template>
        </el-table-column>
        <el-table-column label="产品名称" min-width="120">
          <template #default="{ row }">
            <span v-if="row.productId">{{ row.description }}</span>
            <span v-else class="empty-copy">尚未从产品库选择</span>
          </template>
        </el-table-column>
        <el-table-column label="数量" width="70">
          <template #default="{ row }">
            <el-input v-if="isEditable" v-model.number="row.quantity" size="small" type="number" />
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
        <el-table-column v-if="isEditable" label="" width="160">
          <template #default="{ row, $index }">
            <el-button size="small" link type="primary" @click="openProductPicker($index)">
              {{ row.productId ? '更换产品' : '选择产品' }}
            </el-button>
            <el-button size="small" link type="danger" @click="removeProductRow($index)">
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="isEditable" class="panel-actions">
        <el-button size="small" @click="openProductPickerForNewRow">从产品库添加产品</el-button>
      </div>
      <p v-else-if="modelValue.length === 0" class="empty-copy">暂无产品明细</p>
    </template>

    <!-- 2. 签署执行期：标准明细表格列，产品行下方直接嵌入序列号 -->
    <template v-else>
      <div v-loading="executionLoading" class="product-table-wrapper">
        <table v-if="mergedProductItems.length" class="product-exec-table">
          <thead>
            <tr>
              <th class="col-brand">品牌</th>
              <th class="col-model">型号</th>
              <th class="col-desc">产品名称</th>
              <th class="col-qty">数量</th>
              <th class="col-locked">已锁</th>
              <th class="col-shipped">已发</th>
              <th class="col-remaining">待发</th>
              <th v-if="canViewAmount" class="col-price">成交单价（元）</th>
              <th v-if="canViewAmount" class="col-total">成交总价（元）</th>
            </tr>
          </thead>
          <tbody
            v-for="(item, idx) in mergedProductItems"
            :key="item.contractItemId"
            class="product-group"
            :class="{ 'product-group--divided': idx > 0 }"
          >
            <!-- 对应标准表格行 -->
            <tr
              class="product-main-row"
              :class="{
                'product-main-row--has-subrow': canViewAsset && item.createsCustomerAsset,
              }"
            >
              <td class="col-brand">{{ item.brand }}</td>
              <td class="col-model">
                <span>{{ item.model }}</span>
                <span v-if="item.productId === null" class="unlinked-hint">未挂产品</span>
                <el-button
                  v-if="canLinkProduct && item.productId === null"
                  link
                  type="primary"
                  size="small"
                  @click="openLinkProduct(item)"
                  >补挂产品</el-button
                >
              </td>
              <td class="col-desc">{{ item.description }}</td>
              <td class="col-qty">{{ item.quantity }}</td>
              <td class="col-locked">
                <el-tag v-if="item.lockedQuantity" size="small" type="success">
                  {{ item.lockedQuantity }}
                </el-tag>
                <span v-else class="text-muted">0</span>
              </td>
              <td class="col-shipped">{{ item.shippedQuantity }}</td>
              <td class="col-remaining">{{ item.remainingQuantity }}</td>
              <td v-if="canViewAmount" class="col-price">
                {{ formatMoneyClean(item.unitPriceCents) }}
              </td>
              <td v-if="canViewAmount" class="col-total">
                {{ formatMoneyClean(item.totalCents) }}
              </td>
            </tr>

            <!-- 紧跟在产品行下方的设备序列号维护行：仅针对需要生成设备台账的仪器产品 -->
            <tr v-if="canViewAsset && item.createsCustomerAsset" class="product-serial-row">
              <td :colspan="canViewAmount ? 9 : 7" class="serial-cell">
                <div class="serial-wrapper">
                  <!-- 单台设备（数量 = 1）：直接在下方加一行序列号 -->
                  <template v-if="item.assets.length === 1">
                    <div v-for="asset in item.assets" :key="asset.id" class="serial-single-line">
                      <span class="serial-lbl">设备序列号</span>
                      <div class="serial-input-box">
                        <template v-if="asset.deliveryDate">
                          <span class="asset-static-text">{{
                            cleanSerial(asset.serialNo) || '—'
                          }}</span>
                          <el-tag size="small" type="info" class="serial-status-tag">已发货</el-tag>
                        </template>
                        <template v-else-if="canEditAsset">
                          <el-select
                            v-model="asset.serialNo"
                            size="small"
                            filterable
                            allow-create
                            default-first-option
                            clearable
                            :value-on-clear="''"
                            placeholder="选择或填写序列号"
                            class="serial-select"
                            @clear="asset.serialNo = ''"
                          >
                            <el-option
                              v-for="cand in getCandidateOptions(item, asset)"
                              :key="cand.serialNo"
                              :label="cand.label"
                              :value="cand.serialNo"
                              :disabled="cand.disabled"
                            />
                          </el-select>
                        </template>
                        <span v-else class="asset-static-text">
                          {{ cleanSerial(asset.serialNo) || '未填写' }}
                        </span>
                      </div>
                      <el-button
                        v-if="canEditAsset && !asset.deliveryDate && canApplyFifo(item)"
                        size="small"
                        link
                        type="primary"
                        @click="applyFifoToItem(item)"
                      >
                        FIFO推荐
                      </el-button>
                      <el-button
                        v-if="canEditAsset && !asset.deliveryDate"
                        size="small"
                        type="primary"
                        plain
                        :loading="asset.saving"
                        :disabled="
                          cleanSerial(asset.serialNo) === cleanSerial(asset.initialSerialNo)
                        "
                        @click="saveSingleAssetSerial(asset)"
                      >
                        保存
                      </el-button>
                    </div>
                  </template>

                  <!-- 同种产品，多个数量（数量 > 1）：在下方依次多加填序列号的位置 -->
                  <template v-else-if="item.assets.length > 1">
                    <div class="serial-multi-container">
                      <div class="serial-multi-header">
                        <span class="serial-lbl">设备序列号（共 {{ item.assets.length }} 台）</span>
                        <div class="serial-multi-actions">
                          <el-button
                            v-if="canEditAsset && canApplyFifo(item)"
                            size="small"
                            link
                            type="primary"
                            @click="applyFifoToItem(item)"
                          >
                            先进先出(FIFO)填入
                          </el-button>
                          <el-button
                            v-if="canEditAsset"
                            size="small"
                            link
                            type="primary"
                            :disabled="!hasAnyChangedSerials(item)"
                            @click="saveProductRowSerials(item)"
                          >
                            保存全部序列号
                          </el-button>
                        </div>
                      </div>
                      <div class="serial-multi-list">
                        <div
                          v-for="(asset, aIdx) in item.assets"
                          :key="asset.id"
                          class="serial-multi-item"
                        >
                          <span class="asset-index">#{{ aIdx + 1 }}</span>
                          <div class="serial-input-box">
                            <template v-if="asset.deliveryDate">
                              <span class="asset-static-text">{{
                                cleanSerial(asset.serialNo) || '—'
                              }}</span>
                              <el-tag size="small" type="info" class="serial-status-tag"
                                >已发货</el-tag
                              >
                            </template>
                            <template v-else-if="canEditAsset">
                              <el-select
                                v-model="asset.serialNo"
                                size="small"
                                filterable
                                allow-create
                                default-first-option
                                clearable
                                :value-on-clear="''"
                                :placeholder="`选择或填写第 ${aIdx + 1} 台序列号`"
                                class="serial-select"
                                @clear="asset.serialNo = ''"
                              >
                                <el-option
                                  v-for="cand in getCandidateOptions(item, asset)"
                                  :key="cand.serialNo"
                                  :label="cand.label"
                                  :value="cand.serialNo"
                                  :disabled="cand.disabled"
                                />
                              </el-select>
                            </template>
                            <span v-else class="asset-static-text">
                              {{ cleanSerial(asset.serialNo) || '未填写' }}
                            </span>
                          </div>
                          <el-button
                            v-if="canEditAsset && !asset.deliveryDate"
                            size="small"
                            type="primary"
                            plain
                            :loading="asset.saving"
                            :disabled="
                              cleanSerial(asset.serialNo) === cleanSerial(asset.initialSerialNo)
                            "
                            @click="saveSingleAssetSerial(asset)"
                          >
                            保存
                          </el-button>
                        </div>
                      </div>
                    </div>
                  </template>

                  <!-- 尚未生成设备占位提示 -->
                  <div v-else class="serial-empty-text">
                    <span class="serial-empty-dot">·</span>
                    <span>签署后尚未生成设备台账，请确认已填写实际使用者</span>
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="empty-copy">暂无合同产品明细</p>
      </div>
    </template>

    <template v-if="contract?.items.length">
      <h3>约定交货日期</h3>
      <p class="empty-copy">
        按合同产品明细记录。空白表示尚未填写，不能判断是否逾期；调整日期需写明原因并保留记录。
      </p>
      <el-table :data="contract.items" size="small" class="detail-table">
        <el-table-column label="产品" min-width="170"
          ><template #default="{ row }"
            >{{ row.brandSnapshot }} / {{ row.modelSnapshot }}</template
          ></el-table-column
        >
        <el-table-column label="约定交货日" min-width="180">
          <template #default="{ row }">
            <el-date-picker
              v-if="canEditDeliveryDate"
              v-model="deliveryDates[row.id]"
              type="date"
              value-format="YYYY-MM-DD"
              placeholder="未填写"
              clearable
              :disabled="savingDeliveryDate !== null"
            />
            <span v-else>{{ row.requiredDeliveryDate || '未填写' }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="canEditDeliveryDate" label="录入/调整原因" min-width="200"
          ><template #default="{ row }"
            ><el-input
              v-model="deliveryReasons[row.id]"
              maxlength="500"
              placeholder="按合同或双方确认的交期填写"
              :disabled="savingDeliveryDate !== null" /></template
        ></el-table-column>
        <el-table-column v-if="canEditDeliveryDate" label="" width="90"
          ><template #default="{ row }"
            ><el-button
              type="primary"
              size="small"
              :loading="savingDeliveryDate === row.id"
              :disabled="
                savingDeliveryDate !== null ||
                (deliveryDates[row.id] || null) === row.requiredDeliveryDate
              "
              @click="saveDeliveryDate(row.id)"
              >保存</el-button
            ></template
          ></el-table-column
        >
      </el-table>
    </template>

    <!-- 从产品库选弹窗 -->
    <el-dialog
      v-model="productPickerOpen"
      title="从产品库选择"
      width="520px"
      append-to-body
      @close="onProductPickerClosed"
    >
      <ProductPicker @selected="pickProduct" />
      <el-button class="mt" link type="primary" @click="quickProductOpen = true">
        找不到？新建产品
      </el-button>
    </el-dialog>

    <ProductQuickCreateDialog
      v-model="quickProductOpen"
      context="合同产品"
      @created="onProductCreated"
    />

    <!-- 已签合同：补挂产品 -->
    <el-dialog v-model="linkOpen" title="补挂产品" width="520px" append-to-body>
      <p class="link-hint">
        补挂只建立产品关联，不会改动这一行的数量、单价与金额。所选产品需要已配置库存管理方式。
      </p>
      <ProductPicker @selected="onLinkPick" />
      <el-button class="mt" link type="primary" @click="linkQuickOpen = true">
        找不到？新建产品
      </el-button>
    </el-dialog>

    <ProductQuickCreateDialog v-model="linkQuickOpen" context="补挂产品" @created="onLinkPick" />
  </section>
</template>

<style scoped>
@import './contract-detail-shared.css';

.panel-heading__meta {
  display: flex;
  align-items: center;
  gap: 10px;
}

.panel-heading__note {
  color: var(--rd-muted);
  font-size: 12px;
}

.mt {
  margin-top: 8px;
}

.unlinked-hint {
  margin-left: 6px;
  color: #b45309;
  font-size: 12px;
}

.link-hint {
  margin: 0 0 10px;
  color: var(--rd-muted);
  font-size: 12px;
  line-height: 1.6;
}

.product-table-wrapper {
  overflow-x: auto;
  background: #ffffff;
}

.product-exec-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  color: var(--rd-ink);
}

.product-exec-table th {
  background: #fbfcfe;
  color: var(--rd-muted);
  font-size: 12px;
  font-weight: 600;
  padding: 8px 12px;
  text-align: left;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
  white-space: nowrap;
}

.product-exec-table th.col-total {
  text-align: right;
}

.product-exec-table td {
  padding: 10px 12px;
  vertical-align: middle;
}

.product-main-row td {
  color: var(--rd-ink);
  border-bottom: none;
  padding: 10px 12px;
}

.product-main-row--has-subrow td {
  padding-bottom: 4px;
}

.product-main-row .col-total {
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}

.product-main-row .col-price,
.product-main-row .col-qty,
.product-main-row .col-locked,
.product-main-row .col-shipped,
.product-main-row .col-remaining {
  font-variant-numeric: tabular-nums;
}

/* 多个不同产品之间清晰分隔：1px 浅灰色标准线 */
.product-group--divided .product-main-row td {
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
  padding-top: 12px;
}

/* 序列号从属行：底色透明，轻量靠左呈现，不再整行刷灰底 */
.product-serial-row td.serial-cell {
  background: transparent;
  padding: 2px 12px 12px 12px;
  border-bottom: none;
}

.serial-wrapper {
  padding-left: 0;
}

/* 单台设备紧凑小胶囊容器 */
.serial-single-line {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 10px;
  background: #f8fafc;
  border: 1px solid color-mix(in srgb, var(--rd-line) 65%, #fff);
  border-radius: 6px;
  min-height: 32px;
}

.serial-lbl {
  font-size: 12px;
  font-weight: 600;
  color: #64748b;
  flex-shrink: 0;
}

.serial-input-box {
  width: 290px;
}

.serial-select {
  width: 100%;
}

.serial-status-tag {
  margin-left: 6px;
}

.asset-static-text {
  font-size: 13px;
  color: #1e293b;
  font-family: monospace;
}

.sn-quick-fill {
  font-size: 12px;
  color: #64748b;
}

.sn-quick-fill code {
  font-family: monospace;
  color: #2563eb;
  font-weight: 600;
}

/* 多台设备紧凑卡片 */
.serial-multi-container {
  display: inline-flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 12px;
  background: #f8fafc;
  border: 1px solid color-mix(in srgb, var(--rd-line) 65%, #fff);
  border-radius: 6px;
}

.serial-multi-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.serial-multi-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.serial-multi-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.serial-multi-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.asset-index {
  font-size: 12px;
  font-weight: 600;
  color: #64748b;
  min-width: 22px;
}

.serial-empty-text {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 2px 0;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.5;
}

.serial-empty-dot {
  color: #cbd5e1;
  font-size: 14px;
  line-height: 1;
}
</style>
