<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, reactive, ref } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  businessAccountingBaselines,
  businessParameterDefinitions,
  businessParameterGroups,
  parseBusinessParameterValue,
  type BusinessParameterSnapshot,
  type BusinessParameterValue,
  type BusinessParameterGroup,
} from '@ruiding/shared';
import { listProducts } from '../../api/catalog';
import type { ProductPublic } from '@ruiding/shared';
import { getBusinessParameters, saveBusinessParameters } from '../../api/business-parameters';
import { setEffectiveParameters } from '../../stores/business-parameters';
import { formatApiError } from '../../lib/api-error';
import ModuleNavTabs from '../../components/ModuleNavTabs.vue';
import { SYSTEM_TABS } from './system-tabs';
const products = ref<ProductPublic[]>([]);
const productId = ref<number>();
const productStock = ref(0);
function addProductStock(key: string) {
  if (!productId.value) return;
  draft[key] = { ...(draft[key] as Record<string, number>), [productId.value]: productStock.value };
}
function removeProductStock(key: string, id: string) {
  const next = { ...(draft[key] as Record<string, number>) };
  delete next[id];
  draft[key] = next;
}
const snapshot = ref<BusinessParameterSnapshot>();
const draft = reactive<Record<string, BusinessParameterValue>>({});
const search = ref('');
const group = ref<BusinessParameterGroup>('notification');
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const fields = computed(() =>
  businessParameterDefinitions.filter(
    (d) => d.group === group.value && `${d.label} ${d.key}`.includes(search.value.trim()),
  ),
);
const dirtyKeys = computed(() =>
  businessParameterDefinitions
    .filter((d) => JSON.stringify(draft[d.key]) !== JSON.stringify(snapshot.value?.values[d.key]))
    .map((d) => d.key),
);
const changed = computed(() =>
  dirtyKeys.value.filter(
    (key) => businessParameterDefinitions.find((d) => d.key === key)?.group === group.value,
  ),
);
const reason = ref('');
function display(value: BusinessParameterValue | undefined) {
  return value === null
    ? '未配置'
    : Array.isArray(value)
      ? value.join('、')
      : typeof value === 'object'
        ? JSON.stringify(value)
        : value === true
          ? '开启'
          : value === false
            ? '关闭'
            : String(value ?? '');
}
const labels: Record<string, string> = {
  yuan: '元',
  wan: '万元',
  permitted: '有业务查看权限的账号',
  responsible: '业务负责人',
  admin: '管理员',
  responsible_and_admin: '负责人及管理员',
  end_user: '最终用户',
  buyer: '买方',
  month: '月',
  quarter: '季度',
  year: '年',
  last12months: '近12个月',
  active: '未归档',
  all: '全部',
  signed: '已签署',
  performing: '履行中',
  completed: '已完成',
  optional: '选填',
  warning: '提示补充',
  required: '动作时必填',
  ascending: '升序',
  descending: '降序',
};
const actionLabels: Record<string, string> = {
  contact: '联系人',
  opportunity: '商机',
  contract: '合同',
  procurement: '采购',
  delivery: '发货',
  service: '售后',
  create: '新建',
  update: '编辑',
  sign: '签署',
  receive: '登记签收',
  action: '记录处理',
};
function parameterLabel(label: string) {
  return label.replace(
    /^(contact|opportunity|contract|procurement|delivery|service)\.(create|update|sign|receive|action)/,
    (_, object, action) => `${actionLabels[object]} · ${actionLabels[action]}`,
  );
}
function optionLabel(value: string | number, label: string) {
  return labels[String(value)] ?? label;
}
function selectValue(key: string) {
  return draft[key] as string | number;
}
async function load() {
  loading.value = true;
  error.value = '';
  try {
    const data = await getBusinessParameters();
    snapshot.value = data;
    Object.assign(draft, structuredClone(data.values));
    const allProducts: ProductPublic[] = [];
    let page = 1;
    let total = 0;
    do {
      const result = await listProducts({ page, pageSize: 100 });
      allProducts.push(...result.items);
      total = result.total;
      page++;
    } while (allProducts.length < total);
    products.value = allProducts;
  } catch (e) {
    error.value = formatApiError(e, '业务参数加载失败，请重试');
  } finally {
    loading.value = false;
  }
}
function resetGroup() {
  for (const d of businessParameterDefinitions.filter((d) => d.group === group.value))
    draft[d.key] = structuredClone(d.defaultValue);
}
async function save() {
  if (!snapshot.value || !changed.value.length) return;
  try {
    const changes: Record<string, BusinessParameterValue> = {};
    for (const key of changed.value) changes[key] = parseBusinessParameterValue(key, draft[key]);
    if (!reason.value.trim()) {
      ElMessage.warning('请填写修改原因');
      return;
    }
    const diff = changed.value
      .map(
        (key) =>
          `${businessParameterDefinitions.find((d) => d.key === key)!.label}：${display(snapshot.value!.values[key])} → ${display(draft[key])}`,
      )
      .join('；');
    await ElMessageBox.confirm(`${diff}。仅按每项生效说明应用，不改写历史单据。`, '确认本组修改', {
      confirmButtonText: '保存修改',
      cancelButtonText: '继续编辑',
    });
    saving.value = true;
    error.value = '';
    const data = await saveBusinessParameters({
      group: group.value,
      changes,
      expectedTokens: Object.fromEntries(
        changed.value.map((key) => [key, snapshot.value!.tokens[key] ?? null]),
      ),
      reason: reason.value,
      requestId: crypto.randomUUID(),
    });
    // Preserve unsaved edits in other groups.
    for (const key of changed.value) draft[key] = structuredClone(data.values[key]!);
    snapshot.value = data;
    setEffectiveParameters(data.values);
    reason.value = '';
    ElMessage.success('参数已保存');
  } catch (e) {
    if (e !== 'cancel' && e !== 'close')
      error.value = formatApiError(e, e instanceof Error ? e.message : '保存失败，请重试');
  } finally {
    saving.value = false;
  }
}
async function canLeave() {
  if (!snapshot.value || !dirtyKeys.value.length) return true;
  try {
    await ElMessageBox.confirm('有尚未保存的参数，离开将丢失这些修改。', '未保存修改', {
      confirmButtonText: '放弃修改并离开',
      cancelButtonText: '继续编辑',
    });
    return true;
  } catch {
    return false;
  }
}
onBeforeRouteLeave(canLeave);
function beforeUnload(event: BeforeUnloadEvent) {
  if (snapshot.value && dirtyKeys.value.length) {
    event.preventDefault();
    event.returnValue = '';
  }
}
onMounted(() => {
  void load();
  window.addEventListener('beforeunload', beforeUnload);
});
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));
</script>
<template>
  <div class="parameters-page">
    <ModuleNavTabs :tabs="SYSTEM_TABS" />
    <header>
      <div>
        <h1>业务参数</h1>
        <p>调整平台默认值、提醒阈值和业务动作的资料要求。每项修改按其生效说明应用。</p>
      </div>
      <el-button @click="$router.push('/system/audit?entityType=system_setting')"
        >查看修改记录</el-button
      >
    </header>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon
      ><el-button text @click="load">重新加载（会清除未保存修改）</el-button></el-alert
    >
    <div class="parameters-tools">
      <el-input
        v-model="search"
        clearable
        placeholder="搜索参数名称"
        aria-label="搜索参数"
      /><el-select v-model="group" aria-label="参数分组"
        ><el-option
          v-for="g in businessParameterGroups"
          :key="g.key"
          :label="g.label"
          :value="g.key"
      /></el-select>
    </div>
    <section v-loading="loading" class="parameters-surface" aria-label="参数设置">
      <template v-if="snapshot">
        <p class="group-hint">
          {{ businessParameterGroups.find((g) => g.key === group)?.label }} · 本组
          {{ changed.length }} 项待保存。空值表示未配置，0 是有效数值。
        </p>
        <el-empty v-if="!fields.length" description="当前分组没有匹配参数" />
        <div v-for="d in fields" :key="d.key" class="parameter-row">
          <div>
            <label :for="d.key">{{ parameterLabel(d.label) }}</label>
            <p>{{ d.effect }}</p>
            <small
              >{{ d.override }} · 初始值：{{
                optionLabel(String(d.defaultValue), display(d.defaultValue))
              }}
              {{ d.unit }}</small
            ><small
              >最后修改：{{
                snapshot.updated[d.key]
                  ? `${snapshot.updated[d.key]!.at} · 账号 ${snapshot.updated[d.key]!.by}`
                  : '尚未修改，使用平台初始值'
              }}</small
            >
          </div>
          <div class="parameter-input">
            <el-switch
              v-if="d.type === 'boolean'"
              :id="d.key"
              :model-value="draft[d.key] === true"
              @update:model-value="draft[d.key] = Boolean($event)"
            />
            <el-select
              v-else-if="d.type === 'select'"
              :id="d.key"
              :model-value="selectValue(d.key)"
              @update:model-value="draft[d.key] = $event"
              ><el-option
                v-for="o in d.options"
                :key="String(o.value)"
                :label="optionLabel(o.value, o.label)"
                :value="o.value"
            /></el-select>
            <template v-else-if="d.type === 'number'"
              ><el-switch
                v-if="d.nullable"
                :model-value="draft[d.key] !== null"
                active-text="已配置"
                inactive-text="未配置"
                @update:model-value="draft[d.key] = $event ? (d.min ?? 0) : null"
              /><el-input-number
                v-if="draft[d.key] !== null"
                :id="d.key"
                :model-value="draft[d.key] as number"
                :min="d.min"
                :max="d.max"
                :precision="0"
                @update:model-value="draft[d.key] = $event ?? null"
              /><span
                >{{ d.unit
                }}<small v-if="draft[d.key] !== null">范围 {{ d.min }}–{{ d.max }}</small></span
              ></template
            >
            <div v-else-if="d.type === 'productStock'" class="product-stock">
              <p>产品覆盖优先；删除覆盖后跟随已启用的平台默认。</p>
              <div v-for="(stock, id) in draft[d.key] as Record<string, number>" :key="id">
                {{ products.find((p) => p.id === Number(id))?.name ?? `产品 ${id}` }}：{{ stock }}
                <el-button text type="danger" @click="removeProductStock(d.key, String(id))"
                  >清除覆盖</el-button
                >
              </div>
              <el-select v-model="productId" filterable placeholder="选择库存产品"
                ><el-option
                  v-for="p in products.filter((p) => p.inventoryMode !== 'none')"
                  :key="p.id"
                  :label="p.name"
                  :value="p.id" /></el-select
              ><el-input-number v-model="productStock" :min="0" :precision="0" /><el-button
                @click="addProductStock(d.key)"
                >设置产品覆盖</el-button
              >
            </div>
            <el-input
              v-else
              :id="d.key"
              :model-value="Array.isArray(draft[d.key]) ? (draft[d.key] as number[]).join(',') : ''"
              placeholder="递增天数，如 7,30,90；留空不分档"
              @update:model-value="
                draft[d.key] = $event.trim() ? $event.split(/[,，、]/).map(Number) : null
              "
            />
          </div>
        </div>
        <footer>
          <el-input
            v-model="reason"
            maxlength="1000"
            placeholder="修改原因（保存时必填）"
            aria-label="修改原因"
          /><el-button :disabled="saving" @click="resetGroup">恢复本组平台初始值</el-button
          ><el-button type="primary" :loading="saving" :disabled="!changed.length" @click="save"
            >保存本组 {{ changed.length }} 项修改</el-button
          >
        </footer>
      </template>
    </section>
    <section class="accounting">
      <p>
        售后报修联系人保持选填：该资料依赖客户模块的查看权限，不开放为所有售后操作者统一强制填写，避免有售后编辑权却无法查询联系人的情况。
      </p>
      <h2>业务核算基线</h2>
      <p>
        以下规则固定。改变核算方式须明确替代规则、历史处理和差异试算，普通参数保存不会修改这些规则。
      </p>
      <dl>
        <template v-for="b in businessAccountingBaselines" :key="b.label"
          ><dt>{{ b.label }}</dt>
          <dd>{{ b.value }}</dd></template
        >
      </dl>
      <p>
        维护周期在产品型号及设备详情维护；型号首次带入后设备独立保存。金额和数量、关联对象、序列号、权限及状态转换的既有硬约束不能关闭。耗材与校准资料保持选填。
      </p>
    </section>
  </div>
