<script setup lang="ts">
import {
  listServiceContacts,
  fetchServiceOrganizationSuggestions,
  createServiceContact,
  createServiceOrganization,
} from '../api/service-case';
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  SERVICE_CASE_TYPE_LABELS,
  createServiceCaseRequestSchema,
  formatZodIssues,
  type OrganizationUnitPublic,
  type ProductPublic,
} from '@ruiding/shared';
import {
  createServiceCase,
  listServiceCaseAssetOptions,
  type ServiceCaseAssetOption,
} from '../api/service-case';
import { formatApiError } from '../lib/api-error';
import { type OrgSearchOption } from '../lib/org-search';
import { serviceScheduleUtc } from '../lib/service-schedule';
import ProductPicker from './ProductPicker.vue';
import ProductQuickCreateDialog from './ProductQuickCreateDialog.vue';
import OrgQuickCreateDialog from './OrgQuickCreateDialog.vue';
import ContactPicker from './ContactPicker.vue';
import ContactQuickCreateDialog from './ContactQuickCreateDialog.vue';
import type { ContactDetail } from '../api/contact';

const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    initialContractId?: number;
    initialAssetId?: number;
  }>(),
  { initialContractId: undefined, initialAssetId: undefined },
);

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  created: [value: Awaited<ReturnType<typeof createServiceCase>>];
}>();

type CreateMode = 'existing' | 'noContract';

const loadingOptions = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const options = ref<ServiceCaseAssetOption[]>([]);
const optionMap = ref(new Map<number, ServiceCaseAssetOption>());
const initialContractOptions = ref<ServiceCaseAssetOption[]>([]);
const optionRequestId = ref(0);
const mode = ref<CreateMode>('existing');
const productId = ref<number | null>(null);
const serialNo = ref('');
const legacyContractNo = ref('');
const customerId = ref<number | null>(null);
const customerLabel = ref('');
const quickProductOpen = ref(false);
const quickCustomerOpen = ref(false);
const contactId = ref<number | null>(null);
const contactLabel = ref('');
const quickContactOpen = ref(false);
const form = ref({
  assetIds: [] as number[],
  type: 'other',
  subject: '',
  problemDescription: '',
  scheduledAt: '',
  isOnline: null as boolean | null,
  province: '',
  city: '',
  address: '',
});

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const selectedOptions = computed(() =>
  form.value.assetIds
    .map((id) => optionMap.value.get(id))
    .filter((item): item is ServiceCaseAssetOption => Boolean(item)),
);
const effectiveOrgId = computed(() => {
  if (mode.value === 'noContract') return customerId.value;
  return selectedOptions.value[0]?.customerOrganizationUnitId ?? null;
});
const effectiveOrgLabel = computed(() => {
  if (mode.value === 'noContract') return customerLabel.value;
  return selectedOptions.value[0]?.customerName ?? '';
});
function toggleAsset(assetId: number) {
  form.value.assetIds = form.value.assetIds.includes(assetId)
    ? form.value.assetIds.filter((id) => id !== assetId)
    : [...form.value.assetIds, assetId];
}

function optionLabel(item: ServiceCaseAssetOption): string {
  const contract = item.contractNo ?? '无合同设备';
  const serial = item.serialNo || '序列号未填写';
  const customer = item.contractId === null ? `｜${item.customerName}` : '';
  return `${contract}${customer}｜${item.brand} ${item.model}｜${serial}`;
}

function rememberOptions(items: ServiceCaseAssetOption[]) {
  const next = new Map(optionMap.value);
  for (const item of items) next.set(item.assetId, item);
  optionMap.value = next;
}

async function loadOptions(query = '') {
  const requestId = ++optionRequestId.value;
  const keyword = query.trim();
  loadingOptions.value = true;
  try {
    const data = await listServiceCaseAssetOptions({
      q: keyword || undefined,
      contractId: keyword ? undefined : props.initialContractId,
      pageSize: 100,
    });
    if (requestId !== optionRequestId.value) return;
    // 远程搜索必须替换候选项，不能把上一轮关键词的结果继续留在下拉列表。
    // 已选设备仍保存在 optionMap 中，供下方摘要稳定展示。
    rememberOptions(data.items);
    options.value = data.items;
    if (!keyword && props.initialContractId) initialContractOptions.value = data.items;
  } catch (error) {
    if (requestId === optionRequestId.value) {
      errorMessage.value = formatApiError(error, '无法加载设备');
    }
  } finally {
    if (requestId === optionRequestId.value) loadingOptions.value = false;
  }
}

