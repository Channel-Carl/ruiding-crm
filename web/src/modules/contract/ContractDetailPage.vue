<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  ArrowLeft,
  Box,
  CircleCheck,
  Coin,
  Document,
  FolderOpened,
  Headset,
  Medal,
  Money,
  Tickets,
  Van,
  Wallet,
} from '@element-plus/icons-vue';
import type {
  ContractCompletionCheck,
  InstallmentWithDerived,
  ProductPublic,
  ReceiptPublic,
  ServiceCasePublic,
} from '@ruiding/shared';
import {
  CONTRACT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  SERVICE_CASE_TYPE_LABELS,
  SERVICE_STATUS_LABELS,
  labelOf,
  serviceCaseMethodLabel,
} from '@ruiding/shared';
import {
  archiveContract,
  cancelContract,
  completeContract,
  createReceipt,
  ensureDefaultInstallmentPlan,
  getContract,
  getContractCompletionCheck,
  getContractPaymentFeed,
  patchContract,
  putItems,
  putOpportunities,
  putParties,
  putShipments,
  restoreContract,
  signContract,
  startPerformance,
  updateWarranty,
} from '../../api/contract';
import type { AssetPublic } from '@ruiding/shared';
import { listProducts, createProduct } from '../../api/catalog';
import { listContacts, getContact, type ContactDetail } from '../../api/contact';
import { listAssets, patchAsset } from '../../api/asset';
import { listServiceCases } from '../../api/service-case';
import { searchOrgs, getOrg } from '../../api/organization';
import { listOpps, getOpp } from '../../api/opportunity';
import { ApiClientError } from '../../api/client';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { addMonthsToBusinessDate, beijingToday } from '../../lib/beijing-time';
import { serviceScheduleDisplay as serviceScheduledAt } from '../../lib/service-schedule';
import { useAuthStore } from '../../stores/auth';
import ServiceCaseCreateDialog from '../../components/ServiceCaseCreateDialog.vue';
import EntityTimeline from '../../components/EntityTimeline.vue';

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('contract'));
const canViewAmount = computed(() => auth.canViewContractField('canViewAmount'));
const canViewActualAmount = computed(() => auth.canViewContractField('canViewActualAmount'));
const canViewBuyer = computed(() => auth.canViewContractField('canViewBuyer'));
const canViewPaymentStatus = computed(
  () => auth.canViewContractField('canViewPaymentStatus') || auth.canView('payment'),
);
const canViewPayment = computed(() => auth.canView('payment'));
const canEditPayment = computed(() => auth.canEdit('payment'));
const canArchive = computed(() =>
  Boolean(
    auth.account?.isAdmin ||
    auth.account?.permissions.some((item) => item.module === 'contract' && item.canArchive),
  ),
);
const canViewContacts = computed(() => auth.canView('research'));
const canViewAsset = computed(() => auth.canView('asset'));
const canEditAsset = computed(() => auth.canEdit('asset'));
const canViewService = computed(() => auth.canView('service'));
const canEditService = computed(() => auth.canEdit('service'));

type AssetSerialRow = {
  id: number;
  brand: string;
  model: string;
  productLabel: string;
  serialNo: string;
  rowVersion: number;
  initialSerialNo: string;
};

const STATUS_LABELS = CONTRACT_STATUS_LABELS;
const METHOD_OPTIONS = Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => ({
  value,
  label,
}));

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
const forbiddenEmpty = ref(false);
const notFound = ref(false);

const editTitle = ref('');
const editAmountYuan = ref('');
const editActualAmountYuan = ref('');
const buyerOrgId = ref(0);
const buyerOrgLabel = ref('');
const endUserOrgId = ref(0);
const endUserOrgLabel = ref('');
const endUserContactId = ref(0);
const linkedOpportunityId = ref<number | null>(null);
const linkedOpportunityLabel = ref('');
const productRows = ref<ProductRow[]>([]);
const assetSerialRows = ref<AssetSerialRow[]>([]);
const assetSerialSaving = ref(false);
const assetSerialPage = ref(1);
const ASSET_SERIAL_PAGE_SIZE = 6;
const warrantyStart = ref('');
const warrantyEnd = ref('');
const shipmentPage = ref(1);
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
const installments = ref<InstallmentWithDerived[]>([]);
const receiptDialogOpen = ref(false);
const receiptSaving = ref(false);
const receiptError = ref('');
const receiptForm = ref({ receivedDate: '', amountYuan: '', method: 'bank_transfer' as string });
const selectedInstallmentId = ref(0);
const receiptIdempotencyKey = ref('');
const signDialogOpen = ref(false);
const signDate = ref('');
const completionCheckOpen = ref(false);
const completionChecking = ref(false);
const completionSaving = ref(false);
const completionCheck = ref<ContractCompletionCheck | null>(null);
const completionNote = ref('');
const completionOverride = ref(false);
const shipmentSaving = ref(false);
const warrantySaving = ref(false);
const activeSection = ref('basic');
const serviceCases = ref<ServiceCasePublic[]>([]);
const serviceCaseTotal = ref(0);
const serviceCaseLoading = ref(false);
const serviceCreateOpen = ref(false);

function shipmentHasContent(row: {
  trackingNo: string;
  shippedAt?: string;
  recipientAddress: string;
  recipientContact: string;
  remark?: string;
}): boolean {
  return Boolean(
    row.trackingNo.trim() ||
    row.shippedAt ||
    row.recipientAddress.trim() ||
    row.recipientContact.trim() ||
    row.remark?.trim(),
  );
}

const hasShipmentInfo = computed(() => shipmentRows.value.some(shipmentHasContent));

const productPickerOpen = ref(false);
const productPickerRow = ref(-1);
const productSearchQ = ref('');
const productHits = ref<ProductPublic[]>([]);
const quickProductOpen = ref(false);
const quickProduct = ref({ brand: '', model: '', name: '' });

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
}

function displayDate(value: string | null | undefined): string {
  return value ? value.replaceAll('-', '/') : '—';
}

function scrollToSection(section: string) {
  activeSection.value = section;
  document.getElementById(`contract-${section}`)?.scrollIntoView({
    behavior: 'smooth',
    block: 'start',
  });
}

function productLineTotalYuan(row: ProductRow): string {
  const unitPriceCents = Math.round(Number(row.unitPriceYuan || 0) * 100);
  const quantity = row.quantity > 0 ? row.quantity : 1;
  const totalCents = unitPriceCents * quantity;
  return Number.isSafeInteger(totalCents) ? yuan(totalCents) : '—';
}

const payableInstallments = computed(() =>
  installments.value.filter((item) => !item.cancelledAt && item.outstandingCents > 0),
);
const reversedOriginalIds = computed(
  () =>
    new Set(
      receipts.value
        .filter((receipt) => receipt.reversalOfReceiptId !== null && !receipt.voidedAt)
        .map((receipt) => receipt.reversalOfReceiptId!),
    ),
);

function receiptAmountCents(receipt: ReceiptPublic): number {
  return receipt.reversalOfReceiptId ? -receipt.amountCents : receipt.amountCents;
}

function receiptNature(receipt: ReceiptPublic): string {
  if (receipt.reversalOfReceiptId) return '冲正记录';
  if (reversedOriginalIds.value.has(receipt.id)) return '已冲正';
  return '有效到款';
}

function todayInShanghai(): string {
  return beijingToday();
}

function productLabelForAsset(asset: AssetPublic): string {
  const item = detail.value?.items.find((row) => row.id === asset.contractItemId);
  if (item?.description?.trim()) return item.description.trim();
  if (item) return `${item.brandSnapshot} ${item.modelSnapshot}`.trim();
  return `${asset.brand} ${asset.model}`.trim();
}

function syncAssetSerialRows(assets: AssetPublic[]) {
  assetSerialRows.value = assets.map((asset) => ({
    id: asset.id,
    brand: asset.brand,
    model: asset.model,
    productLabel: productLabelForAsset(asset),
    serialNo: asset.serialNo ?? '',
    rowVersion: asset.rowVersion,
    initialSerialNo: asset.serialNo ?? '',
  }));
  assetSerialPage.value = 1;
}

async function loadContractAssets() {
  if (!detail.value || !canViewAsset.value || detail.value.status === 'draft') {
    assetSerialRows.value = [];
    return;
  }
  try {
    const data = await listAssets({ contractId: detail.value.id, pageSize: 100 });
    syncAssetSerialRows(data.items);
  } catch {
    assetSerialRows.value = [];
  }
}

