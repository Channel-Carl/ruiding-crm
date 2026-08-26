<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import type { ContractPublic, ProductPublic } from '@ruiding/shared';
import { createContract, listContracts, putItems, putParties, putShipments } from '../../api/contract';
import { searchOrgs } from '../../api/organization';
import { listOpps } from '../../api/opportunity';
import { listProducts, createProduct } from '../../api/catalog';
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

const items = ref<ContractPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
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
const page = computed(() => Number(route.query.page ?? '1') || 1);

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
      page: page.value,
      pageSize: 20,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载合同';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch([q, statusFilter, page], load);

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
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
  equipmentRows.value.splice(index, 1);
}

function openProductPicker(index: number) {
  productPickerRow.value = index;
  productSearchQ.value = '';
  productHits.value = [];
  productPickerOpen.value = true;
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

const STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  signed: '已签署',
  performing: '执行中',
  completed: '已完成',
  cancelled: '已作废',
};
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>合同</span>
        <el-button v-if="canEdit" type="primary" @click="openCreate">新建合同</el-button>
      </div>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索编号/标题"
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-select :model-value="statusFilter" placeholder="状态" clearable @update:model-value="setQuery({ status: $event ?? '', page: 1 })">
        <el-option v-for="(label, key) in STATUS_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="items.length === 0" description="没有匹配的合同" />
    <el-table v-else :data="items" @row-click="(row: ContractPublic) => router.push(`/contracts/${row.id}`)">
      <el-table-column prop="contractNo" label="合同号" width="140" />
      <el-table-column prop="title" label="标题" min-width="200" />
      <el-table-column label="状态" width="100">
        <template #default="{ row }">{{ STATUS_LABELS[row.status as string] ?? row.status }}</template>
      </el-table-column>
      <el-table-column label="金额（元）" width="130">
        <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
      </el-table-column>
      <el-table-column prop="signDate" label="签约日期" width="120">
        <template #default="{ row }">{{ row.signDate ?? '—' }}</template>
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

    <el-dialog v-model="editorOpen" title="新建合同" width="760px">
      <el-form label-position="top">
        <el-form-item label="合同主题"><el-input v-model="form.title" placeholder="可空" /></el-form-item>
        <el-form-item label="合同甲方">
          <el-autocomplete
            v-model="form.buyerOrgLabel"
            :fetch-suggestions="searchOrganization"
            placeholder="搜索机构（可空）"
            @select="onPickBuyer"
          />
        </el-form-item>
        <el-form-item label="关联销售机会">
          <el-autocomplete
            v-model="form.opportunityLabel"
            :fetch-suggestions="searchOpportunity"
            placeholder="搜索销售机会（可空）"
            @select="onPickOpportunity"
          />
        </el-form-item>
        <el-form-item label="合同总金额（元）">
          <el-input v-model="form.amountCentsYuan" placeholder="可空；不填则按设备行加总" />
        </el-form-item>
        <el-form-item label="质保起始"><el-input v-model="form.warrantyStart" placeholder="YYYY-MM-DD，可空" /></el-form-item>
        <el-form-item label="质保截止"><el-input v-model="form.warrantyEnd" placeholder="YYYY-MM-DD，可空" /></el-form-item>
      </el-form>

      <h4>设备 / 产品</h4>
      <p class="hint">可从产品库选择；找不到就新建。同一仪器在本合同的成交价单独填写。序列号签署后在设备台账补。</p>
      <el-table :data="equipmentRows" size="small">
        <el-table-column label="产品名称" min-width="160">
          <template #default="{ row }">
            <el-input v-model="row.description" size="small" placeholder="名称" />
          </template>
        </el-table-column>
        <el-table-column label="品牌" width="100">
          <template #default="{ row }">
            <el-input v-model="row.brandSnapshot" size="small" />
          </template>
        </el-table-column>
        <el-table-column label="型号" width="100">
          <template #default="{ row }">
            <el-input v-model="row.modelSnapshot" size="small" />
          </template>
        </el-table-column>
        <el-table-column label="数量" width="70">
          <template #default="{ row }">
            <el-input v-model.number="row.quantity" size="small" type="number" />
          </template>
        </el-table-column>
        <el-table-column label="本合同成交价（元）" width="130">
          <template #default="{ row }">
            <el-input v-model="row.unitPriceYuan" size="small" />
          </template>
        </el-table-column>
        <el-table-column label="" width="150">
          <template #default="{ $index }">
            <el-button size="small" link type="primary" @click="openProductPicker($index)">从产品库选</el-button>
            <el-button size="small" link type="danger" @click="removeEquipmentRow($index)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-button class="mt" size="small" @click="addEquipmentRow">加一个设备</el-button>

      <h4>快递 / 发货</h4>
      <p class="hint">可空；可添加多条。收件联系人可与合同联系人不同。</p>
      <el-table :data="shipmentRows" size="small">
        <el-table-column label="快递单号" min-width="140">
          <template #default="{ row }">
            <el-input v-model="row.trackingNo" size="small" placeholder="可空" />
          </template>
        </el-table-column>
        <el-table-column label="收件联系人" width="120">
          <template #default="{ row }">
            <el-input v-model="row.recipientContact" size="small" placeholder="可空" />
          </template>
        </el-table-column>
        <el-table-column label="收货地址" min-width="180">
          <template #default="{ row }">
            <el-input v-model="row.recipientAddress" size="small" placeholder="可空" />
          </template>
        </el-table-column>
        <el-table-column label="" width="70">
          <template #default="{ $index }">
            <el-button
              v-if="shipmentRows.length > 1"
              size="small"
              link
              type="danger"
              @click="removeShipmentRow($index)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-button class="mt" size="small" @click="addShipmentRow">添加发货记录</el-button>

      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreate">创建</el-button>
      </template>
    </el-dialog>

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
  </el-card>
</template>

<style scoped>
.header-row,
.filters {
  display: flex;
  gap: 12px;
  align-items: center;
}
.header-row {
  justify-content: space-between;
  margin-bottom: 0;
}
.filters {
  margin-bottom: 12px;
}
h4 {
  margin: 16px 0 4px;
  font-size: 14px;
  font-weight: 600;
}
.hint {
  margin: 0 0 8px;
  color: var(--rd-muted);
  font-size: 12px;
}
.mt {
  margin-top: 8px;
}
</style>
