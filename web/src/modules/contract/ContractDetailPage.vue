<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { ProductPublic, ReceiptPublic } from '@ruiding/shared';
import {
  CONTRACT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  labelOf,
} from '@ruiding/shared';
import {
  cancelContract,
  completeContract,
  createReceipt,
  getContract,
  listInstallments,
  listReceipts,
  patchContract,
  putItems,
  putOpportunities,
  putParties,
  putShipments,
  signContract,
  startPerformance,
  putInstallments,
} from '../../api/contract';
import { listProducts, createProduct } from '../../api/catalog';
import { searchOrgs, getOrg } from '../../api/organization';
import { listOpps, getOpp } from '../../api/opportunity';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('contract'));

const STATUS_LABELS = CONTRACT_STATUS_LABELS;
const METHOD_OPTIONS = Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => ({ value, label }));

type ProductRow = {
  seqNo: number;
  productId: number | null;
  brandSnapshot: string;
  modelSnapshot: string;
  description: string;
  quantity: number;
  unitPriceYuan: string;
};

const detail = ref<Awaited<ReturnType<typeof getContract>> | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const notFound = ref(false);

const editTitle = ref('');
const editAmountYuan = ref('');
const buyerOrgId = ref(0);
const buyerOrgLabel = ref('');
const linkedOpportunityId = ref<number | null>(null);
const linkedOpportunityLabel = ref('');
const productRows = ref<ProductRow[]>([]);
const warrantyStart = ref('');
const warrantyEnd = ref('');
const shipmentRows = ref<
  Array<{
    trackingNo: string;
    shippedAt: string;
    recipientAddress: string;
    recipientContact: string;
    remark: string;
  }>
>([]);

const receipts = ref<ReceiptPublic[]>([]);
const receiptDialogOpen = ref(false);
const receiptForm = ref({ receivedDate: '', amountYuan: '', method: 'bank_transfer' as string });

const productPickerOpen = ref(false);
const productPickerRow = ref(-1);
const productSearchQ = ref('');
const productHits = ref<ProductPublic[]>([]);
const quickProductOpen = ref(false);
const quickProduct = ref({ brand: '', model: '', name: '' });

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
}

function syncFromDetail() {
  if (!detail.value) return;
  editTitle.value = detail.value.title;
  editAmountYuan.value = detail.value.amountCents ? String(detail.value.amountCents / 100) : '';
  const buyer =
    detail.value.parties.find((p) => p.role === 'buyer') ??
    detail.value.parties.find((p) => p.role === 'end_user');
  buyerOrgId.value = buyer?.organizationUnitId ?? 0;
  buyerOrgLabel.value = buyer?.nameSnapshot ?? '';
  productRows.value = detail.value.items.map((item) => ({
    seqNo: item.seqNo,
    productId: item.productId,
    brandSnapshot: item.brandSnapshot,
    modelSnapshot: item.modelSnapshot,
    description: item.description,
    quantity: item.quantity,
    unitPriceYuan: item.unitPriceCents ? String(item.unitPriceCents / 100) : '',
  }));
  const firstItem = detail.value.items[0];
  warrantyStart.value = firstItem?.specifiedWarrantyStartDate ?? '';
  if (firstItem?.specifiedWarrantyStartDate && firstItem.warrantyMonths) {
    const start = new Date(firstItem.specifiedWarrantyStartDate);
    start.setMonth(start.getMonth() + firstItem.warrantyMonths);
    warrantyEnd.value = start.toISOString().slice(0, 10);
  } else {
    warrantyEnd.value = '';
  }
  shipmentRows.value = (detail.value.shipments ?? []).map((row) => ({
    trackingNo: row.trackingNo ?? '',
    shippedAt: row.shippedAt ?? '',
    recipientAddress: row.recipientAddress ?? '',
    recipientContact: row.recipientContact ?? '',
    remark: row.remark ?? '',
  }));
}

async function resolveLinkedOpportunity() {
  linkedOpportunityId.value = null;
  linkedOpportunityLabel.value = '';
  const oppId = detail.value?.opportunityIds[0];
  if (!oppId) return;
  try {
    const opp = await getOpp(oppId);
    linkedOpportunityId.value = opp.id;
    linkedOpportunityLabel.value = opp.title;
  } catch {
    /* optional */
  }
}

