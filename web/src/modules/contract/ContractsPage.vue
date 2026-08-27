<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Close, Document, Edit, Money, Plus, Refresh, Search, Timer, VideoPlay, View } from '@element-plus/icons-vue';
import type { ContractListItem, ContractPublic, ProductPublic } from '@ruiding/shared';
import { createContract, getContractStats, listContracts, putItems, putParties, putShipments } from '../../api/contract';
import { getOrg, searchOrgs } from '../../api/organization';
import { getOpp, listOpps } from '../../api/opportunity';
import { listProducts, createProduct } from '../../api/catalog';
import { listAccountOptions, type AccountOption } from '../../api/auth';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('contract'));

type EquipmentRow = {
  productId: number | null;
  brandSnapshot: string;
  modelSnapshot: string;
  description: string;
  quantity: number;
  unitPriceYuan: string;
};

const items = ref<ContractListItem[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const stats = ref<Awaited<ReturnType<typeof getContractStats>> | null>(null);
const ownerOptions = ref<AccountOption[]>([]);
const orgFilterLabel = ref('');
const editorOpen = ref(false);
const form = ref({
  title: '',
  amountCentsYuan: '',
  buyerOrgId: 0,
  buyerOrgLabel: '',
  opportunityId: 0,
  opportunityLabel: '',
  warrantyStart: '',
  warrantyEnd: '',
});
type ShipmentRow = {
  trackingNo: string;
  recipientContact: string;
  recipientAddress: string;
};

const equipmentRows = ref<EquipmentRow[]>([]);
const shipmentRows = ref<ShipmentRow[]>([]);
const productPickerOpen = ref(false);
const productPickerRow = ref(-1);
const productSearchQ = ref('');
const productHits = ref<ProductPublic[]>([]);
const quickProductOpen = ref(false);
const quickProduct = ref({ brand: '', model: '', name: '' });

const q = computed(() => String(route.query.q ?? ''));
const statusFilter = computed(() => String(route.query.status ?? ''));
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));
const opportunityId = computed(() => String(route.query.opportunityId ?? ''));
const ownerAccountId = computed(() => String(route.query.ownerAccountId ?? ''));
const signDateFrom = computed(() => String(route.query.signDateFrom ?? ''));
const signDateTo = computed(() => String(route.query.signDateTo ?? ''));
const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, Number(route.query.pageSize) || 20)));

const signDateRange = computed({
  get: () => (signDateFrom.value || signDateTo.value ? [signDateFrom.value, signDateTo.value] : ''),
  set: (value: [string, string] | string | null) => {
    if (Array.isArray(value) && value.length === 2) {
      setQuery({ signDateFrom: value[0], signDateTo: value[1], page: undefined });
    } else {
      setQuery({ signDateFrom: undefined, signDateTo: undefined, page: undefined });
    }
  },
});

function setQuery(next: Record<string, string | number | undefined>) {
  const merged = { ...route.query, ...next };
  for (const [key, value] of Object.entries(merged)) {
    if (value === '' || value === undefined) delete merged[key];
  }
  void router.replace({ query: merged });
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await listContracts({
      q: q.value || undefined,
      status: statusFilter.value || undefined,
      organizationUnitId: organizationUnitId.value || undefined,
      opportunityId: opportunityId.value || undefined,
      ownerAccountId: ownerAccountId.value || undefined,
      signDateFrom: signDateFrom.value || undefined,
      signDateTo: signDateTo.value || undefined,
      page: page.value,
      pageSize: pageSize.value,
    });
    items.value = data.items;
    total.value = data.total;
    if (data.items.length === 0 && page.value > 1 && total.value > 0) {
      setQuery({ page: undefined });
    }
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载合同';
  } finally {
    loading.value = false;
  }
}

async function loadStats() {
  try {
    stats.value = await getContractStats();
  } catch {
    stats.value = null;
  }
}

