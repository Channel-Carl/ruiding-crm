<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Setting, RefreshLeft, Top, Bottom, Rank, Check } from '@element-plus/icons-vue';
import type { MergedColumnState } from '../composables/useListColumns';
import { useAuthStore } from '../stores/auth';

const props = defineProps<{
  allColumns: MergedColumnState[];
  isSavingSystem?: boolean;
}>();

const emit = defineEmits<{
  (e: 'savePersonal', columns: Array<{ key: string; visible: boolean; width?: number; alias?: string }>): void;
  (e: 'resetDefault'): void;
  (e: 'saveSystem', columns: Array<{ key: string; visible: boolean; width?: number; alias?: string }>): void;
}>();

const auth = useAuthStore();
const drawerVisible = ref(false);

interface EditableItem {
  key: string;
  label: string;
  visible: boolean;
  alias: string;
  width?: number;
  minWidth: number;
  isLocked?: boolean;
}

const editableList = ref<EditableItem[]>([]);

function initEditableList() {
  editableList.value = props.allColumns.map((col) => ({
    key: col.key,
    label: col.label,
    visible: col.visible,
    alias: col.alias || '',
    width: col.width,
    minWidth: col.minWidth,
    isLocked: col.isLocked,
  }));
}

function openDrawer() {
  initEditableList();
  drawerVisible.value = true;
}

// Re-sync if allColumns change while drawer closed
watch(
  () => props.allColumns,
  () => {
    if (!drawerVisible.value) {
      initEditableList();
    }
  },
  { deep: true },
);

function moveUp(index: number) {
  if (index <= 0 || index >= editableList.value.length) return;
  const current = editableList.value[index];
  const prev = editableList.value[index - 1];
  if (!current || !prev) return;
  editableList.value[index] = prev;
  editableList.value[index - 1] = current;
}

function moveDown(index: number) {
  if (index < 0 || index >= editableList.value.length - 1) return;
  const current = editableList.value[index];
  const next = editableList.value[index + 1];
  if (!current || !next) return;
  editableList.value[index] = next;
  editableList.value[index + 1] = current;
}

function handleSavePersonal() {
  emit('savePersonal', editableList.value);
  drawerVisible.value = false;
  ElMessage.success('已保存个人列设置');
}

function handleResetDefault() {
  ElMessageBox.confirm('确认恢复为系统默认列设置？将清除您对当前表格的个性化自定义。', '恢复默认确认', {
    confirmButtonText: '恢复默认',
    cancelButtonText: '取消',
    type: 'warning',
  })
    .then(() => {
      emit('resetDefault');
      drawerVisible.value = false;
    })
    .catch(() => {});
}

function handleSaveSystem() {
  ElMessageBox.confirm('保存为全员系统默认后，所有未做过个人定制的同事将按此设置展示。确认保存？', '保存系统默认确认', {
    confirmButtonText: '确认保存',
    cancelButtonText: '取消',
    type: 'warning',
  })
    .then(() => {
      emit('saveSystem', editableList.value);
      drawerVisible.value = false;
    })
    .catch(() => {});
}
</script>

<template>
  <div class="list-column-setting-popover">
    <el-tooltip content="自定义列表列（显隐、排序、别名、列宽）" placement="top">
      <el-button size="small" plain @click="openDrawer">
        <el-icon><Setting /></el-icon>
        <span>列设置</span>
      </el-button>
    </el-tooltip>

    <el-drawer
      v-model="drawerVisible"
      title="列表列设置"
      direction="rtl"
      size="440px"
      :append-to-body="true"
      destroy-on-close
    >
      <div class="drawer-content">
        <p class="drawer-tip">
          勾选控制显示/隐藏，上下调整从左到右的列顺序。可修改自定义显示别名与列宽。
        </p>

        <div class="column-list">
          <div
            v-for="(item, idx) in editableList"
            :key="item.key"
            class="column-item"
            :class="{ 'is-hidden': !item.visible }"
          >
            <!-- 排序手柄 -->
            <div class="sort-actions">
              <el-button
                link
                size="small"
                :disabled="idx === 0"
                title="上移"
                @click="moveUp(idx)"
              >
                <el-icon><Top /></el-icon>
              </el-button>
              <el-button
                link
                size="small"
                :disabled="idx === editableList.length - 1"
                title="下移"
                @click="moveDown(idx)"
              >
                <el-icon><Bottom /></el-icon>
              </el-button>
            </div>

            <!-- 显示隐藏 -->
            <div class="check-box">
              <el-checkbox
                v-model="item.visible"
                :disabled="item.isLocked"
                :title="item.isLocked ? '核心固定列不可隐藏' : ''"
              />
            </div>

            <!-- 原始列名 -->
            <div class="col-info" :title="item.label">
              <span class="col-label">{{ item.label }}</span>
              <el-tag v-if="item.isLocked" size="small" type="info" effect="plain" class="locked-tag">固定</el-tag>
            </div>

            <!-- 别名输入 -->
            <div class="col-alias">
              <el-input
                v-model="item.alias"
                size="small"
                placeholder="显示别名"
                maxlength="20"
                clearable
              />
            </div>

            <!-- 列宽调整 -->
            <div class="col-width">
              <el-input-number
                v-model="item.width"
                size="small"
                :min="item.minWidth"
                :max="800"
                :step="10"
                controls-position="right"
                placeholder="自动"
                style="width: 85px"
              />
            </div>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="drawer-footer">
          <div class="footer-left">
            <el-button size="small" @click="handleResetDefault">
              <el-icon><RefreshLeft /></el-icon>恢复默认
            </el-button>
          </div>
          <div class="footer-right">
            <el-button
              v-if="auth.isAdmin"
              size="small"
              type="warning"
              plain
              :loading="isSavingSystem"
              @click="handleSaveSystem"
            >
              设为系统默认
            </el-button>
            <el-button size="small" type="primary" @click="handleSavePersonal">
              <el-icon><Check /></el-icon>应用
            </el-button>
          </div>
        </div>
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
.list-column-setting-popover {
  display: inline-block;
}
.drawer-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.drawer-tip {
  margin: 0;
  font-size: 13px;
  color: var(--el-text-color-secondary);
  line-height: 1.5;
}
.column-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: calc(100vh - 180px);
  overflow-y: auto;
  padding-right: 4px;
}
.column-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  transition: all 0.2s ease;
}
.column-item:hover {
  border-color: var(--el-color-primary-light-5);
  background: var(--el-fill-color);
}
.column-item.is-hidden {
  opacity: 0.6;
}
.sort-actions {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sort-actions .el-button {
  padding: 2px;
  height: 16px;
}
.check-box {
  display: flex;
  align-items: center;
}
.col-info {
  flex: 1;
  min-width: 80px;
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
}
.col-label {
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.locked-tag {
  font-size: 10px;
  padding: 0 4px;
  height: 18px;
}
.col-alias {
  width: 100px;
}
.col-width {
  width: 85px;
}
.drawer-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}
.footer-right {
  display: flex;
  gap: 8px;
}
@media (max-width: 767px) {
  .column-item {
    display: grid;
    grid-template-columns: 20px 24px minmax(0, 1fr) 85px;
  }

  .col-info {
    grid-column: 3 / -1;
    min-width: 0;
  }

  .col-alias {
    grid-column: 3;
    width: auto;
    min-width: 0;
  }

  .drawer-footer,
  .footer-right {
    flex-wrap: wrap;
    gap: 8px;
  }
}
</style>