async function onSaveSerialNumbers() {
  if (!detail.value || !canEditAsset.value) return;
  const changed = assetSerialRows.value.filter(
    (row) => row.serialNo.trim() !== row.initialSerialNo.trim(),
  );
  if (changed.length === 0) {
    ElMessage.info('序列号没有改动');
    return;
  }
  assetSerialSaving.value = true;
  try {
    for (const row of changed) {
      const updated = await patchAsset(row.id, {
        serialNo: row.serialNo.trim() || null,
        rowVersion: row.rowVersion,
      });
      row.rowVersion = updated.rowVersion;
      row.serialNo = updated.serialNo ?? '';
      row.initialSerialNo = updated.serialNo ?? '';
    }
    await invalidateContractViews();
    ElMessage.success('序列号已保存');
  } catch (error) {
    ElMessage.error(formatApiError(error, '保存序列号失败'));
    await loadContractAssets();
  } finally {
    assetSerialSaving.value = false;
  }
}

function syncFromDetail() {
  if (!detail.value) return;
  editTitle.value = detail.value.title;
  editAmountYuan.value = detail.value.amountCents ? String(detail.value.amountCents / 100) : '';
  editActualAmountYuan.value = String(detail.value.actualAmountCents / 100);
  const buyer = detail.value.parties.find((p) => p.role === 'buyer');
  const endUser = detail.value.parties.find((p) => p.role === 'end_user');
  buyerOrgId.value = buyer?.organizationUnitId ?? 0;
  buyerOrgLabel.value = buyer?.nameSnapshot ?? '';
  endUserOrgId.value = endUser?.organizationUnitId ?? 0;
  endUserOrgLabel.value = endUser?.nameSnapshot ?? '';
  endUserContactId.value = 0;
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
    warrantyEnd.value = addMonthsToBusinessDate(
      firstItem.specifiedWarrantyStartDate,
      firstItem.warrantyMonths,
    );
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
  shipmentPage.value = 1;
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
  if (!detail.value || !canViewPayment.value) {
    installments.value = [];
    receipts.value = [];
    return;
  }
  const feed = await getContractPaymentFeed(detail.value.id);
  installments.value = feed.installments;
  receipts.value = feed.receipts.filter((receipt) => !receipt.voidedAt);
}

async function loadContractServiceCases() {
  if (!detail.value || !canViewService.value) {
    serviceCases.value = [];
    serviceCaseTotal.value = 0;
    return;
  }
  serviceCaseLoading.value = true;
  try {
    const feed = await listServiceCases({
      contractId: detail.value.id,
      sort: 'contractRecent',
      page: 1,
      pageSize: 5,
    });
    serviceCases.value = feed.items;
    serviceCaseTotal.value = feed.total;
  } catch {
    serviceCases.value = [];
    serviceCaseTotal.value = 0;
  } finally {
    serviceCaseLoading.value = false;
  }
}

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    detail.value = await getContract(Number(route.params.id));
    syncFromDetail();
    await Promise.all([
      resolveLinkedOpportunity(),
      loadReceipts(),
      loadContractAssets(),
      loadContractServiceCases(),
    ]);
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) notFound.value = true;
    else {
      const failure = parseContentLoadFailure(error, '无法加载合同详情');
      errorMessage.value = failure.errorMessage;
      forbiddenEmpty.value = failure.forbiddenEmpty;
    }
  } finally {
    loading.value = false;
  }
}

onMounted(load);

function invalidateContractViews() {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['contracts'] }),
    queryClient.invalidateQueries({ queryKey: ['assets'] }),
    queryClient.invalidateQueries({ queryKey: ['service-cases'] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
  ]);
}

async function run(action: () => Promise<unknown>, successText: string) {
  try {
    await action();
    await invalidateContractViews();
    ElMessage.success(successText);
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}

async function searchOrganization(
  query: string,
  cb: (items: Array<{ value: string; id: number }>) => void,
) {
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

function formatEndUserContactLabel(contact: {
  name: string;
  primaryOrganizationPath?: string[];
}): string {
  const org = (contact.primaryOrganizationPath ?? []).join(' / ');
  return org ? `${contact.name} — ${org}` : contact.name;
}

function primaryOrgIdFromContact(contact: ContactDetail): number | null {
  const primary = contact.affiliations.find((item) => item.isPrimary && !item.endDate);
  return primary?.organizationUnitId ?? contact.affiliations[0]?.organizationUnitId ?? null;
}

async function searchEndUserContact(
  query: string,
  cb: (items: Array<{ value: string; contactId: number }>) => void,
) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await listContacts({ q: query, pageSize: '10' });
    cb(
      data.items.map((contact) => ({
        value: formatEndUserContactLabel(contact),
        contactId: contact.id,
      })),
    );
  } catch {
    cb([]);
  }
}

function onPickBuyer(item: { id: number; value: string }) {
  buyerOrgId.value = item.id;
  buyerOrgLabel.value = item.value;
}

async function onPickEndUser(item: { contactId: number; value: string }) {
  try {
    const contact = await getContact(item.contactId);
    const orgId = primaryOrgIdFromContact(contact);
    if (!orgId) {
      ElMessage.warning('该联系人没有任职机构，无法设为实际使用者');
      endUserContactId.value = 0;
      endUserOrgId.value = 0;
      endUserOrgLabel.value = '';
      return;
    }
    endUserContactId.value = contact.id;
    endUserOrgId.value = orgId;
    endUserOrgLabel.value = item.value;
  } catch (error) {
    ElMessage.error(formatApiError(error, '读取联系人失败'));
  }
}

function openContact(id: number) {
  void router.push({ path: '/contacts', query: { contactId: String(id) } });
}

/** slice-06: link contracts directly to sales opportunities. */
async function searchOpportunity(
  query: string,
  cb: (items: Array<{ value: string; id: number }>) => void,
) {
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
  const months =
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  return Math.max(0, months);
}

async function onSaveBasics() {
  if (!detail.value) return;
  await run(async () => {
    let rowVersion = detail.value!.rowVersion;
    const actualAmountCents = Math.round(Number(editActualAmountYuan.value) * 100);
    if (canViewActualAmount.value && (!Number.isSafeInteger(actualAmountCents) || actualAmountCents < 0)) {
      throw new Error('实际合同额必须是有效的非负金额');
    }
    await patchContract(detail.value!.id, {
      title: editTitle.value.trim() || '未命名合同',
      ...(canViewAmount.value
        ? { amountCents: editAmountYuan.value.trim() ? Math.round(Number(editAmountYuan.value) * 100) : 0 }
        : {}),
      ...(canViewActualAmount.value ? { actualAmountCents } : {}),
      rowVersion,
    });
    detail.value = await getContract(detail.value!.id);
    rowVersion = detail.value.rowVersion;

    const parties = detail.value.parties
      .filter((party) => !['buyer', 'end_user', 'seller'].includes(party.role))
      .map((party) => ({
        organizationUnitId: party.organizationUnitId,
        role: party.role,
        nameSnapshot: party.nameSnapshot,
        addressSnapshot: party.addressSnapshot,
        contactSnapshot: party.contactSnapshot,
      }));
    if (canViewBuyer.value && buyerOrgId.value) {
      const org = await getOrg(buyerOrgId.value);
      const name = org.path[org.path.length - 1] ?? buyerOrgLabel.value;
      parties.push({
        organizationUnitId: buyerOrgId.value,
        role: 'buyer',
        nameSnapshot: name,
        addressSnapshot: null,
        contactSnapshot: null,
      });
    }
    if (endUserOrgId.value) {
      const contact = endUserContactId.value ? await getContact(endUserContactId.value) : null;
      const org = await getOrg(endUserOrgId.value);
      const name =
        contact?.name ??
        org.path[org.path.length - 1] ??
        endUserOrgLabel.value.split(' — ')[0] ??
        '';
      parties.push({
        organizationUnitId: endUserOrgId.value,
        role: 'end_user',
        nameSnapshot: name,
        addressSnapshot: null,
        contactSnapshot: contact ? (contact.phone ?? contact.email ?? null) : null,
      });
    }
    await putParties(detail.value.id, parties, rowVersion);
    detail.value = await getContract(detail.value.id);
    rowVersion = detail.value.rowVersion;

    await putOpportunities(
      detail.value.id,
      linkedOpportunityId.value ? [linkedOpportunityId.value] : [],
      rowVersion,
    );
    detail.value = await getContract(detail.value.id);
    rowVersion = detail.value.rowVersion;

    if (canViewAmount.value) {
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
          warrantyStartRule: warrantyStart.value
            ? ('specified' as const)
            : ('installation' as const),
          specifiedWarrantyStartDate: warrantyStart.value || null,
        };
      });
      detail.value = await putItems(detail.value.id, items, rowVersion);
    }
    syncFromDetail();
  }, '已保存');
}

