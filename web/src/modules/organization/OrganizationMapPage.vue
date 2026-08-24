<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { OrganizationUnitPublic, ResearchTopicPublic } from '@ruiding/shared';
import { ORGANIZATION_TYPES } from '@ruiding/shared';
import {
  archiveOrg,
  createOrg,
  getOrg,
  listOrgChildren,
  listOrgRoots,
  mergeOrg,
  moveOrg,
  previewOrgMerge,
  putOrgTopics,
  restoreOrg,
  searchOrgs,
} from '../../api/organization';
import { getTopicTree } from '../../api/catalog';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

type TreeNode = OrganizationUnitPublic & { children?: TreeNode[] };

function placeholderChild(id: number, type: OrganizationUnitPublic['type'], importance: OrganizationUnitPublic['importance']): TreeNode {
  return {
    id: -id,
    parentId: id,
    type,
    name: '…',
    shortName: null,
    province: null,
    city: null,
    address: null,
    website: null,
    importance,
    isInternal: false,
    ownerAccountId: null,
    remark: null,
    rowVersion: 1,
    createdAt: '',
    updatedAt: '',
    archivedAt: null,
    path: [],
    hasChildren: false,
  };
}

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('customer_map'));
const canArchive = computed(() =>
  Boolean(auth.account?.isAdmin || auth.account?.permissions.some((item) => item.module === 'customer_map' && item.canArchive)),
);

const tree = ref<TreeNode[]>([]);
const loading = ref(false);
const errorMessage = ref('');
const detail = ref<Awaited<ReturnType<typeof getOrg>> | null>(null);
const createOpen = ref(false);
const form = ref({ name: '', type: 'university' as OrganizationUnitPublic['type'], parentId: null as number | null });
const selectedId = computed(() => Number(route.query.id || 0) || null);
const q = computed(() => String(route.query.q ?? ''));
const searchHits = ref<OrganizationUnitPublic[]>([]);
const topics = ref<ResearchTopicPublic[]>([]);

function flattenTopics(nodes: ResearchTopicPublic[]): ResearchTopicPublic[] {
  return nodes.flatMap((node) => [node, ...flattenTopics(node.children)]);
}
const topicOptions = computed(() => flattenTopics(topics.value));

function findNode(nodes: TreeNode[], id: number): TreeNode | null {
  for (const node of nodes) {
    if (node.id === id) return node;
    if (node.children) {
      const found = findNode(node.children, id);
      if (found) return found;
    }
  }
  return null;
}

async function refreshChildren(parentId: number) {
  const parent = findNode(tree.value, parentId);
  if (!parent) return;
  const children = await listOrgChildren(parentId);
  parent.hasChildren = children.length > 0;
  parent.children = children.map((item) => ({
    ...item,
    children: item.hasChildren ? [placeholderChild(item.id, item.type, item.importance)] : [],
  }));
}

function openCreate() {
  form.value = {
    name: '',
    type: selectedId.value ? 'college' : 'university',
    parentId: selectedId.value,
  };
  createOpen.value = true;
}

async function loadRoots() {
  loading.value = true;
  errorMessage.value = '';
  try {
    tree.value = (await listOrgRoots()).map((item) => ({
      ...item,
      children: item.hasChildren ? [placeholderChild(item.id, item.type, item.importance)] : [],
    }));
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '无法加载机构树';
  } finally {
    loading.value = false;
  }
}

function openDetailFromTree(data: TreeNode) {
  if (data.id > 0) {
    void openDetail(data.id);
  }
}

async function onExpand(node: TreeNode) {
  if (!node.hasChildren) {
    return;
  }
  if (node.children && node.children.some((item) => item.id > 0)) {
    return;
  }
  const children = await listOrgChildren(node.id);
  node.children = children.map((item) => ({
    ...item,
    children: item.hasChildren ? [placeholderChild(item.id, item.type, item.importance)] : [],
  }));
}

async function openDetail(id: number) {
  void router.replace({ query: { ...route.query, id: String(id) } });
  try {
    detail.value = await getOrg(id);
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '无法读取详情';
  }
}

onMounted(async () => {
  try {
    topics.value = await getTopicTree();
  } catch {
    topics.value = [];
  }
  await loadRoots();
  if (selectedId.value) {
    await openDetail(selectedId.value);
  }
});

watch(q, async (value) => {
  if (!value) {
    searchHits.value = [];
    return;
  }
  const result = await searchOrgs({ q: value });
  searchHits.value = result.items;
});

async function onCreate() {
  try {
    const created = await createOrg({
      ...form.value,
      parentId: form.value.parentId && form.value.parentId > 0 ? form.value.parentId : null,
      confirmSimilar: false,
    });
    createOpen.value = false;
    await loadRoots();
    if (created.parentId) {
      await refreshChildren(created.parentId);
    }
    await openDetail(created.id);
  } catch (error) {
    if (error instanceof ApiClientError && error.envelope.error.fields?.confirmSimilar) {
      try {
        await ElMessageBox.confirm(
          `同级已有：${error.envelope.error.fields.similarNames}。仍要保存吗？`,
          '近似名称',
        );
        const created = await createOrg({ ...form.value, confirmSimilar: true });
        createOpen.value = false;
        await loadRoots();
        if (created.parentId) {
          await refreshChildren(created.parentId);
        }
        await openDetail(created.id);
      } catch {
        /* cancelled */
      }
    } else {
      errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '创建失败';
    }
  }
}

