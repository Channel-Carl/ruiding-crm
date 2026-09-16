<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Refresh, Tickets } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { useQueryClient } from '@tanstack/vue-query';
import type { ContractItemSupplyOverview } from '../../../api/allocation';
import { getContractSupplyOverview } from '../../../api/allocation';
import type { AssetPublic, ProductPublic } from '@ruiding/shared';
import type { ContractDetail } from '../../../api/contract';
import { linkContractItemProduct } from '../../../api/contract';
import { listProducts } from '../../../api/catalog';
import { listAssets, patchAsset } from '../../../api/asset';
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
  serialNo: string;
  initialSerialNo: string;
  rowVersion: number;
  saving: boolean;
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
  (e: 'linked'): void;
}>();

const queryClient = useQueryClient();

// ==================== 草稿编辑模式逻辑 ====================
const productPickerOpen = ref(false);
const productPickerRow = ref(0);
const pickerAddsRow = ref(false);
const productSearchQ = ref('');
const productHits = ref<ProductPublic[]>([]);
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

async function searchProducts() {
  if (!productSearchQ.value.trim()) {
    productHits.value = [];
    return;
  }
  const data = await listProducts({ q: productSearchQ.value, pageSize: 10 });
  productHits.value = data.items;
}

function openProductPicker(index: number) {
  pickerAddsRow.value = false;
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

// ==================== 已签合同：补挂产品 ====================
const linkOpen = ref(false);
const linkTarget = ref<MergedProductItem | null>(null);
const linkSearchQ = ref('');
const linkHits = ref<ProductPublic[]>([]);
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
  linkSearchQ.value = '';
  linkHits.value = [];
  linkOpen.value = true;
}

async function searchLinkProducts() {
  if (!linkSearchQ.value.trim()) {
    linkHits.value = [];
    return;
  }
  const data = await listProducts({ q: linkSearchQ.value, pageSize: 10 });
  linkHits.value = data.items;
}