</template>
<style scoped>
.parameters-page {
  display: grid;
  gap: 20px;
}
header,
.parameters-tools,
footer {
  display: flex;
  align-items: center;
  gap: 12px;
}
header {
  justify-content: space-between;
}
h1 {
  font-size: 20px;
  margin: 0;
}
h2 {
  font-size: 16px;
}
p {
  color: var(--rd-muted);
  margin: 8px 0;
  line-height: 1.6;
}
.parameters-tools .el-input {
  max-width: 420px;
}
.parameters-tools .el-select {
  width: 220px;
}
.parameters-surface,
.accounting {
  background: var(--rd-raised, #fff);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 20px;
}
.parameter-row {
  display: grid;
  grid-template-columns: minmax(360px, 1fr) minmax(280px, 420px);
  gap: 24px;
  padding: 20px 0;
  border-bottom: 1px solid var(--rd-line);
}
label {
  font-weight: 600;
}
small {
  display: block;
  color: var(--rd-muted);
  line-height: 1.7;
}
.parameter-input {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  flex-wrap: wrap;
}
.parameter-input .el-select {
  width: 260px;
}
.parameter-input > .el-input {
  width: 100%;
}
footer {
  padding-top: 20px;
}
footer > .el-input {
  flex: 1;
}
dl {
  display: grid;
  grid-template-columns: 160px 1fr;
  gap: 12px;
}
dt {
  font-weight: 600;
}
dd {
  margin: 0;
}
.group-hint {
  margin-top: 0;
}
</style>