function reload() {
  void load();
  void loadStats();
}

onMounted(async () => {
  await load();
  void loadStats();
  void listAccountOptions()
    .then((data) => {
      ownerOptions.value = data;
    })
    .catch(() => {
      ownerOptions.value = [];
    });
  if (route.query.create === '1' && canEdit.value) {
    if (opportunityId.value) {
      try {
        const opp = await getOpp(Number(opportunityId.value));
        form.value.opportunityId = opp.id;
        form.value.opportunityLabel = opp.title;
        form.value.title = form.value.title || opp.title;
        if (!form.value.buyerOrgId && opp.organizationUnitId) {
          const org = await getOrg(opp.organizationUnitId);
          form.value.buyerOrgId = org.id;
          form.value.buyerOrgLabel = org.path.join(' / ');
        }
      } catch {
        form.value.opportunityId = Number(opportunityId.value) || 0;
      }
    }
    if (organizationUnitId.value && !form.value.buyerOrgId) {
      try {
        const org = await getOrg(Number(organizationUnitId.value));
        form.value.buyerOrgId = org.id;
        form.value.buyerOrgLabel = org.path.join(' / ');
      } catch {
        form.value.buyerOrgId = Number(organizationUnitId.value) || 0;
      }
    }
    editorOpen.value = true;
  }
});
watch([q, statusFilter, organizationUnitId, opportunityId, ownerAccountId, signDateFrom, signDateTo, page, pageSize], load);

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
}

const STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  signed: '已签署',
  performing: '执行中',
  completed: '已完成',
  cancelled: '已作废',
};

const STATUS_TAG_TYPES: Record<string, string> = {
  draft: 'info',
  signed: 'primary',
  performing: 'success',
  completed: 'primary',
  cancelled: 'danger',
};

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

function onPickOrgFilter(item: { id: number; value: string }) {
  orgFilterLabel.value = item.value;
  setQuery({ organizationUnitId: String(item.id), page: undefined });
}

function onPickBuyer(item: { id: number; value: string }) {
  form.value.buyerOrgId = item.id;
  form.value.buyerOrgLabel = item.value;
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
  form.value.opportunityId = item.id;
  form.value.opportunityLabel = item.value;
}

function resetFilters() {
  orgFilterLabel.value = '';
  setQuery({
    q: undefined,
    status: undefined,
    organizationUnitId: undefined,
    ownerAccountId: undefined,
    signDateFrom: undefined,
    signDateTo: undefined,
    page: undefined,
  });
}

function emptyShipmentRow(): ShipmentRow {
  return { trackingNo: '', recipientContact: '', recipientAddress: '' };
}

function addShipmentRow() {
  shipmentRows.value.push(emptyShipmentRow());
}

function removeShipmentRow(index: number) {
  shipmentRows.value.splice(index, 1);
}

function filledShipments() {
  return shipmentRows.value.filter(
    (row) => row.trackingNo.trim() || row.recipientContact.trim() || row.recipientAddress.trim(),
  );
}

function emptyEquipmentRow(): EquipmentRow {
  return {
    productId: null,
    brandSnapshot: '',
    modelSnapshot: '',
    description: '',
    quantity: 1,
    unitPriceYuan: '',
  };
}

function addEquipmentRow() {
  equipmentRows.value.push(emptyEquipmentRow());
}

function removeEquipmentRow(index: number) {
  if (equipmentRows.value.length <= 1) {
    equipmentRows.value = [emptyEquipmentRow()];
    return;
  }
  equipmentRows.value.splice(index, 1);
}

function openProductPicker(index: number) {
  productPickerRow.value = index;
  productSearchQ.value = '';
  productHits.value = [];
  productPickerOpen.value = true;
}

/** Picker opened from the section link: fill a brand-new row. */
function openProductPickerForNewRow() {
  equipmentRows.value.push(emptyEquipmentRow());
  openProductPicker(equipmentRows.value.length - 1);
}