async function onSaveActualAmount() {
  if (!detail.value) return;
  await run(async () => {
    const actualAmountCents = Math.round(Number(editActualAmountYuan.value) * 100);
    if (!Number.isSafeInteger(actualAmountCents) || actualAmountCents < 0) {
      throw new Error('实际合同额必须是有效的非负金额');
    }
    detail.value = await patchContract(detail.value!.id, {
      actualAmountCents,
      rowVersion: detail.value!.rowVersion,
    });
    syncFromDetail();
  }, '实际合同额已保存');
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
      name:
        quickProduct.value.name.trim() || `${quickProduct.value.brand} ${quickProduct.value.model}`,
      category: 'instrument',
    });
    pickProduct(created);
    quickProductOpen.value = false;
    quickProduct.value = { brand: '', model: '', name: '' };
    ElMessage.success('产品已加入产品库');
  } catch (error) {
    ElMessage.error(formatApiError(error, '创建失败'));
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
  shipmentPage.value = shipmentRows.value.length;
}

async function onSaveShipments() {
  if (!detail.value || shipmentSaving.value) return;
  shipmentSaving.value = true;
  try {
    await putShipments(
      detail.value.id,
      shipmentRows.value.map((row) => ({
        trackingNo: row.trackingNo || null,
        shippedAt: row.shippedAt || null,
        recipientAddress: row.recipientAddress || null,
        recipientContact: row.recipientContact || null,
        remark: row.remark || null,
      })),
      detail.value.rowVersion,
    );
    await invalidateContractViews();
    ElMessage.success('发货信息已保存');
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  } finally {
    shipmentSaving.value = false;
  }
}

async function onUpdateWarranty() {
  if (!detail.value || warrantySaving.value) return;
  warrantySaving.value = true;
  try {
    await updateWarranty(detail.value.id, {
      warrantyStart: warrantyStart.value || null,
      warrantyEnd: warrantyEnd.value || null,
      rowVersion: detail.value.rowVersion,
    });
    await invalidateContractViews();
    ElMessage.success('质保信息已更新');
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '更新质保信息失败'));
  } finally {
    warrantySaving.value = false;
  }
}

async function ensureDefaultInstallment(): Promise<number> {
  if (!detail.value) throw new Error('no contract');
  const feed = await ensureDefaultInstallmentPlan(detail.value.id);
  installments.value = feed.items;
  const active =
    feed.items.find(
      (item) =>
        item.id === selectedInstallmentId.value && !item.cancelledAt && item.outstandingCents > 0,
    ) ?? feed.items.find((item) => !item.cancelledAt && item.outstandingCents > 0);
  if (!active) throw new Error('无法生成回款计划');
  selectedInstallmentId.value = active.id;
  return active.id;
}

async function onRegisterReceipt() {
  if (!detail.value || receiptSaving.value) return;
  const amountCents = Math.round(Number(receiptForm.value.amountYuan) * 100);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    receiptError.value = '请填写有效到款金额';
    return;
  }
  receiptSaving.value = true;
  receiptError.value = '';
  try {
    const installmentId = await ensureDefaultInstallment();
    await createReceipt(installmentId, {
      receivedDate: receiptForm.value.receivedDate || undefined,
      amountCents,
      method: receiptForm.value.method,
      idempotencyKey: receiptIdempotencyKey.value,
    });
    receiptDialogOpen.value = false;
    receiptForm.value = { receivedDate: '', amountYuan: '', method: 'bank_transfer' };
    receiptIdempotencyKey.value = '';
    await invalidateContractViews();
    ElMessage.success('到款已登记');
    await load();
  } catch (error) {
    receiptError.value = formatApiError(error, '登记失败');
  } finally {
    receiptSaving.value = false;
  }
}

function openReceiptDialog() {
  receiptError.value = '';
  receiptForm.value = {
    receivedDate: todayInShanghai(),
    amountYuan: '',
    method: 'bank_transfer',
  };
  selectedInstallmentId.value = payableInstallments.value[0]?.id ?? 0;
  receiptIdempotencyKey.value = crypto.randomUUID();
  receiptDialogOpen.value = true;
}

async function promptInput(
  title: string,
  pattern?: RegExp,
  message?: string,
): Promise<string | null> {
  const { value } = await ElMessageBox.prompt(message ?? '请输入：', title, {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    ...(pattern ? { inputPattern: pattern, inputErrorMessage: '格式不正确' } : {}),
  });
  return value;
}

function openSignDialog() {
  signDate.value = todayInShanghai();
  signDialogOpen.value = true;
}

async function onSign() {
  if (!detail.value) return;
  if (!signDate.value) {
    ElMessage.warning('请选择签署日期');
    return;
  }
  try {
    await signContract(detail.value.id, {
      signDate: signDate.value,
      markLinkedOpportunitiesWon: true,
      rowVersion: detail.value.rowVersion,
    });
    signDialogOpen.value = false;
    await invalidateContractViews();
    ElMessage.success('已签署');
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}

async function onStart() {
  if (!detail.value) return;
  await run(() => startPerformance(detail.value!.id, detail.value!.rowVersion), '已开始执行');
}

async function onComplete() {
  if (!detail.value || completionChecking.value) return;
  completionChecking.value = true;
  try {
    completionCheck.value = await getContractCompletionCheck(detail.value.id);
    completionNote.value = '';
    completionOverride.value = false;
    completionCheckOpen.value = true;
  } catch (error) {
    ElMessage.error(formatApiError(error, '无法检查合同填写情况'));
  } finally {
    completionChecking.value = false;
  }
}

async function confirmCompletion() {
  if (!detail.value || !completionCheck.value || completionSaving.value) return;
  const { payment, rowVersion } = completionCheck.value;
  const note = completionNote.value.trim();
  if (!payment.settled) {
    if (!auth.isAdmin) {
      ElMessage.error('到款还没达到合同金额，暂不能完成。请先登记剩余到款。');
      return;
    }
    if (!completionOverride.value) {
      ElMessage.warning('请确认以管理员身份提前完成');
      return;
    }
    if (!note) {
      ElMessage.warning('提前完成必须填写说明');
      return;
    }
  }
  completionSaving.value = true;
  try {
    await completeContract(detail.value.id, {
      rowVersion,
      completionNote: note || undefined,
      ...(payment.settled ? {} : { overrideUnmetConditions: true }),
    });
    completionCheckOpen.value = false;
    await invalidateContractViews();
    ElMessage.success('已完成');
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '完成合同失败，请重新检查后再试'));
  } finally {
    completionSaving.value = false;
  }
}

async function onCancel() {
  if (!detail.value) return;
  const reason = await promptInput('作废原因：', /.+/, '必须填写原因');
  if (reason === null) return;
  await run(async () => {
    try {
      await cancelContract(detail.value!.id, { rowVersion: detail.value!.rowVersion, reason });
    } catch (error) {
      const code = error instanceof ApiClientError ? error.envelope.error.code : '';
      if (!auth.isAdmin || code !== 'CONTRACT_HAS_EFFECTIVE_RECEIPTS') throw error;
      await ElMessageBox.confirm(
        '该合同已有有效到款。继续作废不会删除财务记录，确认以管理员身份强制作废？',
        '高风险操作确认',
        { type: 'warning', confirmButtonText: '确认强制作废' },
      );
      await cancelContract(detail.value!.id, {
        rowVersion: detail.value!.rowVersion,
        reason,
        forceWithOutstandingFinancialRecords: true,
      });
    }
  }, '已作废');
}

async function onArchive() {
  if (!detail.value) return;
  const reason = await promptInput('归档原因：', /.+/, '必须填写原因');
  if (reason === null) return;
  try {
    detail.value = await archiveContract(detail.value.id, detail.value.rowVersion, reason);
    syncFromDetail();
    await invalidateContractViews();
    ElMessage.success('已归档');
  } catch (error) {
    ElMessage.error(formatApiError(error, '归档失败'));
  }
}

async function onRestore() {
  if (!detail.value) return;
  const reason = await promptInput('恢复原因：', /.+/, '必须填写原因');
  if (reason === null) return;
  try {
    detail.value = await restoreContract(detail.value.id, detail.value.rowVersion, reason);
    syncFromDetail();
    await invalidateContractViews();
    ElMessage.success('已恢复');
  } catch (error) {
    ElMessage.error(formatApiError(error, '恢复失败'));
  }
}

const canArchiveContract = computed(
  () => canArchive.value && detail.value && !detail.value.archivedAt,
);

