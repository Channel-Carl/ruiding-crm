<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { SERVICE_CASE_TYPE_LABELS } from '@ruiding/shared';
import {
  createServiceCase,
  listServiceCaseAssetOptions,
  type ServiceCaseAssetOption,
} from '../api/service-case';
import { formatApiError } from '../lib/api-error';
import { serviceScheduleUtc } from '../lib/service-schedule';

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

const loadingOptions = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const options = ref<ServiceCaseAssetOption[]>([]);
const optionMap = ref(new Map<number, ServiceCaseAssetOption>());
const initialContractOptions = ref<ServiceCaseAssetOption[]>([]);
const optionRequestId = ref(0);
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
function toggleAsset(assetId: number) {
  form.value.assetIds = form.value.assetIds.includes(assetId)
    ? form.value.assetIds.filter((id) => id !== assetId)
    : [...form.value.assetIds, assetId];
}

function optionLabel(item: ServiceCaseAssetOption): string {
  const contract = item.contractNo ?? '无合同设备';
  const serial = item.serialNo || '序列号未填写';
  return `${contract}｜${item.brand} ${item.model}｜${serial}`;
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

async function submit() {
  if (!form.value.assetIds.length) {
    errorMessage.value = '请至少选择一台服务设备';
    return;
  }
  saving.value = true;
  errorMessage.value = '';
  try {
    const created = await createServiceCase({
      assetIds: form.value.assetIds,
      type: form.value.type,
      subject: form.value.subject.trim() || '未填主题',
      problemDescription: form.value.problemDescription.trim() || '未填写',
      scheduledAt: serviceScheduleUtc(form.value.scheduledAt),
      isOnline: form.value.isOnline,
      province: form.value.isOnline === false ? form.value.province.trim() || null : null,
      city: form.value.isOnline === false ? form.value.city.trim() || null : null,
      address: form.value.isOnline === false ? form.value.address.trim() || null : null,
    });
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
  border: 1px solid #dbe7f7;
  border-radius: 8px;
  background: #f7faff;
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
  background: #fff;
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
.service-create-form {
  max-height: min(68vh, 680px);
  overflow-y: auto;
  padding-right: 4px;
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
  background: #f8faff;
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
