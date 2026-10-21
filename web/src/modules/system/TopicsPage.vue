<script setup lang="ts">
import RelatedQueryButton from '../../components/RelatedQueryButton.vue';
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import type { ResearchTopicPublic } from '@ruiding/shared';
import {
  activateTopic,
  createTopic,
  deactivateTopic,
  getTopicTree,
  moveTopic,
  patchTopic,
} from '../../api/catalog';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';
import ModuleNavTabs from '../../components/ModuleNavTabs.vue';

const PRODUCT_TABS = [
  { label: '产品型号', path: '/system/products' },
  { label: '研究方向', path: '/system/topics' },
];

const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('system'));
const tree = ref<ResearchTopicPublic[]>([]);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const keyword = ref('');
const createOpen = ref(false);
const moveOpen = ref(false);
const createForm = ref({ name: '', parentId: null as number | null, sortOrder: 0 });
const moving = ref<ResearchTopicPublic | null>(null);
const moveParentId = ref<number | null>(null);

function flatten(nodes: ResearchTopicPublic[]): ResearchTopicPublic[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

const allNodes = computed(() => flatten(tree.value));
const filteredTree = computed(() => {
  const q = keyword.value.trim();
  if (!q) {
    return tree.value;
  }
  const match = (node: ResearchTopicPublic): ResearchTopicPublic | null => {
    const children = node.children
      .map(match)
      .filter((item): item is ResearchTopicPublic => item !== null);
    if (node.name.includes(q) || children.length > 0) {
      return { ...node, children };
    }
    return null;
  };
  return tree.value.map(match).filter((item): item is ResearchTopicPublic => item !== null);
});

const selectableParents = computed(() => allNodes.value.filter((node) => node.isActive));
const moveTargetPath = computed(() => {
  if (moveParentId.value === null) {
    return '无上级（作为顶级）';
  }
  return allNodes.value.find((node) => node.id === moveParentId.value)?.path.join(' / ') ?? '';
});

async function load() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    tree.value = await getTopicTree(true);
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载研究方向');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
});

function conflictText(error: unknown): string {
  return formatApiError(error, '保存失败');
}

async function onCreate() {
  try {
    await createTopic(createForm.value);
    createOpen.value = false;
    await load();
  } catch (error) {
    errorMessage.value = conflictText(error);
  }
}

async function onRename(node: ResearchTopicPublic) {
  const { value } = await ElMessageBox.prompt('新名称', '重命名', { inputValue: node.name });
  try {
    await patchTopic(node.id, { name: value, rowVersion: node.rowVersion });
    await load();
  } catch (error) {
    errorMessage.value = conflictText(error);
  }
}

async function onToggle(node: ResearchTopicPublic) {
  try {
    if (node.isActive) {
      if (node.children.length > 0) {
        await ElMessageBox.confirm('停用上级分类不会自动停用下级，下级仍可继续使用。', '确认停用');
      }
      await deactivateTopic(node.id, node.rowVersion);
    } else {
      await activateTopic(node.id, node.rowVersion);
    }
    await load();
  } catch (error) {
    if (error !== 'cancel') {
      errorMessage.value = formatApiError(error, '更新失败');
    }
  }
}

function openMove(node: ResearchTopicPublic) {
  moving.value = node;
  moveParentId.value = node.parentId;
  moveOpen.value = true;
}

async function onMove() {
  if (!moving.value) {
    return;
  }
  try {
    await moveTopic(moving.value.id, moveParentId.value, moving.value.rowVersion);
    moveOpen.value = false;
    await load();
  } catch (error) {
    errorMessage.value = conflictText(error);
    ElMessage.error(errorMessage.value);
  }
}
</script>