const isEditable = computed(
  () =>
    canEdit.value && detail.value && !detail.value.archivedAt && detail.value.status === 'draft',
);
const isActualAmountEditable = computed(
  () =>
    canViewActualAmount.value &&
    canEdit.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled'].includes(detail.value.status),
);
const isProductEditable = computed(() => isEditable.value && canViewAmount.value);
const canUpdateWarranty = computed(
  () =>
    canEdit.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled'].includes(detail.value.status) &&
    detail.value.items.length > 0,
);
const isShipmentEditable = computed(
  () =>
    canEdit.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled'].includes(detail.value.status),
);
const activeShipment = computed(() => shipmentRows.value[shipmentPage.value - 1] ?? null);
const canRegisterPayment = computed(
  () =>
    canEditPayment.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled'].includes(detail.value.status) &&
    detail.value.derived.outstandingCents > 0,
);
const canEditAssetSerials = computed(
  () =>
    canEditAsset.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled', 'draft'].includes(detail.value.status),
);
const showAssetSerialSection = computed(() => canViewAsset.value && Boolean(detail.value));
const canCreateContractService = computed(
  () => canEditService.value && assetSerialRows.value.length > 0 && !detail.value?.archivedAt,
);

async function onContractServiceCreated() {
  await invalidateContractViews();
  ElMessage.success('售后服务已创建');
  await loadContractServiceCases();
}
const pagedAssetSerialRows = computed(() => {
  const start = (assetSerialPage.value - 1) * ASSET_SERIAL_PAGE_SIZE;
  return assetSerialRows.value.slice(start, start + ASSET_SERIAL_PAGE_SIZE);
});
const paymentProgress = computed(() => {
  if (!detail.value?.amountCents) return 0;
  return Math.min(
    100,
    Math.round((detail.value.derived.receivedTotalCents / detail.value.amountCents) * 100),
  );
});
const statusTagType = computed<'success' | 'warning' | 'info' | 'primary' | 'danger'>(() => {
  switch (detail.value?.status) {
    case 'completed':
      return 'success';
    case 'performing':
      return 'primary';
    case 'signed':
      return 'warning';
    case 'cancelled':
      return 'danger';
    default:
      return 'info';
  }
});
</script>

