<script setup lang="ts">
import { computed, ref, toRaw, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  acquisitionClassificationConfigSchema,
  type AcquisitionClassificationConfig,
  type AcquisitionPositionRule,
} from '@ruiding/shared';
import { cloneDefaultAcquisitionClassificationConfig } from '../utils/classification';

const props = defineProps<{
  modelValue: boolean;
  config: AcquisitionClassificationConfig;
}>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  save: [value: AcquisitionClassificationConfig];
}>();

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});
const cloneConfig = (value: AcquisitionClassificationConfig) => structuredClone(toRaw(value));
const draft = ref<AcquisitionClassificationConfig>(cloneConfig(props.config));
const dragging = ref<number>();

const stageOptions = [
  ['intention', '采购意向'],
  ['open', '招标中'],
  ['failed', '流标/废标'],
  ['retender', '重新采购'],
  ['result', '中标结果'],
  ['contract', '合同公告'],
  ['early', '早期立项'],
  ['changed', '更正公告'],
  ['background', '背景观察'],
  ['terminated', '终止作废'],
] as const;
const amountOptions = [
  ['large', '大单'],
  ['medium', '主力单'],
  ['small', '小单'],
  ['unknown', '预算待核'],
] as const;
const fitOptions = [
  ['core_match', '核心主力品'],
  ['broad_fit', '品类吻合'],
  ['accessory_consumable', '配件耗材'],
  ['unknown', '匹配待核'],
] as const;
const reachabilityOptions = [
  ['has_mobile', '有直接手机'],
  ['has_phone', '仅电话/座机'],
  ['email_only', '仅邮箱'],
  ['missing', '缺联系人'],
] as const;
const colorOptions: Array<[AcquisitionPositionRule['color'], string]> = [
  ['primary', '蓝色'],
  ['success', '绿色'],
  ['warning', '橙色'],
  ['danger', '红色'],
  ['info', '灰色'],
];

watch(
  () => props.modelValue,
  (value) => {
    if (value) draft.value = cloneConfig(props.config);
  },
);

function reset() {
  draft.value = cloneDefaultAcquisitionClassificationConfig();
}

function addRule() {
  const rule: AcquisitionPositionRule = {
    id: `custom-${crypto.randomUUID()}`,
    name: '新的商机定位',
    color: 'primary',
    enabled: true,
    fallback: false,
    conditions: { stages: [], amountTiers: [], productFits: [], reachability: [] },
    suggestedAction: '填写这类商机的下一步动作。',
  };
  const fallback = draft.value.rules.findIndex((item) => item.fallback);
  draft.value.rules.splice(fallback < 0 ? draft.value.rules.length : fallback, 0, rule);
}

function removeRule(index: number) {
  if (draft.value.rules[index]?.fallback) return;
  draft.value.rules.splice(index, 1);
}

function moveRule(index: number, direction: -1 | 1) {
  const target = index + direction;
  if (
    draft.value.rules[index]?.fallback ||
    target < 0 ||
    target >= draft.value.rules.length ||
    draft.value.rules[target]?.fallback
  )
    return;
  const [rule] = draft.value.rules.splice(index, 1);
  draft.value.rules.splice(target, 0, rule!);
}

function dropRule(target: number) {
  const source = dragging.value;
  dragging.value = undefined;
  if (
    source === undefined ||
    source === target ||
    draft.value.rules[source]?.fallback ||
    draft.value.rules[target]?.fallback
  )
    return;
  const [rule] = draft.value.rules.splice(source, 1);
  draft.value.rules.splice(target, 0, rule!);
}

function save() {
  const parsed = acquisitionClassificationConfigSchema.safeParse(draft.value);
  if (!parsed.success) {
    ElMessage.error(parsed.error.issues[0]?.message ?? '分级设置有误，请检查后再保存。');
    return;
  }
  emit('save', parsed.data);
  open.value = false;
}
</script>

