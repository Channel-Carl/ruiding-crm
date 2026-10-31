<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Plus,
  RefreshLeft,
  Delete,
  Edit,
  Rank,
  Top,
  Bottom,
  Lock,
  House,
  Bell,
  Setting,
  OfficeBuilding,
  User,
  TrendCharts,
  Calendar,
  Document,
  Money,
  UserFilled,
  Histogram,
  Monitor,
  Service,
  Goods,
  ShoppingBag,
  Box,
  Van,
  Warning,
} from '@element-plus/icons-vue';
import ModuleNavTabs from '../../components/ModuleNavTabs.vue';
import ListColumnSettingsTab from './ListColumnSettingsTab.vue';
import { getSystemTabs } from './system-tabs';
import { useAuthStore } from '../../stores/auth';
import {
  useNavigationLayoutStore,
  NAV_ITEMS_MAP,
  type NavGroupConfig,
} from '../../stores/navigation-layout';

const auth = useAuthStore();
const activeSubTab = ref<'nav' | 'columns'>('nav');
const layoutStore = useNavigationLayoutStore();

// System tabs visible to current user
const tabs = computed(() => getSystemTabs(auth.isAdmin));

// Icon mapping
const iconMap: Record<string, any> = {
  House,
  Bell,
  Setting,
  OfficeBuilding,
  User,
  TrendCharts,
  Calendar,
  Document,
  Money,
  UserFilled,
  Histogram,
  Monitor,
  Service,
  Goods,
  ShoppingBag,
  Box,
  Van,
  Warning,
};

function getIconComponent(iconName: string) {
  return iconMap[iconName] || Box;
}

// Dialog: Add Group
const addGroupDialogVisible = ref(false);
const newGroupTitle = ref('');
const newGroupCollapsible = ref(false);

function openAddGroupDialog() {
  newGroupTitle.value = '';
  newGroupCollapsible.value = false;
  addGroupDialogVisible.value = true;
}

function handleAddGroup() {
  const title = newGroupTitle.value.trim();
  if (!title) {
    ElMessage.warning('请输入一级模块名称');
    return;
  }
  try {
    layoutStore.addGroup(title, newGroupCollapsible.value);
    addGroupDialogVisible.value = false;
    ElMessage.success(`一级模块「${title}」创建成功`);
  } catch (error: any) {
    ElMessage.error(error.message || '创建失败');
  }
}

// Rename Group Dialog
const editGroupDialogVisible = ref(false);
const editingGroupId = ref('');
const editingGroupTitle = ref('');

function openEditGroupDialog(group: NavGroupConfig) {
  editingGroupId.value = group.id;
  editingGroupTitle.value = group.title;
  editGroupDialogVisible.value = true;
}

function handleSaveGroupName() {
  const title = editingGroupTitle.value.trim();
  if (!title) {
    ElMessage.warning('名称不能为空');
    return;
  }
  try {
    layoutStore.updateGroup(editingGroupId.value, { title });
    editGroupDialogVisible.value = false;
    ElMessage.success('名称修改成功');
  } catch (error: any) {
    ElMessage.error(error.message || '修改失败');
  }
}

// Collapsible Toggle
function toggleGroupCollapsible(group: NavGroupConfig, val: boolean) {
  layoutStore.updateGroup(group.id, { isCollapsible: val });
  ElMessage.success(
    val
      ? `「${group.title}」已开启折叠子菜单`
      : `「${group.title}」已切换为平铺分组`,
  );
}

// Delete Group
function handleDeleteGroup(group: NavGroupConfig) {
  if (group.children && group.children.length > 0) {
    ElMessage.warning(`无法删除：“${group.title}” 下仍有 ${group.children.length} 个二级模块，请先移走或分配到其他模块`);
    return;
  }
  ElMessageBox.confirm(
    `确认删除空一级模块「${group.title}」吗？`,
    '删除确认',
    {
      confirmButtonText: '确定删除',
      cancelButtonText: '取消',
      type: 'warning',
    },
  )
    .then(() => {
      layoutStore.removeGroup(group.id);
      ElMessage.success(`已删除一级模块「${group.title}」`);
    })
    .catch(() => {});
}

