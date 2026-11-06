<script setup lang="ts">
import { ref, watch } from 'vue';
import {
  AGING_BAND_LABELS,
  COST_BAND_LABELS,
  DEFAULT_INVENTORY_BACKLOG_CONFIG,
  MOTION_SIGNAL_LABELS,
  normalizeInventoryBacklogConfig,
  type AgingBand,
  type CostBand,
  type InventoryBacklogConfig,
  type MotionSignal,
} from '../utils/inventory-classification';

const props = defineProps<{
  modelValue: boolean;
  config: InventoryBacklogConfig;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  save: [config: InventoryBacklogConfig];
}>();

const draft = ref<InventoryBacklogConfig>(normalizeInventoryBacklogConfig(props.config));

watch(
  () => props.modelValue,
  (open) => {
    if (open) draft.value = normalizeInventoryBacklogConfig(props.config);
  },
);

const agingOptions = (Object.keys(AGING_BAND_LABELS) as AgingBand[]).map((value) => ({
  value,
  label: AGING_BAND_LABELS[value],
}));
const costOptions = (Object.keys(COST_BAND_LABELS) as CostBand[]).map((value) => ({
  value,
  label: COST_BAND_LABELS[value],
}));
const motionOptions = (Object.keys(MOTION_SIGNAL_LABELS) as MotionSignal[]).map((value) => ({
  value,
  label: MOTION_SIGNAL_LABELS[value],
}));

function close() {
  emit('update:modelValue', false);
}

function reset() {
  draft.value = normalizeInventoryBacklogConfig(DEFAULT_INVENTORY_BACKLOG_CONFIG);
}

function moveRule(index: number, offset: -1 | 1) {
  const target = index + offset;
  const movableCount = draft.value.rules.filter((rule) => rule.id !== 'normal').length;
  if (index < 0 || index >= movableCount || target < 0 || target >= movableCount) return;
  const next = [...draft.value.rules];
  const [rule] = next.splice(index, 1);
  if (!rule) return;
  next.splice(target, 0, rule);
  draft.value.rules = next;
}

function save() {
  emit('save', normalizeInventoryBacklogConfig(draft.value));
  close();
}
</script>

