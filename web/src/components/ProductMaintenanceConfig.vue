<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  MAINTENANCE_KIND_LABELS,
  productMaintenanceConfigSchema,
  type ProductMaintenanceItem,
} from '@ruiding/shared';
import {
  applyProductMaintenanceConfig,
  getProductMaintenanceConfig,
  saveProductMaintenanceConfig,
} from '../api/asset-maintenance';
import { formatApiError } from '../lib/api-error';
import { useAuthStore } from '../stores/auth';

const props = defineProps<{ productId?: number }>();
const draft = defineModel<ProductMaintenanceItem[]>({ default: () => [] });
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('system'));
const storedItems = ref<ProductMaintenanceItem[]>([]);
const items = computed({
  get: () => (props.productId === undefined ? draft.value : storedItems.value),
  set: (value: ProductMaintenanceItem[]) => {
    if (props.productId === undefined) draft.value = value;
    else storedItems.value = value;
  },
});
const rowVersion = ref(0);
const loading = ref(false);
const loaded = ref(false);
const busy = ref(false);
const error = ref('');
const dirty = ref(false);
let loadSequence = 0;
async function load() {
  const sequence = ++loadSequence;
  if (props.productId === undefined) {
    loading.value = false;
    loaded.value = true;
    error.value = '';
    return;
  }
  loading.value = true;
  loaded.value = false;
  error.value = '';
  try {
    const data = await getProductMaintenanceConfig(props.productId);
    if (sequence !== loadSequence) return;
    items.value = data.items;
    rowVersion.value = data.rowVersion;
    dirty.value = false;
    loaded.value = true;
  } catch (reason) {
    if (sequence === loadSequence) error.value = formatApiError(reason, '无法加载维护配置');
  } finally {
    if (sequence === loadSequence) loading.value = false;
  }
}
watch(() => props.productId, load, { immediate: true });
function add() {
  items.value.push({ title: '', kind: 'consumable', intervalMonths: null, enabled: true });
  dirty.value = true;
}
async function save() {
  if (props.productId === undefined) return;
  const parsed = productMaintenanceConfigSchema.safeParse({
    rowVersion: rowVersion.value,
    items: items.value,
  });
  if (!parsed.success) {
    ElMessage.warning(parsed.error.issues[0]?.message ?? '请检查维护配置');
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const data = await saveProductMaintenanceConfig(
      props.productId,
      parsed.data.rowVersion,
      parsed.data.items,
    );
    items.value = data.items;
    rowVersion.value = data.rowVersion;
    dirty.value = false;
    ElMessage.success('维护配置已保存，新设备自动带入；存量设备也可立即批量带入');
  } catch (reason) {
    error.value = formatApiError(reason, '保存失败，请重新加载后重试');
  } finally {
    busy.value = false;
  }
}
async function apply() {
  if (props.productId === undefined) return;
  busy.value = true;
  error.value = '';
  let imported = 0;
  try {
    let cursor = 0;
    while (true) {
      const batch = await applyProductMaintenanceConfig(props.productId, cursor);
      imported += batch.importedPlans;
      cursor = batch.afterAssetId;
      if (!batch.hasMore) break;
    }
    ElMessage.success(`已带入 ${imported} 个维护项目；已有计划的设备已跳过`);
  } catch (reason) {
    error.value = `本次已带入 ${imported} 个项目，可安全重试。${formatApiError(reason, '带入未完成')}`;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="product-maintenance" aria-label="型号维护配置">
    <h3>维护配置 <el-tag type="info" size="small">选填</el-tag></h3>
    <p class="config-help">
      {{
        productId === undefined
          ? '可在新建时设置标准项目和周期，与产品一起保存；也可留空，之后在产品详情补充。'
          : '统一设置本型号的标准周期。新设备自动带入，存量设备每日补齐，也可立即批量带入。设备各自从质保起始日计算，带入后可单独调整。'
      }}
    </p>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon>
      <el-button link :disabled="busy" @click="load">重新加载</el-button>
    </el-alert>
    <el-skeleton v-if="loading" :rows="3" animated />
    <template v-else>
      <el-form :disabled="!canEdit || busy" label-position="top" @change="dirty = true">
        <el-empty
          v-if="!items.length"
          description="未配置维护项目，不影响其他业务"
          :image-size="55"
        />
        <div v-for="(item, index) in items" :key="index" class="config-row">
          <el-form-item label="项目名称"
            ><el-input
              v-model="item.title"
              maxlength="100"
              placeholder="如：滤膜更换"
              @input="dirty = true"
          /></el-form-item>
          <el-form-item label="类型"
            ><el-select v-model="item.kind" @change="dirty = true"
              ><el-option
                v-for="(label, kind) in MAINTENANCE_KIND_LABELS"
                :key="kind"
                :label="label"
                :value="kind" /></el-select
          ></el-form-item>
          <el-form-item label="周期（月，选填）"
            ><el-input-number
              :model-value="item.intervalMonths ?? undefined"
              :min="1"
              :max="240"
              :precision="0"
              controls-position="right"
              @update:model-value="
                item.intervalMonths = $event ?? null;
                dirty = true;
              "
          /></el-form-item>
          <el-form-item label="提醒"
            ><el-switch v-model="item.enabled" aria-label="启用该项目提醒" @change="dirty = true"
          /></el-form-item>
          <el-button
            v-if="canEdit"
            link
            type="danger"
            @click="
              items.splice(index, 1);
              dirty = true;
            "
            >移除</el-button
          >
        </div>
      </el-form>
      <p class="config-help">
        周期留空可保存，暂不提醒。仅首次带入无任何维护计划的设备；包括已归档计划在内，已有计划一律不覆盖、不补项、不重置。修改型号配置仅影响后续首次带入。
      </p>
      <div v-if="canEdit" class="config-actions">
        <el-button :disabled="busy || !loaded || items.length >= 20" @click="add"
          >添加标准项目</el-button
        >
        <el-button
          v-if="productId !== undefined"
          type="primary"
          :loading="busy"
          :disabled="!loaded"
          @click="save"
          >保存配置</el-button
        >
        <el-button
          v-if="productId !== undefined && auth.canEdit('asset')"
          :disabled="busy || dirty || !items.length || !loaded"
          @click="apply"
          >带入未配置设备</el-button
        >
      </div>
    </template>
  </section>
</template>

<style scoped>
.product-maintenance {
  margin-top: 24px;
  padding-top: 16px;
  border-top: 1px solid var(--el-border-color-light);
}
.product-maintenance h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
}
.config-help {
  color: var(--rd-muted);
  font-size: 13px;
  line-height: 1.7;
}
.config-row {
  display: grid;
  grid-template-columns: minmax(140px, 1fr) 125px 140px 44px 32px;
  align-items: center;
  gap: 12px;
}
.config-row .el-input-number {
  width: 100%;
}
.config-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
@media (max-width: 767px) {
  .config-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }

  .config-row > :first-child {
    grid-column: 1 / -1;
  }

  .config-row > * {
    min-width: 0;
  }
}
</style>