async function onArchive() {
  if (!detail.value) return;
  try {
    if (detail.value.archivedAt) {
      await restoreOrg(detail.value.id, detail.value.rowVersion);
    } else {
      await archiveOrg(detail.value.id, detail.value.rowVersion);
    }
    await openDetail(detail.value.id);
    await loadRoots();
  } catch (error) {
    if (error instanceof ApiClientError && error.envelope.error.fields?.confirmAffiliations) {
      await ElMessageBox.confirm(`仍有 ${error.envelope.error.fields.affiliationCount} 条未结束任职，确认归档？`, '归档确认');
      await archiveOrg(detail.value.id, detail.value.rowVersion, true);
      await openDetail(detail.value.id);
    } else {
      ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '归档失败');
    }
  }
}

async function onMove() {
  if (!detail.value) return;
  const { value } = await ElMessageBox.prompt('新父节点 ID，空表示根', '移动');
  const parentId = value.trim() === '' ? null : Number(value);
  await moveOrg(detail.value.id, parentId, detail.value.rowVersion);
  await loadRoots();
  await openDetail(detail.value.id);
}

async function onMerge() {
  if (!detail.value || !auth.isAdmin) return;
  const { value } = await ElMessageBox.prompt('目标机构 ID', '合并');
  const targetId = Number(value);
  const preview = await previewOrgMerge(detail.value.id, targetId);
  await ElMessageBox.confirm(
    `将 ${preview.sourceName} 合并入 ${preview.targetName}。别名 ${preview.aliasCount}，任职 ${preview.affiliationCount}，研究方向 ${preview.topicCount}，子节点 ${preview.childCount}。`,
    '确认合并',
  );
  await mergeOrg(detail.value.id, {
    targetId,
    rowVersion: preview.sourceRowVersion,
    targetRowVersion: preview.targetRowVersion,
    previewHash: preview.previewHash,
    reason: '界面合并',
  });
  await loadRoots();
  await openDetail(targetId);
}

async function onTopics(topicIds: number[]) {
  if (!detail.value) return;
  await putOrgTopics(detail.value.id, topicIds, detail.value.rowVersion);
  await openDetail(detail.value.id);
}
</script>

<template>
  <el-container class="map">
    <el-aside width="320px">
      <el-input :model-value="q" placeholder="搜索名称/简称/别名" @update:model-value="router.replace({ query: { ...route.query, q: $event } })" />
      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
      <el-skeleton v-if="loading" :rows="8" animated />
      <el-empty v-else-if="tree.length === 0 && !q" description="暂无机构" />
      <ul v-if="searchHits.length" class="hits">
        <li v-for="hit in searchHits" :key="hit.id">
          <el-button link @click="openDetail(hit.id)">{{ hit.path.join(' / ') }}</el-button>
        </li>
      </ul>
      <el-tree
        v-else
        :data="tree"
        node-key="id"
        :props="{ label: 'name', children: 'children' }"
        @node-click="openDetailFromTree"
        @node-expand="onExpand"
      />
      <el-button v-if="canEdit" class="create" type="primary" data-testid="org-create" @click="openCreate">新建机构</el-button>
    </el-aside>
    <el-main>
      <el-empty v-if="!detail" description="选择左侧机构查看详情" />
      <el-card v-else>
        <template #header>{{ detail.path.join(' / ') }}</template>
        <el-descriptions :column="1" border>
          <el-descriptions-item label="类型"><span data-testid="org-detail-type">{{ detail.type }}</span></el-descriptions-item>
          <el-descriptions-item label="重要性">{{ detail.importance }}</el-descriptions-item>
          <el-descriptions-item label="地区">{{ detail.province }} {{ detail.city }}</el-descriptions-item>
          <el-descriptions-item label="归档">{{ detail.archivedAt ? '已归档' : '有效' }}</el-descriptions-item>
          <el-descriptions-item label="当前任职">{{ detail.currentAffiliationCount ?? 0 }}</el-descriptions-item>
          <el-descriptions-item label="别名">{{ detail.aliases.map((item) => item.alias).join('、') || '—' }}</el-descriptions-item>
          <el-descriptions-item label="子节点">{{ detail.children.map((item) => item.name).join('、') || '—' }}</el-descriptions-item>
        </el-descriptions>
        <h4>研究方向</h4>
        <el-select
          :model-value="detail.topicIds ?? []"
          multiple
          filterable
          :disabled="!canEdit"
          placeholder="选择研究方向"
          data-testid="org-topics"
          @update:model-value="onTopics"
        >
          <el-option v-for="topic in topicOptions" :key="topic.id" :label="topic.path.join(' / ')" :value="topic.id" />
        </el-select>
        <div class="actions">
          <el-button
            v-if="canEdit"
            data-testid="org-create-contact"
            @click="router.push({ path: '/contacts', query: { organizationUnitId: String(detail.id) } })"
          >
            新建联系人
          </el-button>
          <el-button v-if="canEdit" @click="onMove">移动</el-button>
          <el-button v-if="canArchive" @click="onArchive">{{ detail.archivedAt ? '恢复机构' : '归档机构' }}</el-button>
          <el-button v-if="auth.isAdmin" type="danger" @click="onMerge">合并机构</el-button>
        </div>
      </el-card>
    </el-main>
    <el-dialog v-model="createOpen" title="新建机构">
      <el-form label-position="top">
        <el-form-item label="名称"><el-input v-model="form.name" data-testid="org-name" /></el-form-item>
        <el-form-item label="类型">
          <el-select v-model="form.type" data-testid="org-type">
            <el-option v-for="item in ORGANIZATION_TYPES" :key="item" :label="item" :value="item" />
          </el-select>
        </el-form-item>
        <el-form-item label="父节点 ID"><el-input v-model.number="form.parentId" data-testid="org-parent-id" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" data-testid="org-save" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>
  </el-container>
</template>

<style scoped>
.map { min-height: 70vh; }
.hits { list-style: none; padding: 8px; }
.create { margin: 12px; }
.actions { margin-top: 16px; display: flex; gap: 8px; }
</style>
