<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { Download } from '@element-plus/icons-vue';
import type { DataExportGroup, DataExportOptions, DataExportResult } from '@ruiding/shared';
import { DATA_EXPORT_DATE_RULES, dataExportDateRangeSchema } from '@ruiding/shared';
import ModuleNavTabs from '../../components/ModuleNavTabs.vue';
import { getSystemTabs } from './system-tabs';
import { useAuthStore } from '../../stores/auth';
import { generateDataExport, getDataExportOptions } from '../../api/data-export';
import { createExportWorkbooks, downloadExportFile } from '../../lib/data-export-workbook';
import { formatApiError } from '../../lib/api-error';

const auth = useAuthStore();
const tabs = computed(() => getSystemTabs(auth.isAdmin));
const options = ref<DataExportOptions>();
const selected = ref<DataExportGroup[]>([]);
const masked = ref(true);
const startDate = ref('');
const endDate = ref('');
const dateRange = computed(() =>
  startDate.value || endDate.value
    ? { startDate: startDate.value, endDate: endDate.value }
    : undefined,
);
const dateError = computed(() => {
  if (!dateRange.value) return '';
  const parsed = dataExportDateRangeSchema.safeParse(dateRange.value);
  return parsed.success ? '' : '请填写完整、有效的起止日期，结束日期不能早于开始日期。';
});
const loading = ref(false);
const generating = ref(false);
const error = ref('');
const result = shallowRef<DataExportResult>();
const files = shallowRef<{ business: Blob; identities: Blob | null }>();
const available = computed(
  () => options.value?.groups.filter((group) => group.allowed).map((group) => group.key) ?? [],
);
const allSelected = computed(
  () => available.value.length > 0 && selected.value.length === available.value.length,
);
const hasBusinessRows = computed(() => (result.value?.totalRows ?? 0) > 0);
watch([selected, masked, startDate, endDate], () => {
  result.value = undefined;
  files.value = undefined;
});

async function load() {
  loading.value = true;
  error.value = '';
  try {
    options.value = await getDataExportOptions();
    selected.value = available.value.slice();
  } catch (failure) {
    error.value = formatApiError(failure, '无法读取导出范围，请重试。');
  } finally {
    loading.value = false;
  }
}
function toggleAll() {
  selected.value = allSelected.value ? [] : available.value.slice();
}
async function generate() {
  if (dateError.value) return;
  generating.value = true;
  error.value = '';
  result.value = undefined;
  files.value = undefined;
  try {
    const range = dateRange.value ? dataExportDateRangeSchema.parse(dateRange.value) : undefined;
    const data = await generateDataExport({
      groups: selected.value.slice(),
      masked: masked.value,
      ...(range ? { dateRange: range } : {}),
    });
    const workbooks = await createExportWorkbooks(data);
    result.value = data;
    files.value = workbooks;
  } catch (failure) {
    error.value = formatApiError(
      failure,
      failure instanceof Error ? failure.message : '文件生成失败，请重试。',
    );
  } finally {
    generating.value = false;
  }
}
function download(identity: boolean) {
  if (!result.value || !files.value) return;
  if (identity) {
    if (!files.value.identities) return;
    downloadExportFile(files.value.identities, `客户身份对照表-${result.value.batchId}.xlsx`);
  } else {
    downloadExportFile(
      files.value.business,
      `${result.value.masked ? '脱敏业务数据' : '原始业务数据'}-${result.value.batchId}.xlsx`,
    );
  }
}
onMounted(load);
</script>