async function searchProducts() {
  if (!productSearchQ.value.trim()) {
    productHits.value = [];
    return;
  }
  const data = await listProducts({ q: productSearchQ.value, pageSize: 10 });
  productHits.value = data.items;
}

function pickProduct(product: ProductPublic) {
  const row = equipmentRows.value[productPickerRow.value];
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
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '创建产品失败';
  }
}

function warrantyMonthsFromDates(): number {
  if (!form.value.warrantyStart || !form.value.warrantyEnd) return 0;
  const start = new Date(form.value.warrantyStart);
  const end = new Date(form.value.warrantyEnd);
  const months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  return Math.max(0, months);
}

function filledEquipment() {
  return equipmentRows.value.filter(
    (row) => row.brandSnapshot.trim() || row.modelSnapshot.trim() || row.description.trim(),
  );
}

async function onCreate() {
  try {
    const opportunityIds: number[] = [];
    if (form.value.opportunityId) {
      opportunityIds.push(form.value.opportunityId);
    }
    const equipment = filledEquipment();
    const itemTotalCents = equipment.reduce((sum, row) => {
      const unit = Math.round(Number(row.unitPriceYuan || 0) * 100);
      const qty = row.quantity > 0 ? row.quantity : 1;
      return sum + unit * qty;
    }, 0);
    const amountCents = form.value.amountCentsYuan.trim()
      ? Math.round(Number(form.value.amountCentsYuan) * 100)
      : itemTotalCents;

    let created = await createContract({
      title: form.value.title.trim() || undefined,
      amountCents,
      opportunityIds,
    });

    if (form.value.buyerOrgId) {
      const name = form.value.buyerOrgLabel.split(' / ').pop() ?? form.value.buyerOrgLabel;
      created = await putParties(
        created.id,
        [
          { organizationUnitId: form.value.buyerOrgId, role: 'buyer', nameSnapshot: name },
          { organizationUnitId: form.value.buyerOrgId, role: 'end_user', nameSnapshot: name },
        ],
        created.rowVersion,
      );
    }

    if (equipment.length) {
      const months = warrantyMonthsFromDates();
      created = await putItems(
        created.id,
        equipment.map((row, index) => {
          const unitCents = Math.round(Number(row.unitPriceYuan || 0) * 100);
          const qty = row.quantity > 0 ? row.quantity : 1;
          const brand = row.brandSnapshot.trim() || '未填品牌';
          const model = row.modelSnapshot.trim() || '未填型号';
          return {
            seqNo: index + 1,
            productId: row.productId,
            brandSnapshot: brand,
            modelSnapshot: model,
            description: row.description.trim() || `${brand} ${model}`,
            quantity: qty,
            unitPriceCents: unitCents,
            warrantyMonths: months,
            warrantyStartRule: form.value.warrantyStart ? ('specified' as const) : ('installation' as const),
            specifiedWarrantyStartDate: form.value.warrantyStart || null,
          };
        }),
        created.rowVersion,
      );
    }

    const shipments = filledShipments();
    if (shipments.length) {
      created = await putShipments(
        created.id,
        shipments.map((row) => ({
          trackingNo: row.trackingNo.trim() || null,
          recipientContact: row.recipientContact.trim() || null,
          recipientAddress: row.recipientAddress.trim() || null,
        })),
        created.rowVersion,
      );
    }

    editorOpen.value = false;
    void router.push(`/contracts/${created.id}`);
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '创建失败';
  }
}

function openCreate() {
  form.value = {
    title: '',
    amountCentsYuan: '',
    buyerOrgId: 0,
    buyerOrgLabel: '',
    opportunityId: 0,
    opportunityLabel: '',
    warrantyStart: '',
    warrantyEnd: '',
  };
  equipmentRows.value = [emptyEquipmentRow()];
  shipmentRows.value = [emptyShipmentRow()];
  editorOpen.value = true;
}

