<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  RefreshLeft,
  Top,
  Bottom,
  Check,
  DocumentCopy,
} from '@element-plus/icons-vue';
import {
  SUPPORTED_LIST_IDS,
  LIST_NAMES_MAP,
  type SupportedListId,
} from '@ruiding/shared';
import { useAuthStore } from '../../stores/auth';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const auth = useAuthStore();
const selectedListId = ref<SupportedListId>('contract-list');

// Internal editable state for the current selected list
interface EditRow {
  key: string;
  label: string;
  visible: boolean;
  alias: string;
  width?: number;
  minWidth: number;
  isLocked?: boolean;
}

const editableRows = ref<EditRow[]>([]);

let listColumnsContext = useListColumns(
  selectedListId.value,
  getListDefaultColumns(selectedListId.value),
);

function syncRowsFromContext() {
  editableRows.value = listColumnsContext.allColumns.value.map((col) => ({
    key: col.key,
    label: col.label,
    visible: col.visible,
    alias: col.alias || '',
    width: col.width,
    minWidth: col.minWidth,
    isLocked: col.isLocked,
  }));
}

watch(
  () => listColumnsContext.allColumns.value,
  () => {
    syncRowsFromContext();
  },
  { immediate: true, deep: true },
);

watch(selectedListId, (newListId) => {
  listColumnsContext = useListColumns(
    newListId,
    getListDefaultColumns(newListId),
  );
  syncRowsFromContext();
});

function moveUp(index: number) {
  if (index <= 0 || index >= editableRows.value.length) return;
  const current = editableRows.value[index];
  const prev = editableRows.value[index - 1];
  if (!current || !prev) return;
  editableRows.value[index] = prev;
  editableRows.value[index - 1] = current;
}

function moveDown(index: number) {
  if (index < 0 || index >= editableRows.value.length - 1) return;
  const current = editableRows.value[index];
  const next = editableRows.value[index + 1];
  if (!current || !next) return;
  editableRows.value[index] = next;
  editableRows.value[index + 1] = current;
}

function handleSavePersonal() {
  listColumnsContext.savePersonalConfig(editableRows.value);
  ElMessage.success('已保存当前列表的个人设置');
}

function handleResetDefault() {
  ElMessageBox.confirm(
    `确认恢复「${LIST_NAMES_MAP[selectedListId.value]}」为系统默认列设置？将清除您的个性化改动。`,
    '恢复默认确认',
    {
      confirmButtonText: '确认恢复',
      cancelButtonText: '取消',
      type: 'warning',
    },
  )
    .then(() => {
      listColumnsContext.resetPersonalToDefault();
      syncRowsFromContext();
    })
    .catch(() => {});
}

async function handleSaveSystemDefault() {
  ElMessageBox.confirm(
    `确认将当前配置保存为「${LIST_NAMES_MAP[selectedListId.value]}」的【全员系统默认设置】？所有未自定义的同事将按此默认显示。`,
    '保存系统默认确认',
    {
      confirmButtonText: '确认保存',
      cancelButtonText: '取消',
      type: 'warning',
    },
  )
    .then(async () => {
      try {
        await listColumnsContext.saveAsSystemDefault(editableRows.value);
      } catch {}
    })
    .catch(() => {});
}

</script>

<template>
  <div class="list-column-settings-tab">
    <div class="tab-header">
      <div class="selector-wrap">
        <span class="label">选择定制列表：</span>
        <el-select v-model="selectedListId" style="width: 240px">
          <el-option
            v-for="id in SUPPORTED_LIST_IDS"
            :key="id"
            :label="LIST_NAMES_MAP[id]"
            :value="id"
          />
        </el-select>
      </div>

      <div class="header-actions">
        <el-button @click="handleResetDefault">
          <el-icon><RefreshLeft /></el-icon>恢复系统默认
        </el-button>
        <el-button type="primary" @click="handleSavePersonal">
          <el-icon><Check /></el-icon>保存我的设置
        </el-button>
        <el-button
          v-if="auth.isAdmin"
          type="warning"
          plain
          :loading="listColumnsContext.isSavingSystem.value"
          @click="handleSaveSystemDefault"
        >
          <el-icon><DocumentCopy /></el-icon>保存为全员系统默认
        </el-button>
      </div>
    </div>

    <div class="tab-tip-bar">
      <el-alert
        title="提示：上下调整列的前后顺序（对应实际列表从左到右）；修改别名可在表头自定义更顺手的称呼。个人修改仅保存在当前浏览器，管理员保存系统默认则影响全员初始显示。"
        type="info"
        :closable="false"
        show-icon
      />
    </div>

    <div class="table-container">
      <ListTable
        table-id="list-column-settings-tab" :data="editableRows" border stripe style="width: 100%">
        <el-table-column label="顺序" width="90" align="center">
          <template #default="{ row }">
            <el-button-group size="small">
              <el-button
                link
                :disabled="editableRows.indexOf(row) === 0"
                title="上移"
                @click="moveUp(editableRows.indexOf(row))"
              >
                <el-icon><Top /></el-icon>
              </el-button>
              <el-button
                link
                :disabled="editableRows.indexOf(row) === editableRows.length - 1"
                title="下移"
                @click="moveDown(editableRows.indexOf(row))"
              >
                <el-icon><Bottom /></el-icon>
              </el-button>
            </el-button-group>
          </template>
        </el-table-column>

        <ListTableColumn field="visible" :value="(row) => row.visible ? '显示' : '隐藏'" label="显示" width="80" align="center">
          <template #default="{ row }">
            <el-switch
              v-model="row.visible"
              size="small"
              :disabled="row.isLocked"
            />
          </template>
        </ListTableColumn>

        <ListTableColumn label="原始字段名" prop="label" min-width="150">
          <template #default="{ row }">
            <span class="original-label">{{ row.label }}</span>
            <el-tag
              v-if="row.isLocked"
              size="small"
              type="info"
              effect="plain"
              style="margin-left: 8px"
            >
              固定列
            </el-tag>
          </template>
        </ListTableColumn>

        <ListTableColumn field="alias" label="自定义显示别名" min-width="180">
          <template #default="{ row }">
            <el-input
              v-model="row.alias"
              size="small"
              placeholder="留空则显示原名称"
              maxlength="20"
              clearable
            />
          </template>
        </ListTableColumn>

        <ListTableColumn field="width" label="列宽 (px)" width="150" align="center">
          <template #default="{ row }">
            <el-input-number
              v-model="row.width"
              size="small"
              :min="row.minWidth"
              :max="800"
              :step="10"
              controls-position="right"
              placeholder="默认"
              style="width: 110px"
            />
          </template>
        </ListTableColumn>

        <ListTableColumn field="description" :value="(row) => row.isLocked ? '核心主键或关键标识，强制显示' : row.alias || '使用系统默认设置'" label="说明" min-width="160">
          <template #default="{ row }">
            <span v-if="row.isLocked" class="hint-text">核心主键或关键标识，强制显示</span>
            <span v-else-if="row.alias" class="hint-text">在列表中显示为「{{ row.alias }}」</span>
            <span v-else class="hint-text">使用系统默认设置</span>
          </template>
        </ListTableColumn>
      </ListTable>
    </div>
  </div>
</template>

<style scoped>
.list-column-settings-tab {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.tab-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.selector-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}
.selector-wrap .label {
  font-size: 14px;
  font-weight: 500;
  color: var(--el-text-color-primary);
}
.header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.header-actions .el-button + .el-button {
  margin-left: 0;
}
.table-container {
  min-width: 0;
}
.original-label {
  font-weight: 500;
}
.hint-text {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