async function loadReceipts() {
  if (!detail.value) return;
  const feed = await listInstallments(detail.value.id);
  const all: ReceiptPublic[] = [];
  for (const inst of feed.items) {
    const batch = await listReceipts(inst.id);
    all.push(...batch.items.filter((r) => !r.voidedAt));
  }
  receipts.value = all;
}

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  try {
    detail.value = await getContract(Number(route.params.id));
    syncFromDetail();
    await resolveLinkedOpportunity();
    await loadReceipts();
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) notFound.value = true;
    else
      errorMessage.value =
        error instanceof ApiClientError ? error.envelope.error.message : '无法加载合同详情';
  } finally {
    loading.value = false;
  }
}

onMounted(load);

async function run(action: () => Promise<unknown>, successText: string) {
  try {
    await action();
    ElMessage.success(successText);
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

async function searchOrganization(query: string, cb: (items: Array<{ value: string; id: number }>) => void) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await searchOrgs({ q: query, limit: '10' });
    cb(data.items.map((item) => ({ value: item.path.join(' / '), id: item.id })));
  } catch {
    cb([]);
  }
}

function onPickBuyer(item: { id: number; value: string }) {
  buyerOrgId.value = item.id;
  buyerOrgLabel.value = item.value;
}

/** slice-06: link contracts directly to sales opportunities. */
async function searchOpportunity(query: string, cb: (items: Array<{ value: string; id: number }>) => void) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await listOpps({ q: query, pageSize: 10 });
    cb(data.items.map((item) => ({ value: item.title, id: item.id })));
  } catch {
    cb([]);
  }
}

function onPickOpportunity(item: { id: number; value: string }) {
  linkedOpportunityId.value = item.id;
  linkedOpportunityLabel.value = item.value;
}

function warrantyMonthsFromDates(): number {
  if (!warrantyStart.value || !warrantyEnd.value) return 0;
  const start = new Date(warrantyStart.value);
  const end = new Date(warrantyEnd.value);
  const months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  return Math.max(0, months);
}

async function onSaveBasics() {
  if (!detail.value) return;
  await run(async () => {
    let rowVersion = detail.value!.rowVersion;
    await patchContract(detail.value!.id, {
      title: editTitle.value.trim() || '未命名合同',
      amountCents: editAmountYuan.value.trim()
        ? Math.round(Number(editAmountYuan.value) * 100)
        : 0,
      rowVersion,
    });
    detail.value = await getContract(detail.value!.id);
    rowVersion = detail.value.rowVersion;

    if (buyerOrgId.value) {
      const org = await getOrg(buyerOrgId.value);
      const name = org.path[org.path.length - 1] ?? buyerOrgLabel.value;
      await putParties(
        detail.value.id,
        [
          { organizationUnitId: buyerOrgId.value, role: 'buyer', nameSnapshot: name },
          { organizationUnitId: buyerOrgId.value, role: 'end_user', nameSnapshot: name },
        ],
        rowVersion,
      );
      detail.value = await getContract(detail.value.id);
      rowVersion = detail.value.rowVersion;
    }

    if (linkedOpportunityId.value) {
      await putOpportunities(detail.value.id, [linkedOpportunityId.value], rowVersion);
      detail.value = await getContract(detail.value.id);
      rowVersion = detail.value.rowVersion;
    }

    const months = warrantyMonthsFromDates();
    const items = productRows.value
      .filter((row) => row.brandSnapshot.trim() && row.modelSnapshot.trim())
      .map((row, index) => {
        const unitCents = Math.round(Number(row.unitPriceYuan || 0) * 100);
        const qty = row.quantity > 0 ? row.quantity : 1;
        return {
          seqNo: index + 1,
          productId: row.productId,
          brandSnapshot: row.brandSnapshot.trim(),
          modelSnapshot: row.modelSnapshot.trim(),
          description: row.description.trim() || `${row.brandSnapshot} ${row.modelSnapshot}`,
          quantity: qty,
          unitPriceCents: unitCents,
          warrantyMonths: months,
          warrantyStartRule: warrantyStart.value ? ('specified' as const) : ('installation' as const),
          specifiedWarrantyStartDate: warrantyStart.value || null,
        };
      });
    if (items.length) {
      await putItems(detail.value.id, items, rowVersion);
    }
  }, '已保存');
}

function addProductRow() {
  productRows.value.push({
    seqNo: productRows.value.length + 1,
    productId: null,
    brandSnapshot: '',
    modelSnapshot: '',
    description: '',
    quantity: 1,
    unitPriceYuan: '',
  });
}

function removeProductRow(index: number) {
  productRows.value.splice(index, 1);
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
  const row = productRows.value[productPickerRow.value];
  if (!row) return;
  row.productId = product.id;
  row.brandSnapshot = product.brand;
  row.modelSnapshot = product.model;
  row.description = product.name;
  productPickerOpen.value = false;
}