<template>
  <div v-loading="loading" class="contract-detail-page">
    <div v-if="notFound" class="page-state">
      <el-empty description="找不到这份合同，可能已归档或链接失效。请返回合同列表。" />
      <el-button @click="router.back()">返回合同列表</el-button>
    </div>
    <div v-else-if="forbiddenEmpty" class="page-state">
      <el-empty description="暂无" />
    </div>
    <el-alert
      v-else-if="errorMessage"
      :title="errorMessage"
      type="error"
      :closable="false"
      show-icon
    />

    <template v-else-if="detail">
      <header class="contract-hero">
        <div class="contract-hero__identity">
          <span class="eyebrow">合同详情</span>
          <div class="contract-hero__title-row">
            <h1>合同 {{ detail.contractNo }}</h1>
            <el-tag :type="statusTagType" effect="light">
              {{ STATUS_LABELS[detail.status] ?? detail.status }}
            </el-tag>
            <el-tag v-if="detail.archivedAt" type="info" effect="plain">已归档</el-tag>
          </div>
          <p>{{ editTitle || '未命名合同' }}</p>
        </div>

        <div class="header-actions">
          <template v-if="!detail.archivedAt">
            <template v-if="canEdit">
              <el-button v-if="detail.status === 'draft'" type="primary" @click="openSignDialog">
                <el-icon><CircleCheck /></el-icon>签署
              </el-button>
              <el-button v-if="detail.status === 'signed'" type="primary" @click="onStart">
                开始执行
              </el-button>
              <el-button
                v-if="detail.status === 'performing' && canViewPaymentStatus"
                type="primary"
                plain
                :loading="completionChecking"
                @click="onComplete"
              >
                完成
              </el-button>
              <el-button
                v-if="!['completed', 'cancelled'].includes(detail.status)"
                type="danger"
                plain
                @click="onCancel"
              >
                作废
              </el-button>
            </template>
            <el-button v-if="canArchiveContract" plain @click="onArchive">
              <el-icon><FolderOpened /></el-icon>归档
            </el-button>
          </template>
          <el-button v-else-if="canArchive" @click="onRestore">恢复</el-button>
          <el-button @click="router.back()"
            ><el-icon><ArrowLeft /></el-icon>返回</el-button
          >
        </div>
      </header>

      <div v-if="detail.warnings.length" class="warning-stack">
        <el-alert
          v-for="(warning, index) in detail.warnings"
          :key="index"
          :title="warning"
          type="warning"
          :closable="false"
          show-icon
        />
      </div>

      <section class="summary-cards" aria-label="合同关键指标">
        <article v-if="canViewAmount" class="summary-card summary-card--amount">
          <span class="summary-card__icon"><Wallet /></span>
          <div>
            <span class="summary-card__label">合同总金额</span>
            <strong>{{ yuan(detail.amountCents) }} <small>元</small></strong>
          </div>
        </article>
        <article v-if="canViewPaymentStatus" class="summary-card summary-card--received">
          <span class="summary-card__icon"><Money /></span>
          <div>
            <span class="summary-card__label">已回款</span>
            <strong>{{ yuan(detail.derived.receivedTotalCents) }} <small>元</small></strong>
          </div>
        </article>
        <article v-if="canViewPaymentStatus" class="summary-card summary-card--outstanding">
          <span class="summary-card__icon"><Coin /></span>
          <div>
            <span class="summary-card__label">未收款</span>
            <strong>{{ yuan(detail.derived.outstandingCents) }} <small>元</small></strong>
          </div>
        </article>
        <article class="summary-card summary-card--warranty">
          <span class="summary-card__icon"><Medal /></span>
          <div>
            <span class="summary-card__label">质保截至</span>
            <strong>{{ displayDate(warrantyEnd) }}</strong>
          </div>
        </article>
      </section>

      <nav class="section-nav" aria-label="合同详情分区">
        <button :class="{ active: activeSection === 'basic' }" @click="scrollToSection('basic')">
          基本信息
        </button>
        <button
          :class="{ active: activeSection === 'products' }"
          @click="scrollToSection('products')"
        >
          产品明细
        </button>
        <button
          v-if="canViewPayment"
          :class="{ active: activeSection === 'payments' }"
          @click="scrollToSection('payments')"
        >
          收款记录
        </button>
        <button
          :class="{ active: activeSection === 'shipments' }"
          @click="scrollToSection('shipments')"
        >
          发货与质保
        </button>
        <button
          v-if="showAssetSerialSection"
          :class="{ active: activeSection === 'assets' }"
          @click="scrollToSection('assets')"
        >
          设备序列号
        </button>
        <button
          v-if="canViewService"
          :class="{ active: activeSection === 'service' }"
          @click="scrollToSection('service')"
        >
          售后服务
        </button>
      </nav>

      <main class="detail-columns">
        <div class="detail-column">
          <section id="contract-basic" class="detail-panel basic-panel">
            <div class="panel-heading">
              <div>
                <span class="panel-heading__icon"><Document /></span>
                <h2>基本信息</h2>
              </div>
              <span v-if="isEditable" class="panel-heading__note">草稿可编辑</span>
            </div>

            <el-form label-position="top" class="basic-information-grid">
              <div class="info-group info-group--subject">
                <div class="info-group__grid">
                  <el-form-item label="合同主题" class="span-2">
                    <el-input v-if="isEditable" v-model="editTitle" placeholder="可空" />
                    <div v-else class="static-field static-field--read-only">
                      {{ editTitle || '未填写' }}
                    </div>
                  </el-form-item>
                  <el-form-item label="状态">
                    <div class="static-field">
                      <el-tag :type="statusTagType" effect="light" size="small">
                        {{ STATUS_LABELS[detail.status] ?? detail.status }}
                      </el-tag>
                    </div>
                  </el-form-item>
                  <el-form-item label="签约日期">
                    <div class="static-field">
                      {{ detail.signDate ? displayDate(detail.signDate) : '未签署' }}
                    </div>
                  </el-form-item>
                  <el-form-item label="关联销售机会" class="span-2">
                    <el-autocomplete
                      v-if="isEditable"
                      v-model="linkedOpportunityLabel"
                      :fetch-suggestions="searchOpportunity"
                      placeholder="搜索销售机会主题（可空）"
                      :disabled="!isEditable"
                      clearable
                      @select="onPickOpportunity"
                      @clear="linkedOpportunityId = null"
                    />
                    <div v-else class="static-field static-field--read-only">
                      {{ linkedOpportunityLabel || '未关联' }}
                    </div>
                  </el-form-item>
                </div>
              </div>

              <div class="info-group info-group--party">
                <div class="info-group__grid info-group__grid--party">
                  <el-form-item v-if="canViewBuyer" label="合同甲方（机构）" class="span-2">
                    <el-autocomplete
                      v-if="isEditable"
                      v-model="buyerOrgLabel"
                      :fetch-suggestions="searchOrganization"
                      placeholder="搜索机构名称"
                      :disabled="!isEditable"
                      clearable
                      @select="onPickBuyer"
                      @clear="buyerOrgId = 0"
                    />
                    <div v-else class="static-field static-field--read-only">
                      {{ buyerOrgLabel || '未填写' }}
                    </div>
                  </el-form-item>
                  <el-form-item label="实际使用者" class="span-2 end-user-field">
                    <el-autocomplete
                      v-if="isEditable"
                      v-model="endUserOrgLabel"
                      :fetch-suggestions="searchEndUserContact"
                      placeholder="搜索联系人姓名（可空）"
                      :disabled="!isEditable"
                      clearable
                      @select="onPickEndUser"
                      @clear="
                        endUserContactId = 0;
                        endUserOrgId = 0;
                      "
                    />
                    <div v-else class="static-field static-field--read-only">
                      {{ endUserOrgLabel || '未填写' }}
                    </div>
                    <el-button
                      v-if="endUserContactId && canViewContacts"
                      link
                      type="primary"
                      size="small"
                      @click="openContact(endUserContactId)"
                      >查看联系人</el-button
                    >
                  </el-form-item>
                  <el-form-item v-if="canViewAmount" label="合同金额">
                    <el-input v-if="isEditable" v-model="editAmountYuan" placeholder="可空">
                      <template #append>元</template>
                    </el-input>
                    <div v-else class="static-field static-field--read-only amount-field">
                      {{ yuan(detail.amountCents) }} 元
                    </div>
                  </el-form-item>
                  <el-form-item v-if="canViewActualAmount" label="实际合同额">
                    <el-input
                      v-if="isActualAmountEditable"
                      v-model="editActualAmountYuan"
                      placeholder="默认与合同金额一致"
                    >
                      <template #append>元</template>
                    </el-input>
                    <div v-else class="static-field static-field--read-only amount-field">
                      {{ yuan(detail.actualAmountCents) }} 元
                    </div>
                  </el-form-item>
                  <el-form-item label="币种" class="span-2">
                    <div class="static-field static-field--currency">人民币（CNY）</div>
                  </el-form-item>
                </div>
              </div>
            </el-form>
            <div v-if="isEditable" class="panel-actions">
              <el-button type="primary" size="small" @click="onSaveBasics"
                >保存基本信息与产品</el-button
              >
            </div>
            <div v-else-if="isActualAmountEditable" class="panel-actions">
              <el-button type="primary" size="small" @click="onSaveActualAmount">
                保存实际合同额
              </el-button>
            </div>
          </section>

          <section id="contract-products" class="detail-panel">
            <div class="panel-heading">
              <div>
                <span class="panel-heading__icon"><Tickets /></span>
                <h2>产品明细</h2>
              </div>
              <span class="panel-heading__note">共 {{ productRows.length }} 项</span>
            </div>
            <el-table :data="productRows" size="small" class="detail-table">
              <el-table-column label="品牌" width="100">
                <template #default="{ row }">
                  <el-input v-if="isProductEditable" v-model="row.brandSnapshot" size="small" />
                  <span v-else>{{ row.brandSnapshot }}</span>
                </template>
              </el-table-column>
              <el-table-column label="型号" width="100">
                <template #default="{ row }">
                  <el-input v-if="isProductEditable" v-model="row.modelSnapshot" size="small" />
                  <span v-else>{{ row.modelSnapshot }}</span>
                </template>
              </el-table-column>
              <el-table-column label="产品名称" min-width="120">
                <template #default="{ row }">
                  <el-input v-if="isProductEditable" v-model="row.description" size="small" />
                  <span v-else>{{ row.description }}</span>
                </template>
              </el-table-column>
              <el-table-column label="数量" width="70">
                <template #default="{ row }">
                  <el-input
                    v-if="isProductEditable"
                    v-model.number="row.quantity"
                    size="small"
                    type="number"
                  />
                  <span v-else>{{ row.quantity }}</span>
                </template>
              </el-table-column>
              <el-table-column v-if="canViewAmount" label="成交单价（元）" width="120">
                <template #default="{ row }">
                  <el-input v-if="isProductEditable" v-model="row.unitPriceYuan" size="small" />
                  <span v-else>{{ row.unitPriceYuan }}</span>
                </template>
              </el-table-column>
              <el-table-column v-if="canViewAmount" label="成交总价（元）" width="120" align="right">
                <template #default="{ row }">{{ productLineTotalYuan(row) }}</template>
              </el-table-column>
              <el-table-column v-if="isProductEditable" label="" width="140">
                <template #default="{ $index }">
                  <el-button size="small" link type="primary" @click="openProductPicker($index)"
                    >从产品库选</el-button
                  >
                  <el-button size="small" link type="danger" @click="removeProductRow($index)"
                    >删除</el-button
                  >
                </template>
              </el-table-column>
            </el-table>
            <div v-if="isProductEditable" class="panel-actions">
              <el-button size="small" @click="addProductRow">添加产品行</el-button>
            </div>
            <p v-else-if="productRows.length === 0" class="empty-copy">暂无产品明细</p>
          </section>

          <section v-if="canViewPayment" id="contract-payments" class="detail-panel">
            <div class="panel-heading panel-heading--payment">
              <div>
                <span class="panel-heading__icon"><Money /></span>
                <h2>收款记录</h2>
              </div>
              <strong>{{ paymentProgress }}% <small>已回款</small></strong>
            </div>
            <div class="payment-summary">
              <span>合同 {{ yuan(detail.amountCents) }} 元</span>
              <span>已回 {{ yuan(detail.derived.receivedTotalCents) }} 元</span>
              <span>未收 {{ yuan(detail.derived.outstandingCents) }} 元</span>
            </div>
            <div class="payment-progress"><i :style="{ width: `${paymentProgress}%` }" /></div>
            <el-table v-if="receipts.length" :data="receipts" size="small" class="detail-table">
              <el-table-column prop="receivedDate" label="日期" width="110" />
              <el-table-column label="金额（元）" min-width="110">
                <template #default="{ row }">{{ yuan(receiptAmountCents(row)) }}</template>
              </el-table-column>
              <el-table-column label="方式" min-width="100">
                <template #default="{ row }">{{
                  labelOf(PAYMENT_METHOD_LABELS, row.method)
                }}</template>
              </el-table-column>
              <el-table-column label="性质" min-width="100">
                <template #default="{ row }">{{ receiptNature(row) }}</template>
              </el-table-column>
            </el-table>
            <p v-else class="empty-copy">暂无到款记录</p>
            <div v-if="canRegisterPayment" class="panel-actions">
              <el-button size="small" type="primary" @click="openReceiptDialog">登记到款</el-button>
            </div>
          </section>
        </div>

        <div class="detail-column detail-column--secondary">
          <section v-if="showAssetSerialSection" id="contract-assets" class="detail-panel">
            <div class="panel-heading">
              <div>
                <span class="panel-heading__icon"><Box /></span>
                <h2>设备序列号</h2>
              </div>
            </div>
            <el-table
              v-if="assetSerialRows.length"
              :data="pagedAssetSerialRows"
              size="small"
              class="detail-table"
            >
              <el-table-column label="产品" min-width="160" show-overflow-tooltip>
                <template #default="{ row }">{{ row.productLabel }}</template>
              </el-table-column>
              <el-table-column label="品牌" width="100">
                <template #default="{ row }">{{ row.brand }}</template>
              </el-table-column>
              <el-table-column label="型号" width="100">
                <template #default="{ row }">{{ row.model }}</template>
              </el-table-column>
              <el-table-column label="序列号" min-width="160">
                <template #default="{ row }">
                  <el-input
                    v-if="canEditAssetSerials"
                    v-model="row.serialNo"
                    size="small"
                    placeholder="可空"
                  />
                  <span v-else>{{ row.serialNo.trim() || '未填写' }}</span>
                </template>
              </el-table-column>
            </el-table>
            <p v-else-if="detail.status === 'draft'" class="empty-copy">
              合同签署后将按产品明细自动生成设备占位，届时可在此填写序列号
            </p>
            <p v-else class="empty-copy">
              签署后尚未生成设备台账，请确认已填写实际使用者并完成签署
            </p>
            <div v-if="assetSerialRows.length" class="asset-table-footer">
              <div>
                <span>共 {{ assetSerialRows.length }} 台</span>
                <el-button
                  v-if="canEditAssetSerials"
                  size="small"
                  type="primary"
                  :loading="assetSerialSaving"
                  @click="onSaveSerialNumbers"
                  >保存序列号</el-button
                >
              </div>
              <el-pagination
                v-model:current-page="assetSerialPage"
                :page-size="ASSET_SERIAL_PAGE_SIZE"
                :total="assetSerialRows.length"
                layout="prev, pager, next"
                small
                background
                hide-on-single-page
              />
            </div>
          </section>

          <section id="contract-shipments" class="detail-panel delivery-card">
            <div
              class="delivery-warranty-grid"
              :class="{ 'delivery-warranty-grid--single': !hasShipmentInfo }"
            >
              <div class="delivery-pane">
                <div class="pane-heading">
                  <div>
                    <span class="pane-heading__icon"><Van /></span>
                    <h2>发货信息</h2>
                  </div>
                  <span v-if="shipmentRows.length" class="pane-heading__meta">
                    {{ shipmentPage }} / {{ shipmentRows.length }} 条
                  </span>
                </div>

                <template v-if="activeShipment">
                  <el-form v-if="isShipmentEditable" label-position="top" class="shipment-form">
                    <el-form-item label="快递单号">
                      <el-input
                        v-model="activeShipment.trackingNo"
                        size="small"
                        placeholder="可空"
                      />
                    </el-form-item>
                    <el-form-item label="发货时间">
                      <el-date-picker
                        v-model="activeShipment.shippedAt"
                        type="date"
                        format="YYYY/MM/DD"
                        value-format="YYYY-MM-DD"
                        size="small"
                        placeholder="选择日期"
                        popper-class="rd-date-popper"
                        class="date-control"
                      />
                    </el-form-item>
                    <el-form-item label="收件地址" class="span-2">
                      <el-input
                        v-model="activeShipment.recipientAddress"
                        size="small"
                        placeholder="可空"
                      />
                    </el-form-item>
                    <el-form-item label="收件联系人">
                      <el-input
                        v-model="activeShipment.recipientContact"
                        size="small"
                        placeholder="姓名或联系方式"
                      />
                    </el-form-item>
                    <el-form-item label="备注">
                      <el-input v-model="activeShipment.remark" size="small" placeholder="可空" />
                    </el-form-item>
                  </el-form>

                  <dl v-else class="delivery-details">
                    <div>
                      <dt>快递单号</dt>
                      <dd>{{ activeShipment.trackingNo || '—' }}</dd>
                    </div>
                    <div>
                      <dt>发货时间</dt>
                      <dd>{{ displayDate(activeShipment.shippedAt) }}</dd>
                    </div>
                    <div class="span-2">
                      <dt>收件地址</dt>
                      <dd>{{ activeShipment.recipientAddress || '—' }}</dd>
                    </div>
                    <div>
                      <dt>收件联系人</dt>
                      <dd>{{ activeShipment.recipientContact || '—' }}</dd>
                    </div>
                    <div>
                      <dt>备注</dt>
                      <dd>{{ activeShipment.remark || '—' }}</dd>
                    </div>
                  </dl>
                </template>
                <p v-else class="empty-copy">暂无发货记录</p>

                <div
                  v-if="isShipmentEditable || shipmentRows.length > 1"
                  class="delivery-pane__footer"
                >
                  <div>
                    <el-button v-if="isShipmentEditable" size="small" @click="addShipmentRow"
                      >添加发货记录</el-button
                    >
                    <el-button
                      v-if="isShipmentEditable && shipmentRows.length"
                      size="small"
                      type="primary"
                      :loading="shipmentSaving"
                      :disabled="shipmentSaving"
                      @click="onSaveShipments"
                      >保存发货信息</el-button
                    >
                  </div>
                  <el-pagination
                    v-if="shipmentRows.length > 1"
                    v-model:current-page="shipmentPage"
                    :page-size="1"
                    :total="shipmentRows.length"
                    layout="prev, next"
                    small
                    background
                  />
                </div>
              </div>

              <div v-if="hasShipmentInfo" class="warranty-pane">
                <div class="pane-heading">
                  <div>
                    <span class="pane-heading__icon pane-heading__icon--warranty"><Medal /></span>
                    <h2>质保信息</h2>
                  </div>
                </div>

                <el-form v-if="canUpdateWarranty" label-position="top" class="warranty-form">
                  <el-form-item label="质保起始">
                    <el-date-picker
                      v-model="warrantyStart"
                      type="date"
                      format="YYYY/MM/DD"
                      value-format="YYYY-MM-DD"
                      placeholder="选择日期（可空）"
                      popper-class="rd-date-popper"
                      class="date-control"
                    />
                  </el-form-item>
                  <el-form-item label="质保截止">
                    <el-date-picker
                      v-model="warrantyEnd"
                      type="date"
                      format="YYYY/MM/DD"
                      value-format="YYYY-MM-DD"
                      placeholder="选择日期（可空）"
                      popper-class="rd-date-popper"
                      class="date-control"
                    />
                  </el-form-item>
                </el-form>
                <dl v-else class="warranty-details">
                  <div>
                    <dt>质保起始</dt>
                    <dd>{{ displayDate(warrantyStart) }}</dd>
                  </div>
                  <div>
                    <dt>质保截止</dt>
                    <dd>{{ displayDate(warrantyEnd) }}</dd>
                  </div>
                </dl>
                <div v-if="canUpdateWarranty" class="warranty-pane__footer">
                  <el-button
                    size="small"
                    type="primary"
                    :loading="warrantySaving"
                    :disabled="warrantySaving"
                    @click="onUpdateWarranty"
                    >更新质保</el-button
                  >
                </div>
              </div>
            </div>
          </section>

          <section v-if="canViewService" id="contract-service" class="detail-panel service-card">
            <div class="panel-heading service-card__heading">
              <div>
                <span class="panel-heading__icon panel-heading__icon--service"><Headset /></span>
                <h2>售后服务</h2>
                <span class="service-card__count">共 {{ serviceCaseTotal }} 条</span>
              </div>
              <div class="service-card__actions">
                <el-button
                  v-if="canEditService"
                  size="small"
                  type="primary"
                  :disabled="!canCreateContractService"
                  :title="
                    canCreateContractService ? '发起售后服务' : '合同签署并生成设备后可发起售后'
                  "
                  @click="serviceCreateOpen = true"
                >
                  发起售后
                </el-button>
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="
                    router.push({
                      path: '/service-cases',
                      query: { contractId: String(detail.id) },
                    })
                  "
                >
                  查看全部
                </el-button>
              </div>
            </div>
            <el-skeleton
              v-if="serviceCaseLoading"
              :rows="3"
              animated
              class="service-card__loading"
            />
            <div v-else-if="serviceCases.length" class="service-case-list">
              <button
                v-for="item in serviceCases"
                :key="item.id"
                type="button"
                class="service-case-row"
                @click="router.push(`/service-cases/${item.id}`)"
              >
                <span class="service-case-row__main">
                  <strong>{{ item.caseNo }} · {{ item.subject }}</strong>
                  <span>
                    {{ labelOf(SERVICE_CASE_TYPE_LABELS, item.type) }} ·
                    {{ serviceCaseMethodLabel(item.isOnline) }} · {{ item.assets.length }} 台设备
                  </span>
                </span>
                <span class="service-case-row__side">
                  <span>{{ serviceScheduledAt(item.scheduledAt) }}</span>
                  <el-tag size="small" effect="plain">
                    {{ labelOf(SERVICE_STATUS_LABELS, item.status) }}
                  </el-tag>
                </span>
              </button>
            </div>
            <p v-else class="empty-copy service-card__empty">
              暂无售后记录，可从本合同直接发起服务
            </p>
          </section>

          <EntityTimeline
            v-if="detail"
            entity-type="contract"
            :entity-id="detail.id"
            title="相关动态"
            :exclude-event-types="['contract_receipt']"
            empty-text="暂无审计或状态变更记录"
          />
        </div>
      </main>
    </template>

    <ServiceCaseCreateDialog
      v-model="serviceCreateOpen"
      :initial-contract-id="detail?.id"
      @created="onContractServiceCreated"
    />

    <el-dialog
      v-model="completionCheckOpen"
      title="完成前检查"
      width="520px"
      append-to-body
      class="completion-check-dialog"
      :close-on-click-modal="!completionSaving"
      :close-on-press-escape="!completionSaving"
    >
      <el-alert
        :title="
          completionCheck?.isComplete
            ? '已检查完成，合同信息已填写完整。'
            : `发现 ${completionCheck?.missingItems.length ?? 0} 项待补充信息，请确认后继续。`
        "
        :type="completionCheck?.isComplete ? 'success' : 'warning'"
        :closable="false"
        show-icon
      />
      <ul v-if="completionCheck?.missingItems.length" class="completion-check-list">
        <li v-for="item in completionCheck.missingItems" :key="`${item.key}-${item.label}`">
          {{ item.label }}
        </li>
      </ul>
      <p v-else class="completion-check-complete">所有本次检查项均已填写。</p>

      <el-alert
        v-if="completionCheck && !completionCheck.payment.settled"
        title="款项未结清：普通用户不能完成；管理员可填写说明后提前完成。"
        type="warning"
        :closable="false"
        show-icon
        class="completion-payment-warning"
      />
      <el-form label-position="top" class="completion-check-form">
        <el-form-item
          :label="
            completionCheck && !completionCheck.payment.settled
              ? '提前完成说明'
              : '完成说明（可空）'
          "
        >
          <el-input
            v-model="completionNote"
            type="textarea"
            :rows="3"
            :maxlength="2000"
            show-word-limit
            :placeholder="
              completionCheck && !completionCheck.payment.settled
                ? '请说明提前完成的原因'
                : '可记录本次完成说明'
            "
          />
        </el-form-item>
        <el-checkbox
          v-if="completionCheck && !completionCheck.payment.settled && auth.isAdmin"
          v-model="completionOverride"
        >
          我已确认款项未结清，以管理员身份提前完成
        </el-checkbox>
      </el-form>
      <template #footer>
        <el-button :disabled="completionSaving" @click="completionCheckOpen = false"
          >返回检查</el-button
        >
        <el-button
          type="primary"
          :loading="completionSaving"
          :disabled="Boolean(completionCheck && !completionCheck.payment.settled && !auth.isAdmin)"
          @click="confirmCompletion"
        >
          {{ completionCheck && !completionCheck.payment.settled ? '确认提前完成' : '确认完成' }}
        </el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="signDialogOpen"
      title="确认签署日期"
      width="420px"
      append-to-body
      class="date-action-dialog"
    >
      <p class="date-dialog-note">选择合同正式签署日期，保存后将进入已签署状态。</p>
      <el-form label-position="top">
        <el-form-item label="签署日期">
          <el-date-picker
            v-model="signDate"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            placeholder="选择签署日期"
            popper-class="rd-date-popper"
            class="date-control date-control--large"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="signDialogOpen = false">取消</el-button>
        <el-button type="primary" @click="onSign">确认签署</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="receiptDialogOpen" title="登记到款" width="400px" append-to-body>
      <el-alert
        v-if="receiptError"
        :title="receiptError"
        type="error"
        show-icon
        :closable="false"
        class="receipt-error"
      />
      <el-form label-position="top">
        <el-form-item v-if="payableInstallments.length" label="回款期次">
          <el-select v-model="selectedInstallmentId">
            <el-option
              v-for="item in payableInstallments"
              :key="item.id"
              :label="`${item.seqNo}. ${item.name} · 未收 ${yuan(item.outstandingCents)} 元`"
              :value="item.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="到款日期">
          <el-date-picker
            v-model="receiptForm.receivedDate"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            placeholder="选择到款日期"
            popper-class="rd-date-popper"
            class="date-control"
          />
        </el-form-item>
        <el-form-item label="金额（元）">
          <el-input v-model="receiptForm.amountYuan" />
        </el-form-item>
        <el-form-item label="方式">
          <el-select v-model="receiptForm.method">
            <el-option
              v-for="item in METHOD_OPTIONS"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="receiptSaving" @click="receiptDialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="receiptSaving" @click="onRegisterReceipt"
          >保存</el-button
        >
      </template>
    </el-dialog>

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
      <el-button class="mt" link type="primary" @click="quickProductOpen = true"
        >找不到？新建产品</el-button
      >
    </el-dialog>

    <el-dialog v-model="quickProductOpen" title="新建产品" width="400px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="品牌"><el-input v-model="quickProduct.brand" /></el-form-item>
        <el-form-item label="型号"><el-input v-model="quickProduct.model" /></el-form-item>
        <el-form-item label="名称"
          ><el-input v-model="quickProduct.name" placeholder="可空，默认品牌+型号"
        /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="quickProductOpen = false">取消</el-button>
        <el-button type="primary" @click="onQuickCreateProduct">保存并选用</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.contract-detail-page {
  min-height: 360px;
  color: var(--rd-ink);
}