<template>
  <div class="topics-page">
    <ModuleNavTabs :tabs="PRODUCT_TABS" />
    <header class="page-head">
      <div>
        <h1>研究方向</h1>
        <p class="hint">维护高校科研方向、课题领域与重点学科树状层级</p>
      </div>
      <el-button
        v-if="canEdit"
        type="primary"
        data-testid="topic-create"
        @click="createOpen = true"
      >
        <el-icon class="btn-icon"><Plus /></el-icon>新建方向
      </el-button>
    </header>

    <el-card class="list-card">
      <div class="filters">
        <el-input v-model="keyword" placeholder="搜索研究方向名称" clearable class="search-input" />
      </div>

      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />

      <MotionReveal :content-key="loading ? 'loading' : String(filteredTree.length)">
        <el-skeleton v-if="loading" :rows="6" animated />
        <el-empty
          v-else-if="filteredTree.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的研究方向')"
        />
        <div v-else class="tree-container">
          <el-tree
            :data="filteredTree"
            node-key="id"
            default-expand-all
            :props="{ label: 'name', children: 'children' }"
          >
            <template #default="{ data }">
              <span class="tree-row">
                <span class="tree-name">{{ data.name }}</span>
<RelatedQueryButton entity-type="research_topic" :entity-id="data.id" />
                <el-tag v-if="!data.isActive" size="small" type="info" effect="light">已停用</el-tag>
                <span v-if="canEdit" class="actions">
                  <el-button link type="primary" @click.stop="onRename(data)">重命名</el-button>
                  <el-button link type="primary" @click.stop="openMove(data)">移动</el-button>
                  <el-button
                    link
                    :type="data.isActive ? 'danger' : 'success'"
                    @click.stop="onToggle(data)"
                  >
                    {{ data.isActive ? '停用' : '启用' }}
                  </el-button>
                </span>
              </span>
            </template>
          </el-tree>
        </div>
      </MotionReveal>
    </el-card>

    <el-dialog v-model="createOpen" title="新建研究方向" append-to-body>
      <el-form label-position="top">
        <el-form-item label="名称"
          ><el-input v-model="createForm.name" data-testid="topic-name"
        /></el-form-item>
        <el-form-item label="上级分类">
          <el-select
            v-model="createForm.parentId"
            clearable
            filterable
            placeholder="无上级（作为顶级，仅显示启用项）"
            style="width: 100%"
          >
            <el-option
              v-for="node in selectableParents"
              :key="node.id"
              :label="node.path.join(' / ')"
              :value="node.id"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" data-testid="topic-save" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="moveOpen" title="移动研究方向" append-to-body>
      <p v-if="moving" class="move-path">当前路径：{{ moving.path.join(' / ') }}</p>
      <el-form-item label="新的上级分类">
        <el-select
          v-model="moveParentId"
          clearable
          filterable
          placeholder="无上级（作为顶级）"
          style="width: 100%"
        >
          <el-option
            v-for="node in selectableParents.filter((item) => item.id !== moving?.id)"
            :key="node.id"
            :label="node.path.join(' / ')"
            :value="node.id"
          />
        </el-select>
      </el-form-item>
      <p class="move-preview">移动后路径：{{ moveTargetPath }}{{ moving ? ` / ${moving.name}` : '' }}</p>
      <template #footer>
        <el-button @click="moveOpen = false">取消</el-button>
        <el-button type="primary" @click="onMove">确认移动</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.topics-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.page-head h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 650;
  letter-spacing: -0.03em;
}

.hint {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.btn-icon {
  margin-right: 4px;
}

.list-card {
  --el-card-border-color: var(--rd-line);
  --el-card-border-radius: var(--rd-radius-lg);
  --el-card-padding: 16px 20px;
}

.filters {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 14px;
  padding: 8px 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: var(--rd-surface-subtle);
}

.search-input {
  max-width: 360px;
}

.tree-container {
  padding: 4px 0;
}

.tree-row {
  display: flex;
  gap: 10px;
  align-items: center;
  width: 100%;
  padding-right: 8px;
}

.tree-name {
  font-weight: 500;
}

.actions {
  display: inline-flex;
  gap: 8px;
  margin-left: auto;
}

.move-path,
.move-preview {
  margin: 8px 0;
  color: var(--rd-ink-soft);
  font-size: 13px;
}
</style>