async function initialize() {
  errorMessage.value = '';
  options.value = [];
  optionMap.value = new Map();
  initialContractOptions.value = [];
  mode.value = 'existing';
  productId.value = null;
  serialNo.value = '';
  legacyContractNo.value = '';
  customerId.value = null;
  customerLabel.value = '';
  contactId.value = null;
  contactLabel.value = '';
  form.value = {
    assetIds: [],
    type: 'other',
    subject: '',
    problemDescription: '',
    scheduledAt: '',
    isOnline: null,
    province: '',
    city: '',
    address: '',
  };
  await loadOptions();
  if (props.initialAssetId) {
    const data = await listServiceCaseAssetOptions({ assetId: props.initialAssetId, pageSize: 1 });
    rememberOptions(data.items);
    options.value = [
      ...data.items,
      ...options.value.filter((item) => item.assetId !== props.initialAssetId),
    ];
    if (data.items[0]) form.value.assetIds = [data.items[0].assetId];
  } else if (options.value.length === 1) {
    form.value.assetIds = [options.value[0]!.assetId];
  }
}

watch(
  () => props.modelValue,
  (value) => {
    if (value) void initialize();
  },
);

function switchMode(next: CreateMode) {
  mode.value = next;
  errorMessage.value = '';
}

function onCustomerInput(value: string) {
  customerLabel.value = value;
  if (customerId.value) customerId.value = null;
}

function onPickCustomer(item: OrgSearchOption) {
  customerId.value = item.id;
  customerLabel.value = item.value;
}

function onCustomerCreated(org: OrganizationUnitPublic) {
  customerId.value = org.id;
  customerLabel.value = org.name;
}

function onProductCreated(product: ProductPublic) {
  productId.value = product.id;
}

function onContactCreated(contact: ContactDetail) {
  contactId.value = contact.id;
  contactLabel.value = contact.name;
}