<template>
  <el-drawer
    :model-value="modelValue"
    title="库存积压规则设置"
    size="min(760px, 94vw)"
    destroy-on-close
    @close="close"
  >
    <div class="config-body">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="金额、库龄和定位规则保存在当前账号的本机浏览器中；金额条件只使用对应库龄范围的自由库存；长期锁库天数不等于合同逾期。已保存设置保留，恢复默认可启用新版规则。"
      />

      <section class="config-section">
        <h3>金额与库龄阈值</h3>
        <div class="field-grid">
          <label>
            <span>重大资金沉淀（万元）</span>
            <el-input-number v-model="draft.highTiedUpWan" :min="0" :max="10000" :precision="1" />
          </label>
          <label>
            <span>高资金占用（万元）</span>
            <el-input-number v-model="draft.mediumTiedUpWan" :min="0" :max="10000" :precision="1" />
          </label>
          <label>
            <span>严重积压（天）</span>
            <el-input-number v-model="draft.deadAgingDays" :min="1" :max="3650" />
          </label>
          <label>
            <span>预警呆滞（天）</span>
            <el-input-number v-model="draft.warningAgingDays" :min="1" :max="3650" />
          </label>
          <label>
            <span>关注期（天）</span>
            <el-input-number v-model="draft.attentionAgingDays" :min="1" :max="3650" />
          </label>
          <label>
            <span>周转缓慢（月）</span>
            <el-input-number v-model="draft.slowTurnoverMonths" :min="1" :max="120" />
          </label>
        </div>
      </section>

      <section class="config-section">
        <h3>重新读取事实的窗口</h3>
        <div class="field-grid">
          <label>
            <span>动销观察窗口（月）</span>
            <el-input-number v-model="draft.salesWindowMonths" :min="1" :max="36" />
          </label>
          <label>
            <span>长期锁库门槛（天）</span>
            <el-input-number v-model="draft.overdueAllocationDays" :min="1" :max="365" />
          </label>
        </div>
      </section>

      <section class="config-section">
        <div class="section-heading">
          <div>
            <h3>去化定位规则</h3>
            <p>从上到下匹配，命中首条即停止；正常在库始终作为最后兜底。</p>
          </div>
        </div>
        <el-collapse>
          <el-collapse-item v-for="(rule, index) in draft.rules" :key="rule.id" :name="rule.id">
            <template #title>
              <div class="rule-title">
                <el-switch v-if="rule.id !== 'normal'" v-model="rule.enabled" @click.stop />
                <span class="rule-code">{{ rule.id === 'normal' ? '兜底' : rule.id }}</span>
                <strong>{{ rule.name }}</strong>
                <div v-if="rule.id !== 'normal'" class="rule-order" @click.stop>
                  <el-button link :disabled="index === 0" @click="moveRule(index, -1)"
                    >上移</el-button
                  >
                  <el-button
                    link
                    :disabled="
                      index >= draft.rules.filter((item) => item.id !== 'normal').length - 1
                    "
                    @click="moveRule(index, 1)"
                    >下移</el-button
                  >
                </div>
              </div>
            </template>

            <div class="rule-editor">
              <label>
                <span>显示名称</span>
                <el-input v-model="rule.name" maxlength="40" />
              </label>
              <label>
                <span>行动说明</span>
                <el-input
                  v-model="rule.action"
                  type="textarea"
                  :rows="2"
                  maxlength="240"
                  show-word-limit
                />
              </label>
              <template v-if="rule.id !== 'normal'">
                <label>
                  <span>风险维度关系</span>
                  <el-radio-group v-model="rule.matchMode">
                    <el-radio value="all-dimensions">已选择的库龄与动销维度都要命中</el-radio>
                    <el-radio value="any-risk">库龄或动销任一信号命中即可</el-radio>
                  </el-radio-group>
                </label>
                <label>
                  <span>库龄</span>
                  <el-checkbox-group v-model="rule.agingBands">
                    <el-checkbox
                      v-for="option in agingOptions"
                      :key="option.value"
                      :value="option.value"
                    >
                      {{ option.label }}
                    </el-checkbox>
                  </el-checkbox-group>
                </label>
                <label>
                  <span>超龄资金（无成本权限显示未评估）</span>
                  <el-checkbox-group v-model="rule.costBands">
                    <el-checkbox
                      v-for="option in costOptions"
                      :key="option.value"
                      :value="option.value"
                    >
                      {{ option.label }}
                    </el-checkbox>
                  </el-checkbox-group>
                </label>
                <label>
                  <span>动销</span>
                  <el-checkbox-group v-model="rule.motionSignals">
                    <el-checkbox
                      v-for="option in motionOptions"
                      :key="option.value"
                      :value="option.value"
                    >
                      {{ option.label }}
                    </el-checkbox>
                  </el-checkbox-group>
                </label>
                <label>
                  <span>库存形态</span>
                  <el-checkbox-group v-model="rule.inventoryModes">
                    <el-checkbox value="serial">序列号管理</el-checkbox>
                    <el-checkbox value="batch">数量批次</el-checkbox>
                  </el-checkbox-group>
                </label>
              </template>
            </div>
          </el-collapse-item>
        </el-collapse>
      </section>
    </div>

    <template #footer>
      <div class="drawer-footer">
        <el-button @click="reset">恢复默认</el-button>
        <span class="footer-spacer" />
        <el-button @click="close">取消</el-button>
        <el-button type="primary" @click="save">保存并应用</el-button>
      </div>
    </template>
  </el-drawer>
</template>

<style scoped>
.config-body {
  display: grid;
  gap: 18px;
}
.config-section {
  border: 1px solid var(--el-border-color-light);
  border-radius: 12px;
  padding: 16px;
}
.config-section h3 {
  margin: 0 0 12px;
  font-size: 16px;
  color: var(--rd-ink);
}
.section-heading p {
  margin: -6px 0 12px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 20px;
}
.field-grid label,
.rule-editor > label {
  display: grid;
  gap: 7px;
  color: var(--el-text-color-regular);
  font-size: 13px;
}
.field-grid :deep(.el-input-number) {
  width: 100%;
}
.rule-title {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding-right: 12px;
}
.rule-code {
  color: var(--el-color-primary);
  font-variant-numeric: tabular-nums;
}
.rule-order {
  margin-left: auto;
  display: flex;
  gap: 6px;
}
.rule-editor {
  display: grid;
  gap: 16px;
  padding: 4px 2px 12px;
}
.rule-editor :deep(.el-radio-group) {
  display: grid;
  gap: 8px;
}
.rule-editor :deep(.el-checkbox-group) {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
}
.drawer-footer {
  display: flex;
  align-items: center;
  width: 100%;
}
.footer-spacer {
  flex: 1;
}
@media (max-width: 640px) {
  .field-grid {
    grid-template-columns: 1fr;
  }
  .rule-title strong {
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
