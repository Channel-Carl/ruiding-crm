<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { OrganizationUnitPublic, ResearchTopicPublic } from '@ruiding/shared';
import { ORGANIZATION_TYPES, ORGANIZATION_TYPE_LABELS, ORGANIZATION_IMPORTANCE_LABELS, labelOf } from '@ruiding/shared';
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
import { getOrgOverview } from '../../api/organization';
import type { OrganizationOverview } from '@ruiding/shared';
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
const form = ref({
  name: '',
  type: 'university' as OrganizationUnitPublic['type'],
  parentId: null as number | null,
  parentLabel: '',
});
const orgContacts = ref<Array<{ id: number; name: string }>>([]);
const orgNeeds = ref<Array<{ id: number; title: string }>>([]);
const overview = ref<OrganizationOverview | null>(null);
const moveOpen = ref(false);
const moveParentId = ref<number | null>(null);
const moveParentLabel = ref('');
const mergeOpen = ref(false);
const mergeTargetId = ref(0);
const mergeTargetLabel = ref('');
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
    parentLabel: detail.value?.path.join(' / ') ?? '',
  };
  createOpen.value = true;
}

async function searchParentOrg(query: string, cb: (items: Array<{ value: string; id: number }>) => void) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await searchOrgs({ q: query, limit: '10' });
    cb(data.items.map((item) => ({ value: item.path.join(' / '), id: item.id })));
  } catch {
    cb([]);
  }
}

function onPickParent(item: { id: number; value: string }) {
  form.value.parentId = item.id;
  form.value.parentLabel = item.value;
}

async function resolveParentId(label: string): Promise<number | null> {
  const query = label.trim();
  if (!query) return null;
  const result = await searchOrgs({ q: query, limit: '10' });
  const exact = result.items.find(
    (item) => item.path.join(' / ') === query || item.name === query,
  );
  return exact?.id ?? result.items[0]?.id ?? null;
}

async function ensureNodeInTree(orgId: number): Promise<void> {
  const org = await getOrg(orgId);
  if (org.parentId) {
    await ensureNodeInTree(org.parentId);
    const parentNode = findNode(tree.value, org.parentId);
    if (parentNode?.hasChildren) {
      const onlyPlaceholder =
        !parentNode.children || parentNode.children.every((item) => item.id < 0);
      if (onlyPlaceholder) {
        await onExpand(parentNode);
      }
    }
  }
}