.page-state {
  display: grid;
  place-items: center;
  padding: 48px 20px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}

.contract-hero {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 24px;
  padding: 0 0 12px;
}

.contract-hero__identity {
  min-width: 0;
}

.eyebrow {
  display: block;
  margin-bottom: 4px;
  color: var(--rd-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
}

.contract-hero__title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.contract-hero h1 {
  margin: 0;
  color: #101c31;
  font-size: clamp(23px, 2vw, 28px);
  font-weight: 720;
  letter-spacing: -0.025em;
}

.contract-hero p {
  margin: 4px 0 0;
  overflow: hidden;
  color: var(--rd-muted);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.header-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.warning-stack {
  display: grid;
  gap: 8px;
  margin-bottom: 14px;
}

.summary-cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 10px;
}

.summary-card {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  min-height: 72px;
  padding: 12px 14px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.summary-card__icon {
  display: grid;
  flex: 0 0 38px;
  width: 38px;
  height: 38px;
  place-items: center;
  border-radius: 50%;
  background: #e9f2ff;
  color: var(--rd-accent);
}

.summary-card__icon :deep(svg) {
  width: 20px;
  height: 20px;
}

.summary-card--received .summary-card__icon {
  background: #e8f8ed;
  color: #089b32;
}

.summary-card--outstanding .summary-card__icon {
  background: #fff3e1;
  color: #e27800;
}

.summary-card--warranty .summary-card__icon {
  background: #f1eaff;
  color: #7e32d7;
}

.summary-card > div {
  min-width: 0;
}

.summary-card__label {
  display: block;
  margin-bottom: 3px;
  color: var(--rd-ink-soft);
  font-size: 13px;
  font-weight: 600;
}

.summary-card strong {
  display: block;
  overflow: hidden;
  color: #101c31;
  font-size: clamp(18px, 1.5vw, 22px);
  font-weight: 700;
  letter-spacing: -0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.summary-card strong small {
  font-size: 12px;
  font-weight: 500;
}

.section-nav {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 10px;
  overflow-x: auto;
  border-bottom: 1px solid var(--rd-line);
  scrollbar-width: none;
}

.section-nav::-webkit-scrollbar {
  display: none;
}

.section-nav button {
  position: relative;
  flex: 0 0 auto;
  padding: 8px 16px 9px;
  border: 0;
  background: transparent;
  color: var(--rd-ink-soft);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
}

.section-nav button::after {
  position: absolute;
  right: 12px;
  bottom: -1px;
  left: 12px;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: transparent;
  content: '';
}

.section-nav button:hover,
.section-nav button.active {
  color: var(--rd-accent);
}

.section-nav button.active::after {
  background: var(--rd-accent);
}

.detail-columns {
  display: grid;
  grid-template-columns: minmax(0, 0.96fr) minmax(0, 1.04fr);
  gap: 10px;
  align-items: start;
}

.detail-column {
  display: grid;
  min-width: 0;
  gap: 10px;
}

.detail-panel {
  min-width: 0;
  scroll-margin-top: 16px;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.panel-heading {
  display: flex;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 9px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
}

.panel-heading > div {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
}

.panel-heading__icon {
  display: grid;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 6px;
  background: var(--rd-accent-soft);
  color: var(--rd-accent);
}

.panel-heading__icon :deep(svg) {
  width: 15px;
  height: 15px;
}

.panel-heading h2,
.pane-heading h2 {
  margin: 0;
  color: var(--rd-ink);
  font-size: 14px;
  font-weight: 680;
}

.panel-heading__note {
  color: var(--rd-muted);
  font-size: 12px;
  white-space: nowrap;
}

.basic-information-grid {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  gap: 12px;
  padding: 14px 10px 16px;
}

.info-group {
  min-width: 0;
  min-height: 236px;
  padding: 17px 15px 18px;
  border: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
  border-radius: 7px;
  background: #fcfdff;
}

.info-group--party {
  border-color: #d7e4f7;
  background: #f9fbff;
}

.info-group__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px 18px;
}

.info-group__grid .span-2 {
  grid-column: span 2;
}

.basic-information-grid :deep(.el-form-item) {
  min-width: 0;
  margin-bottom: 13px;
}

.basic-information-grid :deep(.el-form-item:last-child) {
  margin-bottom: 0;
}

.basic-information-grid :deep(.el-form-item__label) {
  margin-bottom: 6px;
  color: #5a6880;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
}

.basic-information-grid :deep(.el-autocomplete),
.basic-information-grid :deep(.el-input) {
  width: 100%;
}

.static-field {
  display: flex;
  width: 100%;
  min-height: 30px;
  align-items: center;
  color: var(--rd-ink-soft);
  font-size: 14px;
}

.static-field--currency {
  padding: 0 10px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: var(--rd-void);
}

.static-field--read-only {
  min-height: 30px;
  padding: 2px 0 5px;
  color: #1f2f48;
  font-weight: 520;
  line-height: 1.65;
}

.amount-field {
  color: #15243c;
  font-weight: 650;
}

.end-user-field :deep(.el-form-item__content) {
  flex-wrap: nowrap;
}

.end-user-field .el-button {
  flex: 0 0 auto;
  margin-left: 6px;
}

.detail-table {
  width: 100%;
}

.detail-table :deep(th.el-table__cell) {
  height: 36px;
  color: #42516a;
  font-size: 12px;
  font-weight: 650;
}

.detail-table :deep(td.el-table__cell) {
  height: 36px;
  color: #33435c;
  font-size: 12px;
}

.panel-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 8px 12px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 62%, #fff);
  background: #fbfcfe;
}

.empty-copy {
  margin: 0;
  padding: 16px;
  color: var(--rd-muted);
  font-size: 12px;
  text-align: center;
}

.panel-heading--payment strong {
  color: var(--rd-accent);
  font-size: 13px;
}

.panel-heading--payment strong small {
  color: var(--rd-muted);
  font-size: 11px;
  font-weight: 500;
}

.payment-summary {
  display: flex;
  gap: 8px 18px;
  justify-content: space-between;
  padding: 9px 14px 7px;
  color: var(--rd-ink-soft);
  font-size: 12px;
  flex-wrap: wrap;
}

.payment-progress {
  height: 3px;
  margin: 0 14px 9px;
  overflow: hidden;
  border-radius: 999px;
  background: #e6edf7;
}

.payment-progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--rd-accent), #418cf2);
  transition: width 360ms ease;
}