<template>
  <el-dialog v-model="open" title="分级与标签规则" width="min(980px, 96vw)" destroy-on-close>
    <section class="threshold-section">
      <div>
        <h3>金额门槛</h3>
        <p>只使用研究结果里已核实的“折算万元数”；原文有金额但未折算时仍显示“预算待核”。</p>
      </div>
      <el-form label-position="top" class="threshold-form">
        <el-form-item label="大单门槛（万元）">
          <el-input-number v-model="draft.highAmountWan" :min="0.01" :max="1000000000" />
        </el-form-item>
        <el-form-item label="主力单门槛（万元）">
          <el-input-number v-model="draft.mediumAmountWan" :min="0.01" :max="1000000000" />
        </el-form-item>
      </el-form>
    </section>

    <div class="rule-heading">
      <div>
        <h3>综合商机定位</h3>
        <p>从上到下匹配第一条符合条件的规则；“常规兜底”始终最后生效。</p>
      </div>
      <el-button @click="addRule">新增自定义定位</el-button>
    </div>

    <div class="rule-list">
      <article
        v-for="(rule, index) in draft.rules"
        :key="rule.id"
        class="rule-card"
        :draggable="!rule.fallback"
        @dragstart="dragging = index"
        @dragover.prevent
        @drop="dropRule(index)"
        @dragend="dragging = undefined"
      >
        <header>
          <span class="drag-handle" title="拖动调整优先级">⋮⋮</span>
          <el-input v-model="rule.name" maxlength="40" aria-label="定位名称" />
          <el-select v-model="rule.color" class="color-select" aria-label="定位颜色">
            <el-option
              v-for="[value, text] in colorOptions"
              :key="value"
              :label="text"
              :value="value"
            />
          </el-select>
          <el-switch v-if="!rule.fallback" v-model="rule.enabled" active-text="启用" />
          <el-tag v-else type="info">常规兜底</el-tag>
          <template v-if="!rule.fallback">
            <el-button text :disabled="index === 0" @click="moveRule(index, -1)">上移</el-button>
            <el-button text :disabled="index === draft.rules.length - 2" @click="moveRule(index, 1)"
              >下移</el-button
            >
          </template>
          <el-button v-if="!rule.fallback" text type="danger" @click="removeRule(index)"
            >删除</el-button
          >
        </header>

        <template v-if="!rule.fallback">
          <div class="condition-row">
            <b>阶段</b>
            <el-checkbox-group v-model="rule.conditions.stages">
              <el-checkbox-button
                v-for="[value, text] in stageOptions"
                :key="value"
                :value="value"
                >{{ text }}</el-checkbox-button
              >
            </el-checkbox-group>
          </div>
          <div class="condition-row">
            <b>金额</b>
            <el-checkbox-group v-model="rule.conditions.amountTiers">
              <el-checkbox-button
                v-for="[value, text] in amountOptions"
                :key="value"
                :value="value"
                >{{ text }}</el-checkbox-button
              >
            </el-checkbox-group>
          </div>
          <div class="condition-row">
            <b>匹配</b>
            <el-checkbox-group v-model="rule.conditions.productFits">
              <el-checkbox-button v-for="[value, text] in fitOptions" :key="value" :value="value">{{
                text
              }}</el-checkbox-button>
            </el-checkbox-group>
          </div>
          <div class="condition-row">
            <b>触达</b>
            <el-checkbox-group v-model="rule.conditions.reachability">
              <el-checkbox-button
                v-for="[value, text] in reachabilityOptions"
                :key="value"
                :value="value"
                >{{ text }}</el-checkbox-button
              >
            </el-checkbox-group>
          </div>
        </template>
        <p v-else class="fallback-note">没有命中其他定位且没有硬排除时，使用这条定位。</p>
        <el-form-item label="建议动作">
          <el-input
            v-model="rule.suggestedAction"
            type="textarea"
            :rows="2"
            maxlength="300"
            show-word-limit
          />
        </el-form-item>
      </article>
    </div>

    <template #footer>
      <div class="dialog-footer">
        <el-button @click="reset">恢复默认配置</el-button>
        <span class="footer-actions">
          <el-button @click="open = false">取消</el-button>
          <el-button type="primary" @click="save">保存设置</el-button>
        </span>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
h3,
p {
  margin: 0;
}
.threshold-section,
.rule-heading,
.dialog-footer {
  display: flex;
  justify-content: space-between;
  gap: 24px;
  align-items: flex-start;
}
.threshold-section p,
.rule-heading p,
.fallback-note {
  color: var(--el-text-color-secondary);
  font-size: 13px;
  margin-top: 8px;
}
.threshold-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(160px, 1fr));
  gap: 16px;
}
.rule-heading {
  margin: 22px 0 12px;
}
.rule-list {
  display: grid;
  gap: 14px;
  max-height: 58vh;
  overflow: auto;
  padding-right: 4px;
}
.rule-card {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 14px;
  background: var(--el-bg-color-page);
}
.rule-card header {
  display: grid;
  grid-template-columns: auto minmax(180px, 1fr) 110px auto auto auto auto;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;
}
.drag-handle {
  cursor: grab;
  color: var(--el-text-color-secondary);
  letter-spacing: -3px;
}
.condition-row {
  display: grid;
  grid-template-columns: 64px 1fr;
  align-items: start;
  gap: 8px;
  margin-bottom: 10px;
}
.condition-row b {
  padding-top: 7px;
  font-size: 13px;
}
.condition-row :deep(.el-checkbox-group) {
  display: flex;
  flex-wrap: wrap;
}
.rule-card :deep(.el-form-item) {
  margin: 12px 0 0;
}
.footer-actions {
  display: flex;
  gap: 8px;
}
@media (max-width: 760px) {
  .threshold-section,
  .rule-heading {
    flex-direction: column;
  }
  .threshold-form {
    width: 100%;
  }
  .rule-card header {
    grid-template-columns: auto minmax(0, 1fr) 96px;
  }
  .rule-card header > :nth-child(n + 4) {
    grid-column: auto;
  }
  .condition-row {
    grid-template-columns: 1fr;
  }
}
</style>