const AVATAR_COLORS = ['#4080ff', '#00b42a', '#ff7d00', '#722ed1', '#14c9c9', '#f53f3f'];

function avatarColor(name: string): string {
  let hash = 0;
  for (const ch of name) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 997;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] ?? '#4080ff';
}

type StatCardView = {
  key: string;
  label: string;
  display: string;
  deltaLabel: string;
  pct: string;
  arrow: string;
  tone: 'up' | 'down' | 'flat';
  icon: typeof Document;
  color: string;
  bg: string;
};

const statCards = computed<StatCardView[]>(() => {
  const s = stats.value;
  const build = (
    key: string,
    label: string,
    card: { value: number; previousValue: number; deltaPct: number | null } | undefined,
    format: (value: number) => string,
    icon: typeof Document,
    color: string,
    bg: string,
  ): StatCardView => {
    const value = card?.value ?? 0;
    const previousValue = card?.previousValue ?? 0;
    const delta = value - previousValue;
    const pct =
      card?.deltaPct === null || card?.deltaPct === undefined
        ? ''
        : `(${Math.abs(card.deltaPct / 100).toFixed(1)}%)`;
    return {
      key,
      label,
      display: format(value),
      deltaLabel: format(Math.abs(delta)),
      pct,
      arrow: delta > 0 ? '↑' : delta < 0 ? '↓' : '—',
      tone: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
      icon,
      color,
      bg,
    };
  };
  const count = (value: number) => String(value);
  const money = (value: number) => `¥${yuan(value)}`;
  return [
    build('total', '合同总数', s?.total, count, Document, '#165dff', '#e8f0ff'),
    build('performing', '执行中合同', s?.performing, count, VideoPlay, '#00b42a', '#e8ffea'),
    build('monthSigned', '本月签约金额', s?.monthSignedCents, money, Money, '#ff7d00', '#fff3e8'),
    build('warranty', '即将到期质保', undefined, count, Timer, '#722ed1', '#f1eaff'),
  ].map((card, index) => {
    if (index === 3) {
      return {
        ...card,
        display: String(s?.warrantyExpiringCount ?? 0),
        deltaLabel: '',
        pct: '',
        arrow: '—',
        tone: 'flat' as const,
      };
    }
    return card;
  });
});

function opportunityCell(row: ContractListItem): string {
  if (!row.opportunityTitle) return '—';
  return row.opportunityExtraCount > 0
    ? `${row.opportunityTitle} 等${row.opportunityExtraCount + 1}个`
    : row.opportunityTitle;
}

function openDetail(row: ContractPublic) {
  void router.push(`/contracts/${row.id}`);
}
</script>