<template>
  <section class="page-shell data-export-page">
    <ModuleNavTabs :tabs="tabs" />
    <div class="page-head">
      <div>
        <h1>数据导出</h1>
        <p class="page-subtitle">可选择脱敏后导出用于外部分析，或导出未脱敏的完整原始数据。</p>
      </div>
    </div>
    <el-alert
      v-if="error"
      :title="error"
      type="error"
      :closable="false"
      show-icon
      class="export-error"
    />
    <div v-if="loading" class="export-loading" role="status">正在读取可导出的数据范围…</div>
    <div v-else-if="!options" class="export-loading">
      <el-button @click="load">重新读取</el-button>
    </div>
    <div v-else class="export-surface">
      <div class="scope-heading">
        <h2>选择导出范围</h2>
        <el-button text :disabled="generating" @click="toggleAll">{{
          allSelected ? '取消全选' : '选择全部可见数据'
        }}</el-button>
      </div>
      <el-checkbox-group
        v-model="selected"
        :disabled="generating"
        class="export-scopes"
        aria-label="导出范围"
      >
        <el-checkbox
          v-for="group in options.groups"
          :key="group.key"
          :value="group.key"
          :disabled="!group.allowed"
        >
          {{ group.label }}<span v-if="!group.allowed" class="permission-note">（无查看权限）</span>
        </el-checkbox>
      </el-checkbox-group>
      <div class="export-date-range">
        <label
          >开始日期<input
            v-model="startDate"
            type="date"
            aria-label="开始日期"
            :max="endDate || undefined"
            :disabled="generating"
        /></label>
        <span aria-hidden="true">至</span>
        <label
          >结束日期<input
            v-model="endDate"
            type="date"
            aria-label="结束日期"
            :min="startDate || undefined"
            :disabled="generating"
        /></label>
        <el-button
          text
          :disabled="generating || !dateRange"
          @click="
            startDate = '';
            endDate = '';
          "
          >全部时间</el-button
        >
        <span class="export-option-hint">不填日期导出全部，包含起止当天（北京时间）。</span>
      </div>
      <p v-if="dateError" class="date-error" role="alert">{{ dateError }}</p>
      <div class="export-options-bar">
        <el-checkbox v-model="masked" :disabled="generating">是否脱敏后导出</el-checkbox>
        <span class="export-option-hint">
          {{
            masked
              ? '（默认勾选：客户与联系人使用代号，保留合同单号，不导出地址、电话和正文，身份对照表单独下载）'
              : '（未勾选：导出未脱敏的原始数据，包含真实机构名称、联系人信息、单号及业务文本）'
          }}
        </span>
      </div>
      <div class="export-rules">
        <p>
          导出符合范围和日期条件的记录，包含已归档、取消和作废的历史；合同金额等字段沿用当前查看权限。
        </p>
        <p v-if="dateRange">{{ DATA_EXPORT_DATE_RULES }}</p>
        <p v-if="masked">
          客户、联系人使用统一代号；不导出联系方式、详细地址、备注、跟进正文和附件。保留合同单号，标题及其他业务单号使用记录编号替代。
        </p>
        <p v-else>
          未脱敏导出将保留真实机构名称、联系人姓名、联系方式、地址、单号、标题及业务文本。
        </p>
        <p v-if="masked">
          金额、产品型号、数量、日期和业务状态保留。生成后分别下载业务数据与身份对照表。
        </p>
        <p v-else>
          金额、产品型号、数量、日期和业务状态保留。生成后可直接下载包含完整原始数据的 Excel 文件。
        </p>
      </div>
      <div class="export-action">
        <el-button
          type="primary"
          :loading="generating"
          :disabled="selected.length === 0 || !!dateError"
          @click="generate"
          >{{
            generating ? (masked ? '正在生成两份文件…' : '正在生成原始数据文件…') : '生成导出文件'
          }}</el-button
        ><span>已选择 {{ selected.length }} 项</span>
      </div>
      <div v-if="result && files" class="export-result" aria-live="polite">
        <h2>
          {{
            hasBusinessRows
              ? result.masked
                ? '两份文件已生成'
                : '原始数据文件已生成'
              : '所选范围暂无业务记录，已生成空表与说明'
          }}
        </h2>
        <p>
          共 {{ result.sheets.length }} 张业务表、{{ result.totalRows }} 行数据。{{
            result.masked ? '两份文件属于同一批次。' : ''
          }}
        </p>
        <p>
          日期范围：{{
            result.dateRange
              ? `${result.dateRange.startDate} 至 ${result.dateRange.endDate}（含起止当天）`
              : '全部时间'
          }}
        </p>
        <div class="download-row">
          <div>
            <strong>{{ result.masked ? '脱敏业务数据.xlsx' : '原始业务数据.xlsx' }}</strong>
            <p>
              {{
                result.masked
                  ? '用于分析或分享，包含所选业务及客户代号。'
                  : '包含所选范围未脱敏的原始业务记录与真实身份信息。'
              }}
            </p>
          </div>
          <el-button type="primary" :icon="Download" @click="download(false)">
            {{ result.masked ? '下载业务数据' : '下载原始业务数据' }}
          </el-button>
        </div>
        <div v-if="result.masked && files.identities" class="download-row">
          <div>
            <strong>客户身份对照表.xlsx</strong>
            <p>包含代号对应的真实客户与联系人，请单独保管。</p>
          </div>
          <el-button :icon="Download" @click="download(true)">下载身份对照表</el-button>
        </div>
        <p class="privacy-note">
          {{
            result.masked
              ? '对外分享时，只发送脱敏业务数据。离开本页后，需要重新生成文件。'
              : '当前导出的文件为未脱敏原始数据，请妥善保管，避免信息外泄。离开本页后，需要重新生成文件。'
          }}
        </p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.export-surface {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  padding: 24px;
}
.scope-heading,
.export-action,
.download-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.export-scopes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px 24px;
  padding: 16px 0 20px;
}
.export-scopes :deep(.el-checkbox) {
  margin-right: 0;
  white-space: normal;
  height: auto;
  min-height: 32px;
}
.export-options-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 14px 0;
  border-top: 1px solid var(--rd-line);
}
.export-date-range {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 14px 0;
  border-top: 1px solid var(--rd-line);
}
.export-date-range label {
  display: flex;
  align-items: center;
  gap: 8px;
}
.export-date-range input {
  min-height: 32px;
  padding: 4px 8px;
  border: 1px solid var(--rd-line);
  border-radius: 4px;
  color: var(--rd-ink);
  background: var(--rd-paper-raised);
  font: inherit;
}
.date-error {
  color: var(--el-color-danger);
}
.export-option-hint {
  color: var(--rd-muted);
  font-size: 13px;
}
.permission-note,
.export-action > span {
  color: var(--rd-muted);
  font-size: 12px;
}
.export-rules {
  border-top: 1px solid var(--rd-line);
  padding-top: 12px;
  color: var(--rd-ink-soft);
}
.export-rules p,
.export-result p {
  margin: 8px 0;
  line-height: 1.7;
}
.export-action {
  justify-content: flex-start;
  margin-top: 20px;
}
.export-result {
  margin-top: 28px;
  border-top: 1px solid var(--rd-line);
  padding-top: 24px;
}
.download-row {
  padding: 18px 0;
  border-bottom: 1px solid var(--rd-line);
}
.download-row p {
  margin-bottom: 0;
  color: var(--rd-ink-soft);
}
.privacy-note {
  color: var(--rd-muted);
  font-size: 12px;
}
.export-error {
  margin-bottom: 16px;
}
.export-loading {
  padding: 40px;
  text-align: center;
  color: var(--rd-ink-soft);
}
@media (max-width: 640px) {
  .export-surface { padding: 16px; }
  .export-scopes { grid-template-columns: 1fr; }
  .scope-heading, .export-action, .download-row { flex-wrap: wrap; }
  .download-row > div { min-width: 0; overflow-wrap: anywhere; }
}
</style>