// Reset Layout
function handleResetDefault() {
  ElMessageBox.confirm(
    '重置后将恢复为系统初始默认的左侧导航结构与分组配置，个人改动将被覆盖。确认重置？',
    '恢复默认布局确认',
    {
      confirmButtonText: '确认恢复',
      cancelButtonText: '取消',
      type: 'warning',
    },
  )
    .then(() => {
      layoutStore.resetToDefault();
      ElMessage.success('已恢复系统默认导航布局');
    })
    .catch(() => {});
}

// Drag & Drop State
interface DragPayload {
  type: 'item' | 'group';
  sourceGroupId?: string;
  childKey?: string;
  sourceGroupIndex?: number;
}

const activeDrag = ref<DragPayload | null>(null);
const dragOverGroupId = ref<string | null>(null);
const dragOverItemKey = ref<string | null>(null);

function onDragStartItem(e: DragEvent, sourceGroupId: string, childKey: string) {
  activeDrag.value = { type: 'item', sourceGroupId, childKey };
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(
      'text/plain',
      JSON.stringify({ type: 'item', sourceGroupId, childKey }),
    );
  }
}

function onDragStartGroup(e: DragEvent, sourceGroupIndex: number) {
  activeDrag.value = { type: 'group', sourceGroupIndex };
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(
      'text/plain',
      JSON.stringify({ type: 'group', sourceGroupIndex }),
    );
  }
}

function onDragEnd() {
  activeDrag.value = null;
  dragOverGroupId.value = null;
  dragOverItemKey.value = null;
}

function onGroupDragOver(e: DragEvent, groupId: string) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  dragOverGroupId.value = groupId;
}

function onGroupDrop(e: DragEvent, targetGroupId: string, targetGroupIndex: number) {
  e.preventDefault();
  dragOverGroupId.value = null;
  dragOverItemKey.value = null;

  if (!activeDrag.value) return;

  if (activeDrag.value.type === 'group') {
    const srcIdx = activeDrag.value.sourceGroupIndex;
    if (typeof srcIdx === 'number' && srcIdx !== targetGroupIndex) {
      layoutStore.moveGroup(srcIdx, targetGroupIndex);
      ElMessage.success('一级模块排序已更新');
    }
  } else if (activeDrag.value.type === 'item') {
    const { sourceGroupId, childKey } = activeDrag.value;
    if (sourceGroupId && childKey) {
      layoutStore.moveChild(sourceGroupId, targetGroupId, childKey);
      const itemTitle = NAV_ITEMS_MAP.get(childKey)?.title || childKey;
      const targetGroup = layoutStore.groups.find((g) => g.id === targetGroupId);
      ElMessage.success(`已将「${itemTitle}」移动到「${targetGroup?.title}」`);
    }
  }
  activeDrag.value = null;
}

function onItemDragOver(e: DragEvent, itemKey: string) {
  e.preventDefault();
  e.stopPropagation();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  dragOverItemKey.value = itemKey;
}

function onItemDrop(
  e: DragEvent,
  targetGroupId: string,
  targetChildKey: string,
  targetIndex: number,
) {
  e.preventDefault();
  e.stopPropagation();
  dragOverGroupId.value = null;
  dragOverItemKey.value = null;

  if (!activeDrag.value || activeDrag.value.type !== 'item') return;

  const { sourceGroupId, childKey } = activeDrag.value;
  if (sourceGroupId && childKey) {
    layoutStore.moveChild(sourceGroupId, targetGroupId, childKey, targetIndex);
    const itemTitle = NAV_ITEMS_MAP.get(childKey)?.title || childKey;
    ElMessage.success(`已调整「${itemTitle}」位置`);
  }
  activeDrag.value = null;
}

// Quick move via command dropdown
function handleQuickMove(childKey: string, sourceGroupId: string, targetGroupId: string) {
  if (sourceGroupId === targetGroupId) return;
  layoutStore.moveChild(sourceGroupId, targetGroupId, childKey);
  const itemTitle = NAV_ITEMS_MAP.get(childKey)?.title || childKey;
  const targetGroup = layoutStore.groups.find((g) => g.id === targetGroupId);
  ElMessage.success(`已将「${itemTitle}」移至「${targetGroup?.title}」`);
}
</script>