.delivery-card {
  overflow: hidden;
}

.delivery-warranty-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(220px, 0.75fr);
}

.delivery-warranty-grid--single {
  grid-template-columns: 1fr;
}

.delivery-pane,
.warranty-pane {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.warranty-pane {
  border-left: 1px solid var(--rd-line);
  background: #fcfdff;
}

.pane-heading {
  display: flex;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
}

.pane-heading > div {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
}

.pane-heading__icon {
  display: grid;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 6px;
  background: #e9f2ff;
  color: var(--rd-accent);
}

.pane-heading__icon--warranty {
  background: #f1eaff;
  color: #7e32d7;
}

.pane-heading__icon :deep(svg) {
  width: 15px;
  height: 15px;
}

.pane-heading__meta {
  color: var(--rd-muted);
  font-size: 12px;
  white-space: nowrap;
}

.shipment-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 12px;
  padding: 10px 14px 3px;
}

.shipment-form .span-2 {
  grid-column: span 2;
}

.shipment-form :deep(.el-form-item),
.warranty-form :deep(.el-form-item) {
  min-width: 0;
  margin-bottom: 7px;
}

.shipment-form :deep(.el-form-item__label),
.warranty-form :deep(.el-form-item__label) {
  margin-bottom: 3px;
  color: var(--rd-muted);
  font-size: 12px;
  line-height: 18px;
}