function buildCreatePayload(parentId: number | null, confirmSimilar = false) {
  return {
    name: form.value.name.trim(),
    type: form.value.type,
    parentId,
    confirmSimilar,
  };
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
    // slice-06 6D: one overview call feeds all five blocks (contacts/opps/contracts/assets/service).
    const data = await getOrgOverview(id);
    overview.value = data;
    orgContacts.value = data.contacts.items.map((c) => ({ id: c.id, name: c.name }));
    orgNeeds.value = data.opportunities.items.map((n) => ({ id: n.id, title: n.title }));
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

async function refreshTreeAfterChange(parentId: number | null) {
  await loadRoots();
  if (parentId) {
    await ensureNodeInTree(parentId);
    await refreshChildren(parentId);
  }
}

async function onCreate() {
  const parentLabel = form.value.parentLabel.trim();
  let parentId = form.value.parentId;
  if (parentLabel) {
    parentId = (await resolveParentId(parentLabel)) ?? parentId;
  }
  try {
    const created = await createOrg(buildCreatePayload(parentId, false));
    createOpen.value = false;
    await refreshTreeAfterChange(created.parentId);
    await openDetail(created.id);
  } catch (error) {
    if (error instanceof ApiClientError && error.envelope.error.fields?.confirmSimilar) {
      try {
        await ElMessageBox.confirm(
          `同级已有：${error.envelope.error.fields.similarNames}。仍要保存吗？`,
          '近似名称',
        );
        const created = await createOrg(buildCreatePayload(parentId, true));
        createOpen.value = false;
        await refreshTreeAfterChange(created.parentId);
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
  moveParentId.value = null;
  moveParentLabel.value = '';
  moveOpen.value = true;
}

async function confirmMove() {
  if (!detail.value) return;
  const parentLabel = moveParentLabel.value.trim();
  let parentId = moveParentId.value;
  if (parentLabel) {
    parentId = (await resolveParentId(parentLabel)) ?? parentId;
  }
  try {
    const oldParentId = detail.value.parentId;
    await moveOrg(detail.value.id, parentId, detail.value.rowVersion);
    moveOpen.value = false;
    await refreshTreeAfterChange(parentId);
    if (oldParentId && oldParentId !== parentId) {
      const oldParent = findNode(tree.value, oldParentId);
      if (oldParent) await refreshChildren(oldParentId);
    }
    await openDetail(detail.value.id);
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '移动失败');
  }
}

async function onMerge() {
  if (!detail.value || !auth.isAdmin) return;
  mergeTargetId.value = 0;
  mergeTargetLabel.value = '';
  mergeOpen.value = true;
}

async function confirmMerge() {
  if (!detail.value || !mergeTargetId.value) return;
  try {
    const preview = await previewOrgMerge(detail.value.id, mergeTargetId.value);
    await ElMessageBox.confirm(
      `将 ${preview.sourceName} 合并入 ${preview.targetName}。别名 ${preview.aliasCount}，任职 ${preview.affiliationCount}，研究方向 ${preview.topicCount}，下级机构 ${preview.childCount}。`,
      '确认合并',
    );
    await mergeOrg(detail.value.id, {
      targetId: mergeTargetId.value,
      rowVersion: preview.sourceRowVersion,
      targetRowVersion: preview.targetRowVersion,
      previewHash: preview.previewHash,
      reason: '界面合并',
    });
    mergeOpen.value = false;
    await loadRoots();
    await openDetail(mergeTargetId.value);
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '合并失败');
    }
  }
}

async function onTopics(topicIds: number[]) {
  if (!detail.value) return;
  await putOrgTopics(detail.value.id, topicIds, detail.value.rowVersion);
  await openDetail(detail.value.id);
}
</script>

<template>
  <div class="page-split">
    <aside class="page-split__aside">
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
    </aside>
    <main class="page-split__main">
      <el-empty v-if="!detail" description="选择左侧机构查看详情" />
      <el-card v-else>
        <template #header>{{ detail.path.join(' / ') }}</template>
        <el-descriptions :column="1" border>
          <el-descriptions-item label="类型"><span data-testid="org-detail-type">{{ labelOf(ORGANIZATION_TYPE_LABELS, detail.type) }}</span></el-descriptions-item>
          <el-descriptions-item label="重要性">{{ labelOf(ORGANIZATION_IMPORTANCE_LABELS, detail.importance) }}</el-descriptions-item>
          <el-descriptions-item label="地区">{{ detail.province }} {{ detail.city }}</el-descriptions-item>
          <el-descriptions-item label="归档">{{ detail.archivedAt ? '已归档' : '有效' }}</el-descriptions-item>
          <el-descriptions-item label="当前任职">{{ detail.currentAffiliationCount ?? 0 }}</el-descriptions-item>
          <el-descriptions-item label="别名">{{ detail.aliases.map((item) => item.alias).join('、') || '—' }}</el-descriptions-item>
          <el-descriptions-item label="下级机构">{{ detail.children.map((item) => item.name).join('、') || '—' }}</el-descriptions-item>
        </el-descriptions>
        <h4>联系人<span v-if="overview && overview.contacts.total > overview.contacts.items.length">（{{ overview.contacts.total }}）</span></h4>
        <ul v-if="orgContacts.length" class="mini-list">
          <li v-for="item in orgContacts" :key="item.id">
            <el-button link @click="router.push({ path: '/contacts', query: { contactId: String(item.id) } })">
              {{ item.name }}
            </el-button>
          </li>
        </ul>
        <p v-else class="hint">暂无</p>
        <h4>销售机会<span v-if="overview && overview.opportunities.total > overview.opportunities.items.length">（{{ overview.opportunities.total }}）</span></h4>
        <ul v-if="orgNeeds.length" class="mini-list">
          <li v-for="item in orgNeeds" :key="item.id">
            <el-button link @click="router.push(`/opportunities/${item.id}`)">{{ item.title }}</el-button>
          </li>
        </ul>
        <p v-else class="hint">暂无</p>
        <template v-if="overview">
          <h4>合同<span v-if="!overview.contracts.forbidden && overview.contracts.total > overview.contracts.items.length">（{{ overview.contracts.total }}）</span></h4>
          <ul v-if="overview.contracts.items.length" class="mini-list">
            <li v-for="item in overview.contracts.items" :key="item.id">
              <el-button link @click="router.push(`/contracts/${item.id}`)">
                {{ item.contractNo }}<span v-if="item.outstandingCents > 0"> · 未收 {{ (item.outstandingCents / 100).toLocaleString() }} 元</span>
              </el-button>
            </li>
          </ul>
          <p v-else-if="overview.contracts.forbidden" class="hint">无合同查看权限</p>
          <p v-else class="hint">暂无</p>
          <h4>设备<span v-if="overview.assets.total > overview.assets.items.length">（{{ overview.assets.total }}）</span></h4>
          <ul v-if="overview.assets.items.length" class="mini-list">
            <li v-for="item in overview.assets.items" :key="item.id">
              <el-button link @click="router.push(`/assets/${item.id}`)">
                {{ item.brand }} {{ item.model }}<span v-if="item.serialNo"> · {{ item.serialNo }}</span><span v-if="item.warrantyUntil"> · 过保 {{ item.warrantyUntil }}</span>
              </el-button>
            </li>
          </ul>
          <p v-else class="hint">暂无</p>
          <h4>售后<span v-if="overview.serviceCases.total > overview.serviceCases.items.length">（{{ overview.serviceCases.total }}）</span></h4>
          <ul v-if="overview.serviceCases.items.length" class="mini-list">
            <li v-for="item in overview.serviceCases.items" :key="item.id">
              <el-button link @click="router.push(`/service-cases/${item.id}`)">
                {{ item.subject }}<span v-if="item.scheduledAt"> · 预约 {{ item.scheduledAt.slice(0, 16).replace('T', ' ') }}</span>
              </el-button>
            </li>
          </ul>
          <p v-else class="hint">暂无</p>
        </template>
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
    </main>
    <el-dialog v-model="createOpen" title="新建机构">
      <el-form label-position="top">
        <el-form-item label="名称"><el-input v-model="form.name" data-testid="org-name" /></el-form-item>
        <el-form-item label="类型">
          <el-select v-model="form.type" data-testid="org-type">
            <el-option v-for="item in ORGANIZATION_TYPES" :key="item" :label="labelOf(ORGANIZATION_TYPE_LABELS, item)" :value="item" />
          </el-select>
        </el-form-item>
        <el-form-item label="上级机构">
          <el-autocomplete
            v-model="form.parentLabel"
            :fetch-suggestions="searchParentOrg"
            placeholder="搜索并点选上级机构（可空）"
            clearable
            style="width: 100%"
            @select="onPickParent"
            @clear="() => { form.parentId = null; form.parentLabel = '' }"
            @input="() => { form.parentId = null }"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" data-testid="org-save" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="moveOpen" title="移动机构" width="420px">
      <el-form label-position="top">
        <el-form-item label="新的上级机构">
          <el-autocomplete
            v-model="moveParentLabel"
            :fetch-suggestions="searchParentOrg"
            placeholder="搜索并点选，留空放到最上级"
            clearable
            style="width: 100%"
            @select="(item: { id: number; value: string }) => { moveParentId = item.id; moveParentLabel = item.value }"
            @clear="() => { moveParentId = null; moveParentLabel = '' }"
            @input="() => { moveParentId = null }"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="moveOpen = false">取消</el-button>
        <el-button type="primary" @click="confirmMove">确定</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="mergeOpen" title="合并机构" width="420px">
      <el-form label-position="top">
        <el-form-item label="并入目标机构">
          <el-autocomplete
            v-model="mergeTargetLabel"
            :fetch-suggestions="searchParentOrg"
            placeholder="搜索要并入的机构"
            style="width: 100%"
            @select="(item: { id: number; value: string }) => { mergeTargetId = item.id; mergeTargetLabel = item.value }"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="mergeOpen = false">取消</el-button>
        <el-button type="primary" :disabled="!mergeTargetId" @click="confirmMerge">确定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.hits { list-style: none; padding: 8px 0; margin: 0; }
.create { margin-top: 12px; width: 100%; }
.actions { margin-top: 16px; display: flex; gap: 8px; flex-wrap: wrap; }
h4 { margin: 16px 0 8px; font-size: 14px; font-weight: 600; }
.mini-list { list-style: none; padding: 0; margin: 0 0 8px; }
.hint { color: var(--rd-muted); font-size: 12px; margin: 0 0 8px; }
</style>