<template>
  <div class="ui-settings-page">
    <ModuleNavTabs :tabs="tabs" />

    <header class="page-head">
      <div>
        <h1 class="page-title">UI 设置</h1>
        <p class="hint">调整个人导航菜单与各业务列表的显示方式</p>
      </div>
    </header>

    <el-tabs v-model="activeSubTab" class="ui-main-tabs">
      <el-tab-pane label="导航菜单设置" name="nav">
    <div class="section-head">
      <div class="section-intro">
        <p class="hint">
          可视化配置侧边栏目录：可自由增删一级模块、开启/关闭折叠子菜单，并将二级模块拖动挂载到不同分组中（个人偏好即时生效）
        </p>
      </div>
      <div class="head-actions">
        <el-button type="primary" @click="openAddGroupDialog">
          <el-icon class="btn-icon"><Plus /></el-icon>新建一级模块
        </el-button>
        <el-button @click="handleResetDefault">
          <el-icon class="btn-icon"><RefreshLeft /></el-icon>恢复默认布局
        </el-button>
      </div>
    </div>

    <div class="layout-board">
      <!-- 顶部系统固定模块 -->
      <section class="board-card fixed-card">
        <div class="card-header">
          <div class="header-left">
            <el-icon class="lock-icon"><Lock /></el-icon>
            <span class="group-title">工作台</span>
            <el-tag size="small" type="info" effect="plain">系统固定置顶</el-tag>
          </div>
          <span class="fixed-hint">系统基础主控台，固定在顶部</span>
        </div>
        <div class="item-list fixed-items">
          <div class="nav-chip fixed-chip">
            <el-icon><House /></el-icon>
            <span class="chip-label">首页</span>
          </div>
          <div class="nav-chip fixed-chip">
            <el-icon><Bell /></el-icon>
            <span class="chip-label">通知</span>
          </div>
        </div>
      </section>

      <!-- 动态一级模块列表 -->
      <transition-group name="group-list" tag="div" class="groups-container">
        <section
          v-for="(group, gIdx) in layoutStore.groups"
          :key="group.id"
          class="board-card dynamic-card"
          :class="{
            'drag-over-active': dragOverGroupId === group.id,
            'is-dragging': activeDrag?.type === 'group' && activeDrag.sourceGroupIndex === gIdx,
          }"
          @dragover="onGroupDragOver($event, group.id)"
          @drop="onGroupDrop($event, group.id, gIdx)"
        >
          <!-- 卡片头部 -->
          <div class="card-header">
            <div class="header-left">
              <span
                class="drag-handle group-handle"
                title="按住拖拽调整一级模块顺序"
                draggable="true"
                @dragstart="onDragStartGroup($event, gIdx)"
                @dragend="onDragEnd"
              >
                <el-icon><Rank /></el-icon>
              </span>
              <span class="group-title" @click="openEditGroupDialog(group)">
                {{ group.title }}
              </span>
              <el-button
                link
                type="primary"
                size="small"
                title="修改一级模块名称"
                @click="openEditGroupDialog(group)"
              >
                <el-icon><Edit /></el-icon>
              </el-button>

              <el-tag size="small" :type="group.isCollapsible ? 'warning' : 'primary'" effect="light">
                {{ group.isCollapsible ? '折叠子菜单' : '平铺分组' }}
              </el-tag>
            </div>

            <div class="header-right">
              <!-- 折叠开关 -->
              <div class="collapsible-switch">
                <span class="switch-label">开启折叠</span>
                <el-switch
                  :model-value="group.isCollapsible"
                  size="small"
                  active-text=""
                  inactive-text=""
                  @change="(val: boolean) => toggleGroupCollapsible(group, val)"
                />
              </div>

              <!-- 上下移动排序按钮 -->
              <el-button-group size="small">
                <el-button
                  :disabled="gIdx === 0"
                  link
                  title="上移"
                  @click="layoutStore.moveGroup(gIdx, gIdx - 1)"
                >
                  <el-icon><Top /></el-icon>
                </el-button>
                <el-button
                  :disabled="gIdx === layoutStore.groups.length - 1"
                  link
                  title="下移"
                  @click="layoutStore.moveGroup(gIdx, gIdx + 1)"
                >
                  <el-icon><Bottom /></el-icon>
                </el-button>
              </el-button-group>

              <!-- 删除按钮（防呆策略A） -->
              <el-tooltip
                v-if="group.children && group.children.length > 0"
                content="该模块下仍有二级功能，必须先移出或分配至其他模块才能删除"
                placement="top"
              >
                <span>
                  <el-button link type="danger" size="small" disabled>
                    <el-icon><Delete /></el-icon>
                  </el-button>
                </span>
              </el-tooltip>
              <el-button
                v-else
                link
                type="danger"
                size="small"
                title="删除空一级模块"
                @click="handleDeleteGroup(group)"
              >
                <el-icon><Delete /></el-icon>
              </el-button>
            </div>
          </div>

          <!-- 卡片二级模块陈列区 -->
          <div class="card-body">
            <div
              v-if="!group.children || group.children.length === 0"
              class="empty-dropzone"
            >
              <span>暂无二级模块，可将下方或其它模块的功能拖拽挂载至此</span>
            </div>

            <div v-else class="item-list">
              <div
                v-for="(childKey, cIdx) in group.children"
                :key="childKey"
                class="nav-chip dynamic-chip"
                :class="{
                  'item-drag-over': dragOverItemKey === childKey,
                  'is-item-dragging':
                    activeDrag?.type === 'item' && activeDrag.childKey === childKey,
                }"
                draggable="true"
                @dragstart="onDragStartItem($event, group.id, childKey)"
                @dragend="onDragEnd"
                @dragover="onItemDragOver($event, childKey)"
                @drop="onItemDrop($event, group.id, childKey, cIdx)"
              >
                <span class="chip-drag-handle" title="拖动可调整排序或移至其他一级模块">
                  <el-icon><Rank /></el-icon>
                </span>
                <el-icon class="chip-icon">
                  <component :is="getIconComponent(NAV_ITEMS_MAP.get(childKey)?.icon || '')" />
                </el-icon>
                <span class="chip-label">{{ NAV_ITEMS_MAP.get(childKey)?.title || childKey }}</span>

                <!-- 快捷流转下拉菜单 -->
                <el-dropdown
                  trigger="click"
                  @command="(targetId: string) => handleQuickMove(childKey, group.id, targetId)"
                >
                  <span class="chip-more" title="快速移至其他模块">···</span>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item disabled>移至其他一级模块：</el-dropdown-item>
                      <template v-for="otherGroup in layoutStore.groups" :key="otherGroup.id">
                        <el-dropdown-item
                          v-if="otherGroup.id !== group.id"
                          :command="otherGroup.id"
                        >
                          {{ otherGroup.title }}
                        </el-dropdown-item>
                      </template>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
              </div>
            </div>
          </div>
        </section>
      </transition-group>

      <!-- 底部系统固定模块 -->
      <section class="board-card fixed-card">
        <div class="card-header">
          <div class="header-left">
            <el-icon class="lock-icon"><Lock /></el-icon>
            <span class="group-title">系统管理</span>
            <el-tag size="small" type="info" effect="plain">系统固定置底</el-tag>
          </div>
          <span class="fixed-hint">包含系统设置与账号权限，固定在底部</span>
        </div>
        <div class="item-list fixed-items">
          <div class="nav-chip fixed-chip">
            <el-icon><Setting /></el-icon>
            <span class="chip-label">系统设置</span>
          </div>
        </div>
      </section>
    </div>

      </el-tab-pane>
      <el-tab-pane label="单据与表格定制" name="columns">
        <ListColumnSettingsTab />
      </el-tab-pane>
    </el-tabs>

    <!-- 新建一级模块 Dialog -->
    <el-dialog
      v-model="addGroupDialogVisible"
      title="新建一级模块"
      width="460px"
      append-to-body
      destroy-on-close
    >
      <el-form label-position="top">
        <el-form-item label="一级模块名称" required>
          <el-input
            v-model="newGroupTitle"
            placeholder="例如：经营分析、专项运营等"
            maxlength="20"
            show-word-limit
            @keyup.enter="handleAddGroup"
          />
        </el-form-item>
        <el-form-item label="展现形态">
          <el-switch
            v-model="newGroupCollapsible"
            active-text="开启折叠子菜单（树状下拉展开/收起）"
            inactive-text="平铺分组标题（常规模式）"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="addGroupDialogVisible = false">取消</el-button>
        <el-button type="primary" @click="handleAddGroup">确定创建</el-button>
      </template>
    </el-dialog>

    <!-- 修改一级模块名称 Dialog -->
    <el-dialog
      v-model="editGroupDialogVisible"
      title="修改一级模块名称"
      width="420px"
      append-to-body
      destroy-on-close
    >
      <el-form label-position="top">
        <el-form-item label="模块名称" required>
          <el-input
            v-model="editingGroupTitle"
            placeholder="请输入新模块名称"
            maxlength="20"
            show-word-limit
            @keyup.enter="handleSaveGroupName"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editGroupDialogVisible = false">取消</el-button>
        <el-button type="primary" @click="handleSaveGroupName">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.ui-main-tabs {
  min-width: 0;
  padding: 0 20px 20px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}