async function confirmLinkProduct(product: ProductPublic) {
  const contract = props.contract;
  const item = linkTarget.value;
  if (!contract || !item || linking.value) return;
  linking.value = true;
  try {
    await linkContractItemProduct(
      contract.id,
      item.contractItemId,
      product.id,
      contract.rowVersion,
    );
    linkOpen.value = false;
    ElMessage.success('产品已补挂，这一行现在可以锁定现货、登记发货');
    emit('linked');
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
const supplyItems = ref<ContractItemSupplyOverview[]>([]);
const assetItems = ref<LocalAssetItem[]>([]);

async function loadExecutionData() {
  if (isDraft.value || !props.contract) {
    supplyItems.value = [];
    assetItems.value = [];
    emit('update:assetCount', 0);
    return;
  }

  executionLoading.value = true;
  try {
    const contractId = props.contract.id;
    const promises: [
      Promise<ContractItemSupplyOverview[]>,
      Promise<{ items: AssetPublic[] } | null>,
    ] = [
      getContractSupplyOverview(contractId).catch(() => []),
      props.canViewAsset ? listAssets({ contractId, pageSize: 100 }) : Promise.resolve(null),
    ];

    const [supplyRes, assetRes] = await Promise.all(promises);
    supplyItems.value = supplyRes;

    if (assetRes) {
      assetItems.value = assetRes.items.map((asset) => ({
        id: asset.id,
        contractItemId: asset.contractItemId,
        brand: asset.brand,
        model: asset.model,
        serialNo: asset.serialNo ?? '',
        initialSerialNo: asset.serialNo ?? '',
        rowVersion: asset.rowVersion,
        saving: false,
      }));
      emit('update:assetCount', assetRes.items.length);
    } else {
      assetItems.value = [];
      emit('update:assetCount', 0);
    }
  } catch (err: any) {
    ElMessage.error(formatApiError(err, '加载设备序列号失败'));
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
  unitPriceCents: number;
  totalCents: number;
  createsCustomerAsset: boolean;
  supply: ContractItemSupplyOverview | null;
  assets: LocalAssetItem[];
}

const mergedProductItems = computed<MergedProductItem[]>(() => {
  if (isDraft.value || !props.contract) return [];

  const items = props.contract.items || [];
  return items.map((item: ContractDetail['items'][number]) => {
    const supply = supplyItems.value.find((s) => s.contractItemId === item.id) || null;
    const assets = assetItems.value.filter((a) => a.contractItemId === item.id);
    return {
      contractItemId: item.id,
      seqNo: item.seqNo,
      productId: item.productId,
      brand: item.brandSnapshot,
      model: item.modelSnapshot,
      description: item.description,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      totalCents: item.amountCents,
      createsCustomerAsset: Boolean(item.createsCustomerAsset),
      supply,
      assets,
    };
  });
});

function formatMoneyClean(cents: number): string {
  const val = cents / 100;
  return Number.isInteger(val)
    ? val.toLocaleString('zh-CN')
    : val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function hasAnyChangedSerials(item: MergedProductItem): boolean {
  return item.assets.some((a) => a.serialNo.trim() !== a.initialSerialNo.trim());
}

async function saveSingleAssetSerial(asset: LocalAssetItem) {
  if (!props.canEditAsset) return;
  asset.saving = true;
  try {
    const updated = await patchAsset(asset.id, {
      serialNo: asset.serialNo.trim() || null,
      rowVersion: asset.rowVersion,
    });
    asset.rowVersion = updated.rowVersion;
    asset.serialNo = updated.serialNo ?? '';
    asset.initialSerialNo = updated.serialNo ?? '';
    await queryClient.invalidateQueries({ queryKey: ['assets'] });
    ElMessage.success('序列号已保存');
  } catch (error) {
    ElMessage.error(formatApiError(error, '保存序列号失败'));
  } finally {
    asset.saving = false;
  }
}

async function saveProductRowSerials(item: MergedProductItem) {
  if (!props.canEditAsset) return;
  const changed = item.assets.filter((a) => a.serialNo.trim() !== a.initialSerialNo.trim());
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

defineExpose({
  refresh: loadExecutionData,
});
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
                'product-main-row--has-subrow':
                  canViewAsset && (item.assets.length > 0 || item.createsCustomerAsset),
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
              <td v-if="canViewAmount" class="col-price">
                {{ formatMoneyClean(item.unitPriceCents) }}
              </td>
              <td v-if="canViewAmount" class="col-total">
                {{ formatMoneyClean(item.totalCents) }}
              </td>
            </tr>

            <!-- 紧跟在产品行下方的设备序列号维护行：仅针对有设备台账或需要生成设备台账的仪器产品 -->
            <tr
              v-if="canViewAsset && (item.assets.length > 0 || item.createsCustomerAsset)"
              class="product-serial-row"
            >
              <td :colspan="canViewAmount ? 6 : 4" class="serial-cell">
                <div class="serial-wrapper">
                  <!-- 单台设备（数量 = 1）：直接在下方加一行序列号 -->
                  <template v-if="item.assets.length === 1">
                    <div v-for="asset in item.assets" :key="asset.id" class="serial-single-line">
                      <span class="serial-lbl">设备序列号</span>
                      <div class="serial-input-box">
                        <el-input
                          v-if="canEditAsset"
                          v-model="asset.serialNo"
                          size="small"
                          placeholder="填写序列号"
                          clearable
                          @keyup.enter="saveSingleAssetSerial(asset)"
                        />
                        <span v-else class="asset-static-text">
                          {{ asset.serialNo.trim() || '未填写' }}
                        </span>
                      </div>
                      <el-button
                        v-if="canEditAsset"
                        size="small"
                        type="primary"
                        plain
                        :loading="asset.saving"
                        :disabled="asset.serialNo.trim() === asset.initialSerialNo.trim()"
                        @click="saveSingleAssetSerial(asset)"
                      >
                        保存
                      </el-button>

                      <!-- 若已有锁定的现货序列号且尚未填入，提供一键填入快捷操作 -->
                      <span
                        v-if="
                          canEditAsset &&
                          !asset.serialNo.trim() &&
                          item.supply?.allocations?.[0]?.serialNo
                        "
                        class="sn-quick-fill"
                      >
                        （在库现货: <code>{{ item.supply?.allocations?.[0]?.serialNo }}</code>
                        <el-button
                          link
                          type="primary"
                          size="small"
                          @click="
                            item.supply?.allocations?.[0]?.serialNo &&
                            (asset.serialNo = item.supply.allocations[0].serialNo)
                          "
                          >一键填入</el-button
                        >）
                      </span>
                    </div>
                  </template>

                  <!-- 同种产品，多个数量（数量 > 1）：在下方依次多加填序列号的位置 -->
                  <template v-else-if="item.assets.length > 1">
                    <div class="serial-multi-container">
                      <div class="serial-multi-header">
                        <span class="serial-lbl">设备序列号（共 {{ item.assets.length }} 台）</span>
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
                      <div class="serial-multi-list">
                        <div
                          v-for="(asset, aIdx) in item.assets"
                          :key="asset.id"
                          class="serial-multi-item"
                        >
                          <span class="asset-index">#{{ aIdx + 1 }}</span>
                          <div class="serial-input-box">
                            <el-input
                              v-if="canEditAsset"
                              v-model="asset.serialNo"
                              size="small"
                              :placeholder="`填写第 ${aIdx + 1} 台序列号`"
                              clearable
                              @keyup.enter="saveSingleAssetSerial(asset)"
                            />
                            <span v-else class="asset-static-text">
                              {{ asset.serialNo.trim() || '未填写' }}
                            </span>
                          </div>
                          <el-button
                            v-if="canEditAsset"
                            size="small"
                            type="primary"
                            plain
                            :loading="asset.saving"
                            :disabled="asset.serialNo.trim() === asset.initialSerialNo.trim()"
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

    <!-- 从产品库选弹窗 -->
    <el-dialog
      v-model="productPickerOpen"
      title="从产品库选择"
      width="520px"
      append-to-body
      @close="onProductPickerClosed"
    >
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

    <!-- 已签合同：补挂产品 -->
    <el-dialog v-model="linkOpen" title="补挂产品" width="520px" append-to-body>
      <p class="link-hint">
        补挂只建立产品关联，不会改动这一行的数量、单价与金额。所选产品需要已配置库存管理方式。
      </p>
      <el-input
        v-model="linkSearchQ"
        placeholder="搜索品牌/型号/名称"
        @input="searchLinkProducts"
      />
      <el-table :data="linkHits" size="small" class="mt" max-height="240" @row-click="onLinkPick">
        <el-table-column prop="brand" label="品牌" width="90" />
        <el-table-column prop="model" label="型号" width="90" />
        <el-table-column prop="name" label="名称" />
      </el-table>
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
.product-main-row .col-qty {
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
  width: 220px;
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