.delivery-details,
.warranty-details {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 20px;
  margin: 0;
  padding: 14px;
}

.delivery-details .span-2 {
  grid-column: span 2;
}

.delivery-details div,
.warranty-details div {
  min-width: 0;
}

.delivery-details dt,
.warranty-details dt {
  margin-bottom: 4px;
  color: var(--rd-muted);
  font-size: 12px;
}

.delivery-details dd,
.warranty-details dd {
  margin: 0;
  overflow-wrap: anywhere;
  color: #26364f;
  font-size: 13px;
  line-height: 1.5;
}

.warranty-form {
  display: grid;
  gap: 0;
  padding: 10px 14px 3px;
}

.warranty-details {
  grid-template-columns: 1fr;
  gap: 16px;
}

.delivery-pane__footer,
.warranty-pane__footer {
  display: flex;
  min-height: 42px;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: auto;
  padding: 6px 10px 6px 14px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 62%, #fff);
  background: #fbfcfe;
}

.delivery-pane__footer > div {
  display: flex;
  align-items: center;
  gap: 8px;
}

.warranty-pane__footer {
  justify-content: flex-end;
}

.asset-table-footer {
  display: flex;
  min-height: 42px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 10px 6px 14px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 62%, #fff);
  color: var(--rd-muted);
  font-size: 12px;
}

.asset-table-footer > div {
  display: flex;
  align-items: center;
  gap: 10px;
}

.service-card__heading {
  align-items: center;
}

.panel-heading__icon--service {
  background: #e8f7f1;
  color: #11845b;
}

.service-card__count {
  color: var(--rd-muted);
  font-size: 12px;
}

.service-card__actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.service-card__loading {
  padding: 14px;
}

.service-case-list {
  display: grid;
}

.service-case-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  padding: 12px 14px;
  border: 0;
  border-bottom: 1px solid var(--rd-line);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.service-case-row:last-child {
  border-bottom: 0;
}

.service-case-row:hover {
  background: color-mix(in srgb, var(--rd-accent) 4%, #fff);
}

.service-case-row__main,
.service-case-row__side {
  display: grid;
  gap: 4px;
}

.service-case-row__main {
  min-width: 0;
}

.service-case-row__main strong {
  overflow: hidden;
  color: var(--rd-ink);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.service-case-row__main span,
.service-case-row__side > span {
  color: var(--rd-muted);
  font-size: 12px;
}

.service-case-row__side {
  flex: 0 0 auto;
  justify-items: end;
}

.service-card__empty {
  padding: 22px 14px;
}

.date-control {
  width: 100% !important;
}

.date-dialog-note {
  margin: -2px 0 18px;
  color: var(--rd-muted);
  font-size: 13px;
  line-height: 1.6;
}

.completion-check-list {
  display: grid;
  gap: 7px;
  max-height: 230px;
  margin: 14px 0;
  padding: 0;
  overflow: auto;
  list-style: none;
}

.completion-check-list li {
  position: relative;
  padding: 8px 10px 8px 27px;
  border: 1px solid #f1dfba;
  border-radius: var(--rd-radius);
  background: #fffaf0;
  color: #73531c;
  font-size: 13px;
  line-height: 1.5;
}

.completion-check-list li::before {
  position: absolute;
  top: 10px;
  left: 11px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #d28a11;
  content: '';
}

.completion-check-complete {
  margin: 14px 0;
  color: #197348;
  font-size: 13px;
}

.completion-payment-warning {
  margin: 14px 0 0;
}

.completion-check-form {
  margin-top: 14px;
}

.completion-check-form :deep(.el-form-item) {
  margin-bottom: 10px;
}
.mt {
  margin-top: 8px;
}

.receipt-error {
  margin-bottom: 12px;
}

@media (max-width: 1280px) {
  .summary-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .detail-columns {
    grid-template-columns: 1fr;
  }

  .detail-column--secondary {
    grid-row: auto;
  }
}

@media (max-width: 760px) {
  .contract-hero {
    align-items: flex-start;
    flex-direction: column;
  }

  .header-actions {
    width: 100%;
    justify-content: flex-start;
  }

  .summary-cards {
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .summary-card {
    min-height: 68px;
    padding: 12px;
  }

  .summary-card__icon {
    display: none;
  }

  .basic-information-grid {
    grid-template-columns: 1fr;
  }

  .info-group {
    min-height: 0;
  }

  .delivery-warranty-grid {
    grid-template-columns: 1fr;
  }

  .warranty-pane {
    border-top: 1px solid var(--rd-line);
    border-left: 0;
  }
}

@media (max-width: 520px) {
  .contract-hero h1 {
    font-size: 21px;
  }

  .summary-card strong {
    font-size: 17px;
  }

  .section-nav button {
    padding-right: 12px;
    padding-left: 12px;
  }

  .basic-information-grid {
    padding: 10px;
  }

  .info-group__grid,
  .shipment-form {
    grid-template-columns: 1fr;
  }

  .info-group__grid .span-2,
  .shipment-form .span-2 {
    grid-column: auto;
  }

  .asset-table-footer {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