.ui-main-tabs :deep(.el-tabs__header) {
  margin-bottom: 16px;
}

.ui-main-tabs :deep(.el-tabs__item) {
  height: 44px;
}

.ui-settings-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.page-head {
  flex-wrap: wrap;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.page-title {
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.03em;
  color: var(--rd-ink);
  margin: 0;
}

.hint {
  font-size: 13px;
  color: var(--rd-muted);
  margin: 4px 0 0;
  line-height: 1.5;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 16px;
}

.section-intro {
  flex: 1 1 320px;
  min-width: 0;
}

.section-intro .hint {
  margin: 0;
}

.head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.head-actions .el-button + .el-button {
  margin-left: 0;
}

.btn-icon {
  margin-right: 4px;
}

.layout-board {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.board-card {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  transition: border-color 0.2s ease;
}

.fixed-card {
  background: var(--rd-surface-subtle);
}

.dynamic-card:hover {
  border-color: var(--rd-line-strong);
}

.drag-over-active {
  background: #f0fdf4 !important;
  border-color: #22c55e !important;
}

.is-dragging {
  opacity: 0.5;
  border: 2px dashed #3b82f6 !important;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--el-border-color-extra-light);
}

.header-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 16px;
}

.group-title {
  font-weight: 600;
  font-size: 14px;
  color: var(--rd-ink);
  cursor: pointer;
}

.group-title:hover {
  color: #2563eb;
}

.fixed-hint {
  font-size: 12px;
  color: var(--rd-muted);
}

.lock-icon {
  color: #9ca3af;
  font-size: 16px;
}

.drag-handle {
  cursor: grab;
  color: #9ca3af;
  font-size: 16px;
  display: flex;
  align-items: center;
  padding: 2px 4px;
  border-radius: 4px;
}

.drag-handle:hover {
  color: #1f2937;
  background: #f3f4f6;
}

.drag-handle:active {
  cursor: grabbing;
}

.collapsible-switch {
  display: flex;
  align-items: center;
  gap: 6px;
}

.switch-label {
  font-size: 12px;
  color: #4b5563;
}

.card-body {
  padding: 8px 12px;
}

.empty-dropzone {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 48px;
  border: 1px dashed #d1d5db;
  border-radius: 6px;
  color: #9ca3af;
  font-size: 13px;
  background: #fafafa;
}

.item-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.fixed-items {
  padding: 8px 12px;
}

.nav-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 6px;
  font-size: 13px;
  transition: all 0.15s ease;
  user-select: none;
}