async function submit() {
  if (mode.value === 'existing' && !form.value.assetIds.length) {
    errorMessage.value = '请至少选择一台服务设备';
    return;
  }
  if (mode.value === 'noContract' && !productId.value) {
    errorMessage.value = '请选择产品型号';
    return;
  }
  saving.value = true;
  errorMessage.value = '';
  try {
    const parsed = createServiceCaseRequestSchema.safeParse({
      ...(mode.value === 'noContract'
        ? {
            newDevice: {
              productId: productId.value,
              serialNo: serialNo.value.trim() || null,
              customerOrganizationUnitId: customerId.value,
            },
            legacyContractNo: legacyContractNo.value.trim() || null,
          }
        : { assetIds: form.value.assetIds }),
      type: form.value.type,
      reportedByContactId: contactId.value,
      subject: form.value.subject.trim() || '未填主题',
      problemDescription: form.value.problemDescription.trim() || '未填写',
      scheduledAt: serviceScheduleUtc(form.value.scheduledAt),
      isOnline: form.value.isOnline,
      province: form.value.isOnline === false ? form.value.province.trim() || null : null,
      city: form.value.isOnline === false ? form.value.city.trim() || null : null,
      address: form.value.isOnline === false ? form.value.address.trim() || null : null,
    });
    if (!parsed.success) {
      errorMessage.value = formatZodIssues(parsed.error.issues).message;
      return;
    }
    const created = await createServiceCase(parsed.data);
    const withWarnings = created as typeof created & { schedulingWarnings?: string[] };
    if (withWarnings.schedulingWarnings?.length) {
      ElMessage.warning(withWarnings.schedulingWarnings.join('；'));
    }
    emit('created', created);
    emit('update:modelValue', false);
  } catch (error) {
    errorMessage.value = formatApiError(error, '创建售后失败');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-dialog v-model="open" title="发起售后服务" width="680px" append-to-body destroy-on-close>
    <el-alert
      v-if="errorMessage"
      :title="errorMessage"
      type="error"
      :closable="false"
      show-icon
      class="dialog-alert"
    />
    <el-form label-position="top" class="service-create-form">
      <el-form-item label="售后来源">
        <el-radio-group :model-value="mode" @update:model-value="switchMode($event as CreateMode)">
          <el-radio-button value="existing">选择合同或已有设备</el-radio-button>
          <el-radio-button value="noContract">没有合同，新建设备</el-radio-button>
        </el-radio-group>
      </el-form-item>

      <template v-if="mode === 'existing'">
        <section v-if="initialContractOptions.length" class="contract-context">
          <div>
            <strong>{{ initialContractOptions[0]?.contractNo }}</strong>
            <span>
              {{ initialContractOptions[0]?.buyerName || '甲方未填写' }} ·
              {{ initialContractOptions[0]?.endUserName || '实际使用者未填写' }}
            </span>
          </div>
          <button
            v-for="item in initialContractOptions"
            :key="item.assetId"
            type="button"
            class="contract-asset-choice"
            :class="{ selected: form.assetIds.includes(item.assetId) }"
            @click="toggleAsset(item.assetId)"
          >
            <span>{{ item.brand }} {{ item.model }}</span>
            <small>{{ item.serialNo || '序列号未填写' }}</small>
          </button>
        </section>
        <el-form-item label="服务设备">
          <el-select
            v-model="form.assetIds"
            multiple
            filterable
            remote
            collapse-tags
            collapse-tags-tooltip
            :max-collapse-tags="3"
            :remote-method="loadOptions"
            :loading="loadingOptions"
            placeholder="搜索合同号、甲方、实际使用者、型号或序列号"
            style="width: 100%"
          >
            <el-option
              v-for="item in options"
              :key="item.assetId"
              :label="optionLabel(item)"
              :value="item.assetId"
            />
          </el-select>
        </el-form-item>

        <div v-if="selectedOptions.length" class="selected-assets">
          <div v-for="item in selectedOptions" :key="item.assetId" class="selected-asset">
            <strong>{{ item.contractNo || '无合同设备' }}</strong>
            <span
              >{{ item.buyerName || '甲方未填写' }} · {{ item.endUserName || '使用者未填写' }}</span
            >
            <span>{{ item.brand }} {{ item.model }} · {{ item.serialNo || '序列号未填写' }}</span>
          </div>
        </div>
      </template>

      <template v-else>
        <el-form-item label="客户" required>
          <div class="inline-field">
            <el-autocomplete
              v-model="customerLabel"
              :fetch-suggestions="fetchServiceOrganizationSuggestions"
              placeholder="搜索客户名称"
              clearable
              style="flex: 1"
              @input="onCustomerInput"
              @select="onPickCustomer"
            />
            <el-button @click="quickCustomerOpen = true">新建客户</el-button>
          </div>
        </el-form-item>
        <el-form-item label="产品型号" required>
          <ProductPicker v-model="productId" placeholder="搜索品牌、型号或产品名称" />
          <el-button link type="primary" class="inline-link" @click="quickProductOpen = true">
            找不到？新建产品
          </el-button>
        </el-form-item>
        <div class="form-row">
          <el-form-item label="序列号（选填）" class="grow">
            <el-input v-model="serialNo" maxlength="100" placeholder="没有可不填" />
          </el-form-item>
          <el-form-item label="历史合同号/备注（选填）" class="grow">
            <el-input
              v-model="legacyContractNo"
              maxlength="200"
              placeholder="例如 2025 年原合同号"
            />
          </el-form-item>
        </div>
        <el-alert
          class="new-device-hint"
          type="info"
          :closable="false"
          show-icon
          title="提交后会在设备台账自动建一条“客户口述”设备，并关联到本售后。"
        />
      </template>

      <el-form-item label="联系人" required>
        <div class="inline-field">
          <ContactPicker
            v-model="contactId"
            v-model:label="contactLabel"
            :search-contacts="listServiceContacts"
            :organization-unit-id="effectiveOrgId"
            allow-global
            placeholder="搜索联系人姓名"
            style="flex: 1"
          />
          <el-button @click="quickContactOpen = true">新建联系人</el-button>
        </div>
      </el-form-item>

      <div class="form-row">
        <el-form-item label="服务主题" class="grow">
          <el-input v-model="form.subject" placeholder="可空" />
        </el-form-item>
        <el-form-item label="服务内容">
          <el-select v-model="form.type" style="width: 150px">
            <el-option
              v-for="(label, key) in SERVICE_CASE_TYPE_LABELS"
              :key="key"
              :label="label"
              :value="key"
            />
          </el-select>
        </el-form-item>
      </div>

      <div class="form-row">
        <el-form-item label="预约服务时间" class="grow">
          <el-date-picker
            v-model="form.scheduledAt"
            type="datetime"
            format="YYYY/MM/DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm:ss"
            placeholder="选择日期和时间（可空）"
            popper-class="rd-date-popper"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="服务方式">
          <el-select v-model="form.isOnline" clearable placeholder="可空" style="width: 150px">
            <el-option label="远程指导" :value="true" />
            <el-option label="现场服务" :value="false" />
          </el-select>
        </el-form-item>
      </div>

      <template v-if="form.isOnline === false">
        <div class="form-row">
          <el-form-item label="省份" class="grow"
            ><el-input v-model="form.province"
          /></el-form-item>
          <el-form-item label="城市" class="grow"><el-input v-model="form.city" /></el-form-item>
        </div>
        <el-form-item label="详细地址"><el-input v-model="form.address" /></el-form-item>
      </template>

      <el-form-item label="问题或服务说明">
        <el-input v-model="form.problemDescription" type="textarea" :rows="4" placeholder="可空" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="open = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="submit">创建售后</el-button>
    </template>
  </el-dialog>

  <ProductQuickCreateDialog
    v-model="quickProductOpen"
    context="售后设备"
    @created="onProductCreated"
  />
  <OrgQuickCreateDialog
    v-model="quickCustomerOpen"
    :create-organization="createServiceOrganization"
    context="售后客户"
    :initial-name="customerLabel"
    @created="onCustomerCreated"
  />
  <ContactQuickCreateDialog
    v-model="quickContactOpen"
    :submit-contact="createServiceContact"
    :fetch-organizations="fetchServiceOrganizationSuggestions"
    context="售后联系人"
    :initial-name="contactLabel"
    :default-org-id="effectiveOrgId ?? undefined"
    :default-org-label="effectiveOrgLabel"
    @created="onContactCreated"
  />
</template>

<style scoped>
.dialog-alert {
  margin-bottom: 14px;
}
.contract-context {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 14px;
  padding: 12px;
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  background: var(--rd-surface-subtle);
}
.contract-context > div {
  display: grid;
  grid-column: 1 / -1;
  gap: 2px;
}
.contract-context > div span {
  color: var(--rd-muted);
  font-size: 12px;
}
.contract-asset-choice {
  display: grid;
  gap: 3px;
  padding: 8px 10px;
  border: 1px solid var(--rd-line);
  border-radius: 6px;
  background: var(--rd-paper-raised);
  color: var(--rd-ink);
  text-align: left;
  cursor: pointer;
}
.contract-asset-choice.selected {
  border-color: var(--rd-accent);
  box-shadow: inset 0 0 0 1px var(--rd-accent);
}
.contract-asset-choice small {
  color: var(--rd-muted);
}
.inline-field {
  display: flex;
  gap: 8px;
  width: 100%;
}
.inline-link {
  align-self: flex-start;
  margin-top: 4px;
}
.new-device-hint {
  margin-bottom: 14px;
}
.form-row {
  display: flex;
  gap: 12px;
}
.grow {
  flex: 1;
}
.selected-assets {
  display: grid;
  gap: 6px;
  margin: -4px 0 14px;
}
.selected-asset {
  display: grid;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--rd-line);
  border-radius: 6px;
  background: var(--rd-surface-subtle);
}
.selected-asset strong {
  color: var(--rd-ink);
  font-size: 12px;
}
.selected-asset span {
  color: var(--rd-muted);
  font-size: 12px;
}
@media (max-width: 640px) {
  .form-row {
    display: block;
  }
}
</style>