<template>
  <div class="contracts-page">
    <header class="contracts-page__head">
      <div>
        <h1>合同</h1>
        <p>统一管理签约、执行、质保与回款关联</p>
      </div>
      <el-button v-if="canEdit" type="primary" data-testid="contract-create" @click="openCreate">
        <el-icon class="btn-icon"><Plus /></el-icon>新建合同
      </el-button>
    </header>

    <section class="stat-cards" data-testid="contract-stats">
      <div v-for="card in statCards" :key="card.key" class="stat-card">
        <span class="stat-card__icon" :style="{ color: card.color, background: card.bg }">
          <el-icon :size="22"><component :is="card.icon" /></el-icon>
        </span>
        <div class="stat-card__body">
          <span class="stat-card__label">{{ card.label }}</span>
          <strong class="stat-card__value">{{ card.display }}</strong>
          <span class="stat-card__delta">
            较上月
            <em :class="card.tone">{{ card.arrow }} {{ card.deltaLabel }}</em>
            <template v-if="card.pct"> {{ card.pct }}</template>
          </span>
        </div>
      </div>
    </section>

    <section class="filter-bar">
      <el-input
        :model-value="q"
        class="filter-bar__search"
        placeholder="搜索合同号 / 合同主题 / 客户机构"
        clearable
        :prefix-icon="Search"
        @update:model-value="setQuery({ q: $event || undefined, page: undefined })"
      />
      <el-select
        :model-value="statusFilter"
        class="filter-bar__select"
        placeholder="状态"
        clearable
        @update:model-value="setQuery({ status: $event || undefined, page: undefined })"
      >
        <el-option v-for="(label, key) in STATUS_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
      <el-autocomplete
        v-model="orgFilterLabel"
        class="filter-bar__org"
        :fetch-suggestions="searchOrganization"
        placeholder="所属机构"
        clearable
        @select="onPickOrgFilter"
        @clear="setQuery({ organizationUnitId: undefined, page: undefined })"
      />
      <el-select
        :model-value="ownerAccountId"
        class="filter-bar__select"
        placeholder="负责人"
        clearable
        @update:model-value="setQuery({ ownerAccountId: $event || undefined, page: undefined })"
      >
        <el-option
          v-for="option in ownerOptions"
          :key="option.id"
          :label="option.displayName"
          :value="String(option.id)"
        />
      </el-select>
      <el-date-picker
        :model-value="signDateRange"
        type="daterange"
        range-separator="—"
        start-placeholder="签约日期"
        end-placeholder="签约日期"
        value-format="YYYY-MM-DD"
        class="filter-bar__range"
        @update:model-value="signDateRange = $event"
      />
      <div class="filter-bar__spacer"></div>
      <el-button circle :icon="Refresh" title="刷新" @click="reload" />
      <el-button @click="resetFilters">重置筛选</el-button>
    </section>

    <section class="table-card">
      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
      <el-skeleton v-if="loading" :rows="6" animated />
      <el-empty v-else-if="items.length === 0" description="没有匹配的合同" />
      <el-table
        v-else
        :data="items"
        data-testid="contract-table"
        class="table-card__table"
        @row-click="openDetail"
      >
        <el-table-column prop="contractNo" label="合同号" width="130" />
        <el-table-column prop="title" label="标题" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">{{ row.title || '—' }}</template>
        </el-table-column>
        <el-table-column label="合同甲方" min-width="150" show-overflow-tooltip>
          <template #default="{ row }">{{ row.buyerName || '—' }}</template>
        </el-table-column>
        <el-table-column label="关联商机" min-width="150" show-overflow-tooltip>
          <template #default="{ row }">{{ opportunityCell(row) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="(STATUS_TAG_TYPES[row.status as string] ?? 'info') as 'info'">
              {{ STATUS_LABELS[row.status as string] ?? row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="合同金额（元）" width="130" align="right">
          <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
        </el-table-column>
        <el-table-column label="签约日期" width="110">
          <template #default="{ row }">{{ row.signDate ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="质保截止" width="110">
          <template #default="{ row }">{{ row.warrantyEnd ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="回款进度" width="130">
          <template #default="{ row }">
            <span class="pay-cell">
              <el-progress
                class="pay-cell__bar"
                :percentage="row.receivedPct"
                :stroke-width="6"
                :show-text="false"
              />
              <span class="pay-cell__text">{{ row.receivedPct }}%</span>
            </span>
          </template>
        </el-table-column>
        <el-table-column label="负责人" width="110">
          <template #default="{ row }">
            <span class="cell-owner">
              <span class="avatar" :style="{ background: avatarColor(row.ownerName) }">{{ row.ownerName.charAt(0) }}</span>
              {{ row.ownerName }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="90" fixed="right">
          <template #default="{ row }">
            <el-button link :icon="View" title="查看" @click.stop="openDetail(row)" />
            <el-button v-if="canEdit" link :icon="Edit" title="编辑" @click.stop="openDetail(row)" />
          </template>
        </el-table-column>
      </el-table>
      <div class="table-card__foot">
        <span class="table-card__total">共 {{ total }} 条</span>
        <el-pagination
          :current-page="page"
          :page-size="pageSize"
          :page-sizes="[10, 20, 50]"
          :total="total"
          background
          layout="sizes, prev, pager, next, jumper"
          @current-change="setQuery({ page: $event > 1 ? $event : undefined })"
          @size-change="setQuery({ pageSize: $event, page: undefined })"
        />
      </div>
    </section>

    <el-drawer v-model="editorOpen" title="新建合同" size="560px" data-testid="contract-drawer">
      <div class="drawer-body">
        <h4 class="section-title">基础信息</h4>
        <div class="form-grid">
          <div class="form-item">
            <label>合同主题</label>
            <el-input v-model="form.title" placeholder="可空" />
          </div>
          <div class="form-item">
            <label>合同甲方</label>
            <el-autocomplete
              v-model="form.buyerOrgLabel"
              :fetch-suggestions="searchOrganization"
              placeholder="搜索机构（可空）"
              style="width: 100%"
              @select="onPickBuyer"
            />
          </div>
          <div class="form-item">
            <label>关联销售机会</label>
            <el-autocomplete
              v-model="form.opportunityLabel"
              :fetch-suggestions="searchOpportunity"
              placeholder="搜索销售机会（可空）"
              style="width: 100%"
              @select="onPickOpportunity"
            />
          </div>
          <div class="form-item">
            <label>合同总金额（元）</label>
            <el-input v-model="form.amountCentsYuan" placeholder="可空；不填则按设备行加总" />
          </div>
          <div class="form-item">
            <label>质保起始</label>
            <el-date-picker
              v-model="form.warrantyStart"
              type="date"
              placeholder="选择日期"
              value-format="YYYY-MM-DD"
              style="width: 100%"
            />
          </div>
          <div class="form-item">
            <label>质保截止</label>
            <el-date-picker
              v-model="form.warrantyEnd"
              type="date"
              placeholder="选择日期"
              value-format="YYYY-MM-DD"
              style="width: 100%"
            />
          </div>
        </div>

        <h4 class="section-title">设备 / 产品</h4>
        <el-table :data="equipmentRows" size="small" class="drawer-table">
          <el-table-column label="产品名称" min-width="120">
            <template #default="{ row }">
              <el-input v-model="row.description" size="small" placeholder="名称" />
            </template>
          </el-table-column>
          <el-table-column label="品牌" width="84">
            <template #default="{ row }">
              <el-input v-model="row.brandSnapshot" size="small" />
            </template>
          </el-table-column>
          <el-table-column label="型号" width="84">
            <template #default="{ row }">
              <el-input v-model="row.modelSnapshot" size="small" />
            </template>
          </el-table-column>
          <el-table-column label="数量" width="62">
            <template #default="{ row }">
              <el-input v-model.number="row.quantity" size="small" type="number" />
            </template>
          </el-table-column>
          <el-table-column label="本合同成交价（元）" width="110">
            <template #default="{ row }">
              <el-input v-model="row.unitPriceYuan" size="small" />
            </template>
          </el-table-column>
          <el-table-column label="" width="40">
            <template #default="{ $index }">
              <el-button link type="danger" :icon="Close" @click="removeEquipmentRow($index)" />
            </template>
          </el-table-column>
        </el-table>
        <div class="drawer-links">
          <el-button link type="primary" :icon="Plus" @click="openProductPickerForNewRow">从产品库选择</el-button>
          <el-button link type="primary" :icon="Plus" @click="addEquipmentRow">添加一行</el-button>
        </div>

        <h4 class="section-title">快递 / 发货</h4>
        <el-table :data="shipmentRows" size="small" class="drawer-table">
          <el-table-column label="快递单号" min-width="120">
            <template #default="{ row }">
              <el-input v-model="row.trackingNo" size="small" placeholder="可空" />
            </template>
          </el-table-column>
          <el-table-column label="收件联系人" width="110">
            <template #default="{ row }">
              <el-input v-model="row.recipientContact" size="small" placeholder="可空" />
            </template>
          </el-table-column>
          <el-table-column label="收货地址" min-width="130">
            <template #default="{ row }">
              <el-input v-model="row.recipientAddress" size="small" placeholder="可空" />
            </template>
          </el-table-column>
          <el-table-column label="" width="40">
            <template #default="{ $index }">
              <el-button
                v-if="shipmentRows.length > 1"
                link
                type="danger"
                :icon="Close"
                @click="removeShipmentRow($index)"
              />
            </template>
          </el-table-column>
        </el-table>
        <div class="drawer-links">
          <el-button link type="primary" :icon="Plus" @click="addShipmentRow">添加发货记录</el-button>
        </div>
      </div>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" data-testid="contract-save" @click="onCreate">创建</el-button>
      </template>
    </el-drawer>

    <el-dialog v-model="productPickerOpen" title="从产品库选择" width="520px" append-to-body>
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
  </div>
</template>



<style scoped>
.contracts-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.contracts-page__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.contracts-page__head h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.03em;
}

.contracts-page__head p {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.btn-icon {
  margin-right: 4px;
}

.stat-cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}

.stat-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 18px;
  border: 0;
  border-right: 1px solid var(--rd-line);
  border-radius: 0;
  background: transparent;
}

.stat-card:last-child {
  border-right: 0;
}

.stat-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: var(--rd-accent-soft) !important;
  color: var(--rd-accent) !important;
}