.fixed-chip {
  background: #e5e7eb;
  color: #4b5563;
}

.dynamic-chip {
  background: var(--rd-accent-soft);
  border: 1px solid var(--el-color-primary-light-7);
  color: var(--rd-accent-strong);
  cursor: grab;
}

.dynamic-chip:hover {
  background: #dbeafe;
  border-color: #93c5fd;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.dynamic-chip:active {
  cursor: grabbing;
}

.item-drag-over {
  border-color: #2563eb !important;
  background: #bfdbfe !important;
  transform: scale(1.04);
}

.is-item-dragging {
  opacity: 0.4;
  border: 1px dashed #2563eb !important;
}

.chip-drag-handle {
  cursor: grab;
  color: #60a5fa;
  font-size: 14px;
}

.chip-drag-handle:hover {
  color: #1d4ed8;
}

.chip-icon {
  font-size: 14px;
}

.chip-label {
  font-weight: 500;
}

.chip-more {
  cursor: pointer;
  padding: 0 4px;
  margin-left: 2px;
  border-radius: 4px;
  color: #60a5fa;
  font-weight: bold;
}

.chip-more:hover {
  background: #bfdbfe;
  color: #1d4ed8;
}

.groups-container {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.group-list-move {
  transition: transform 0.25s ease;
}
</style>