async function onQuickCreateProduct() {
  try {
    const created = await createProduct({
      brand: quickProduct.value.brand.trim(),
      model: quickProduct.value.model.trim(),
      name: quickProduct.value.name.trim() || `${quickProduct.value.brand} ${quickProduct.value.model}`,
      category: 'instrument',
    });
    pickProduct(created);
    quickProductOpen.value = false;
    quickProduct.value = { brand: '', model: '', name: '' };
    ElMessage.success('产品已加入产品库');
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '创建失败');
  }
}

function addShipmentRow() {
  shipmentRows.value.push({
    trackingNo: '',
    shippedAt: '',
    recipientAddress: '',
    recipientContact: '',
    remark: '',
  });
}

async function onSaveShipments() {
  if (!detail.value) return;
  await run(
    () =>
      putShipments(
        detail.value!.id,
        shipmentRows.value.map((row) => ({
          trackingNo: row.trackingNo || null,
          shippedAt: row.shippedAt || null,
          recipientAddress: row.recipientAddress || null,
          recipientContact: row.recipientContact || null,
          remark: row.remark || null,
        })),
        detail.value!.rowVersion,
      ),
    '发货信息已保存',
  );
}

async function ensureDefaultInstallment(): Promise<number> {
  if (!detail.value) throw new Error('no contract');
  const feed = await listInstallments(detail.value.id);
  if (feed.items[0]) return feed.items[0].id;
  const amount = detail.value.amountCents || Math.round(Number(editAmountYuan.value || 0) * 100);
  await putInstallments(
    detail.value.id,
    [
      {
        seqNo: 1,
        name: '合同到款',
        dueDate: new Date().toISOString().slice(0, 10),
        amountCents: amount || 999_999_999_00,
      },
    ],
    detail.value.rowVersion,
  );
  detail.value = await getContract(detail.value.id);
  const next = await listInstallments(detail.value.id);
  return next.items[0]!.id;
}

async function onRegisterReceipt() {
  if (!detail.value) return;
  try {
    const installmentId = await ensureDefaultInstallment();
    await createReceipt(installmentId, {
      receivedDate: receiptForm.value.receivedDate || undefined,
      amountCents: receiptForm.value.amountYuan
        ? Math.round(Number(receiptForm.value.amountYuan) * 100)
        : undefined,
      method: receiptForm.value.method,
    });
    receiptDialogOpen.value = false;
    receiptForm.value = { receivedDate: '', amountYuan: '', method: 'bank_transfer' };
    ElMessage.success('到款已登记');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '登记失败');
  }
}

async function promptInput(title: string, pattern?: RegExp, message?: string): Promise<string | null> {
  const { value } = await ElMessageBox.prompt(message ?? '请输入：', title, {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    ...(pattern ? { inputPattern: pattern, inputErrorMessage: '格式不正确' } : {}),
  });
  return value;
}

async function onSign() {
  if (!detail.value) return;
  const date = await promptInput('签署日期（YYYY-MM-DD）：', /^\d{4}-\d{2}-\d{2}$/);
  if (date === null) return;
  await run(
    () =>
      signContract(detail.value!.id, {
        signDate: date,
        markLinkedOpportunitiesWon: true,
        rowVersion: detail.value!.rowVersion,
      }),
    '已签署',
  );
}

async function onStart() {
  if (!detail.value) return;
  await run(() => startPerformance(detail.value!.id, detail.value!.rowVersion), '已开始执行');
}

async function onComplete() {
  if (!detail.value) return;
  const note = await promptInput('完成说明（提前完成须填写原因，可留空）：');
  if (note === null) return;
  await run(async () => {
    try {
      await completeContract(detail.value!.id, {
        rowVersion: detail.value!.rowVersion,
        completionNote: note || undefined,
      });
    } catch (error) {
      const code = error instanceof ApiClientError ? error.envelope.error.code : '';
      if (!auth.isAdmin || (code !== 'CONTRACT_ACCEPTANCE_INCOMPLETE' && code !== 'CONTRACT_HAS_EFFECTIVE_RECEIPTS')) {
        throw error;
      }
      await ElMessageBox.confirm('完成条件未满足，确认以管理员身份提前完成？', '提前完成', {
        type: 'warning',
      });
      await completeContract(detail.value!.id, {
        rowVersion: detail.value!.rowVersion,
        completionNote: note || '管理员提前完成',
        overrideUnmetConditions: true,
      });
    }
  }, '已完成');
}