.stat-card__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.stat-card__label {
  color: var(--rd-muted);
  font-size: 13px;
}

.stat-card__value {
  font-size: 21px;
  font-weight: 600;
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.stat-card__delta {
  color: var(--rd-muted);
  font-size: 12px;
}

.stat-card__delta em {
  font-style: normal;
  font-family: var(--rd-mono);
}

.stat-card__delta em.up {
  color: #00b42a;
}

.stat-card__delta em.down {
  color: var(--rd-alert);
}

.stat-card__delta em.flat {
  color: var(--rd-muted);
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}

.filter-bar__search {
  width: 240px;
}

.filter-bar__select {
  width: 110px;
}

.filter-bar__org {
  width: 170px;
}

.filter-bar__range {
  width: 240px;
}

.filter-bar__spacer {
  flex: 1;
}

.table-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  min-width: 0;
}

.table-card__table {
  width: 100%;
  cursor: pointer;
}

.table-card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.table-card__total {
  color: var(--rd-muted);
  font-size: 13px;
}

.pay-cell {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.pay-cell__bar {
  width: 56px;
}

.pay-cell__text {
  color: var(--rd-ink-soft);
  font-size: 12px;
  font-family: var(--rd-mono);
}

.cell-owner {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
}

.drawer-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-title {
  margin: 8px 0 2px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--rd-line);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}

.form-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.form-item label {
  color: var(--rd-ink-soft);
  font-size: 12px;
}

.drawer-table {
  width: 100%;
}

.drawer-links {
  display: flex;
  gap: 4px;
}

.drawer-links .el-button + .el-button {
  margin-left: 0;
}

.mt {
  margin-top: 8px;
}

@media (max-width: 1100px) {
  .stat-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .stat-card:nth-child(2) {
    border-right: 0;
  }

  .stat-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }
}

@media (max-width: 640px) {
  .stat-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .stat-card:nth-child(odd) {
    border-right: 1px solid var(--rd-line);
  }

  .stat-card:nth-child(even) {
    border-right: 0;
  }

  .stat-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }

  .stat-card:nth-child(n + 3) {
    border-bottom: 0;
  }

  .stat-card__icon {
    display: none;
  }

  .filter-bar__search,
  .filter-bar__org,
  .filter-bar__range {
    width: 100%;
  }
}
</style>