async function onCancel() {
  if (!detail.value) return;
  const reason = await promptInput('作废原因：', /.+/, '必须填写原因');
  if (reason === null) return;
  await run(
    () => cancelContract(detail.value!.id, { rowVersion: detail.value!.rowVersion, reason }),
    '已作废',
  );
}

const isEditable = computed(
  () => canEdit.value && detail.value && !detail.value.archivedAt && detail.value.status === 'draft',
);
const canRegisterPayment = computed(
  () =>
    canEdit.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled'].includes(detail.value.status),
);
</script>

<template>
  <el-card v-loading="loading">
    <template #header>
      <div class="header-row">
        <span>合同 {{ detail?.contractNo }}</span>
        <div v-if="canEdit && detail && !detail.archivedAt" class="header-actions">
          <el-button v-if="detail.status === 'draft'" type="success" @click="onSign">签署</el-button>
          <el-button v-if="detail.status === 'signed'" @click="onStart">开始执行</el-button>
          <el-button v-if="detail.status === 'performing'" type="primary" plain @click="onComplete">完成</el-button>
          <el-button v-if="!['completed', 'cancelled'].includes(detail.status)" type="danger" plain @click="onCancel">
            作废
          </el-button>
          <el-button @click="router.back()">返回</el-button>
        </div>
        <el-button v-else @click="router.back()">返回</el-button>
      </div>
    </template>

    <el-empty v-if="notFound" description="合同不存在或已归档" />
    <el-alert v-else-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <template v-else-if="detail">
      <el-alert
        v-for="(warning, index) in detail.warnings"
        :key="index"
        :title="warning"
        type="warning"
        :closable="false"
        show-icon
      />

      <section class="block">
        <h4>基本信息</h4>
        <el-form label-position="top" class="form-grid">
          <el-form-item label="合同主题">
            <el-input v-model="editTitle" :disabled="!isEditable" placeholder="可空" />
          </el-form-item>
          <el-form-item label="状态">
            <span>{{ STATUS_LABELS[detail.status] ?? detail.status }}</span>
          </el-form-item>
          <el-form-item label="合同甲方（机构）">
            <el-autocomplete
              v-model="buyerOrgLabel"
              :fetch-suggestions="searchOrganization"
              placeholder="搜索机构名称"
              :disabled="!isEditable"
              @select="onPickBuyer"
            />
          </el-form-item>
          <el-form-item label="关联销售机会">
            <el-autocomplete
              v-model="linkedOpportunityLabel"
              :fetch-suggestions="searchOpportunity"
              placeholder="搜索销售机会主题（可空）"
              :disabled="!isEditable"
              clearable
              @select="onPickOpportunity"
              @clear="linkedOpportunityId = null"
            />
          </el-form-item>
          <el-form-item label="合同总金额（元）">
            <el-input v-model="editAmountYuan" :disabled="!isEditable" placeholder="可空" />
          </el-form-item>
          <el-form-item label="签约 / 生效">
            {{ detail.signDate ?? '—' }} / {{ detail.effectiveDate ?? '—' }}
          </el-form-item>
          <el-form-item label="质保起始">
            <el-input v-model="warrantyStart" :disabled="!isEditable" placeholder="YYYY-MM-DD，可空" />
          </el-form-item>
          <el-form-item label="质保截止">
            <el-input v-model="warrantyEnd" :disabled="!isEditable" placeholder="YYYY-MM-DD，可空" />
          </el-form-item>
        </el-form>
        <el-button v-if="isEditable" type="primary" size="small" @click="onSaveBasics">保存基本信息与产品</el-button>
      </section>

      <section class="block">
        <h4>产品明细</h4>
        <el-table :data="productRows" size="small">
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
              <el-input v-if="isEditable" v-model.number="row.quantity" size="small" type="number" />
              <span v-else>{{ row.quantity }}</span>
            </template>
          </el-table-column>
          <el-table-column label="成交价（元）" width="110">
            <template #default="{ row }">
              <el-input v-if="isEditable" v-model="row.unitPriceYuan" size="small" />
              <span v-else>{{ row.unitPriceYuan }}</span>
            </template>
          </el-table-column>
          <el-table-column v-if="isEditable" label="" width="140">
            <template #default="{ $index }">
              <el-button size="small" link type="primary" @click="openProductPicker($index)">从产品库选</el-button>
              <el-button size="small" link type="danger" @click="removeProductRow($index)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="isEditable" class="mt">
          <el-button size="small" @click="addProductRow">添加产品行</el-button>
        </div>
        <p v-else-if="productRows.length === 0" class="hint">暂无产品明细</p>
      </section>

      <section class="block">
        <h4>到款</h4>
        <p class="summary">
          合同 {{ yuan(detail.amountCents) }} 元 · 已到 {{ yuan(detail.derived.receivedTotalCents) }} 元 · 未收
          {{ yuan(detail.derived.outstandingCents) }} 元
        </p>
        <el-table v-if="receipts.length" :data="receipts" size="small">
          <el-table-column prop="receivedDate" label="日期" width="110" />
          <el-table-column label="金额（元）" width="110">
            <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
          </el-table-column>
          <el-table-column label="方式" width="100">
            <template #default="{ row }">{{ labelOf(PAYMENT_METHOD_LABELS, row.method) }}</template>
          </el-table-column>
        </el-table>
        <p v-else class="hint">暂无到款记录</p>
        <el-button v-if="canRegisterPayment" class="mt" size="small" type="primary" @click="receiptDialogOpen = true">
          登记到款
        </el-button>
      </section>

      <section class="block">
        <h4>发货信息</h4>
        <el-table :data="shipmentRows" size="small">
          <el-table-column label="快递单号" min-width="120">
            <template #default="{ row }">
              <el-input
                v-if="canEdit && !['completed', 'cancelled'].includes(detail.status)"
                v-model="row.trackingNo"
                size="small"
              />
              <span v-else>{{ row.trackingNo || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="发货时间" width="140">
            <template #default="{ row }">
              <el-input
                v-if="canEdit && !['completed', 'cancelled'].includes(detail.status)"
                v-model="row.shippedAt"
                size="small"
                placeholder="YYYY-MM-DD"
              />
              <span v-else>{{ row.shippedAt || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="收件地址" min-width="140">
            <template #default="{ row }">
              <el-input
                v-if="canEdit && !['completed', 'cancelled'].includes(detail.status)"
                v-model="row.recipientAddress"
                size="small"
              />
              <span v-else>{{ row.recipientAddress || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="收件联系人" width="120">
            <template #default="{ row }">
              <el-input
                v-if="canEdit && !['completed', 'cancelled'].includes(detail.status)"
                v-model="row.recipientContact"
                size="small"
              />
              <span v-else>{{ row.recipientContact || '—' }}</span>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="canEdit && !['completed', 'cancelled'].includes(detail.status)" class="mt">
          <el-button size="small" @click="addShipmentRow">添加发货记录</el-button>
          <el-button size="small" type="primary" @click="onSaveShipments">保存发货信息</el-button>
        </div>
        <p v-else-if="shipmentRows.length === 0" class="hint">暂无发货记录</p>
      </section>
    </template>

    <el-dialog v-model="receiptDialogOpen" title="登记到款" width="400px">
      <el-form label-position="top">
        <el-form-item label="到款日期">
          <el-input v-model="receiptForm.receivedDate" placeholder="YYYY-MM-DD" />
        </el-form-item>
        <el-form-item label="金额（元）">
          <el-input v-model="receiptForm.amountYuan" />
        </el-form-item>
        <el-form-item label="方式">
          <el-select v-model="receiptForm.method">
            <el-option v-for="item in METHOD_OPTIONS" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="receiptDialogOpen = false">取消</el-button>
        <el-button type="primary" @click="onRegisterReceipt">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="productPickerOpen" title="从产品库选择" width="520px">
      <el-input v-model="productSearchQ" placeholder="搜索品牌/型号/名称" @input="searchProducts" />
      <el-table :data="productHits" size="small" class="mt" max-height="240" @row-click="pickProduct">
        <el-table-column prop="brand" label="品牌" width="90" />
        <el-table-column prop="model" label="型号" width="90" />
        <el-table-column prop="name" label="名称" />
      </el-table>
      <el-button class="mt" link type="primary" @click="quickProductOpen = true">找不到？新建产品</el-button>
    </el-dialog>

    <el-dialog v-model="quickProductOpen" title="新建产品" width="400px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="品牌"><el-input v-model="quickProduct.brand" /></el-form-item>
        <el-form-item label="型号"><el-input v-model="quickProduct.model" /></el-form-item>
        <el-form-item label="名称"><el-input v-model="quickProduct.name" placeholder="可空，默认品牌+型号" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="quickProductOpen = false">取消</el-button>
        <el-button type="primary" @click="onQuickCreateProduct">保存并选用</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.header-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.block {
  margin-top: 20px;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 0 16px;
}
.mt {
  margin-top: 8px;
}
.hint {
  color: var(--rd-muted);
  font-size: 12px;
}
.summary {
  margin: 0 0 8px;
  font-size: 14px;
}
h4 {
  margin: 0 0 12px;
  font-size: 14px;
  font-weight: 600;
}
</style>
