<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { OfficeBuilding, Plus, Search } from '@element-plus/icons-vue';
import type { OrganizationUnitPublic, ResearchTopicPublic } from '@ruiding/shared';
import { ORGANIZATION_TYPES, ORGANIZATION_TYPE_LABELS, labelOf } from '@ruiding/shared';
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
import { listContacts, getContact } from '../../api/contact';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import OrgEditDialog from './OrgEditDialog.vue';
import Org360Panel from './Org360Panel.vue';
import OrgMapInspector from './OrgMapInspector.vue';
import OrgMindMap, { type MapOrgNode } from './OrgMindMap.vue';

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
const canOpportunityEdit = computed(() => auth.canEdit('opportunity') || auth.canEdit('research'));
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
const orgContacts = ref<Array<{ id: number; name: string; title: string | null }>>([]);
const overview = ref<OrganizationOverview | null>(null);
const editOpen = ref(false);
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
const topicsEditing = ref(false);

const mapData = ref<Record<number, MapOrgNode>>({});
const mapEpoch = ref(0);
const mapRootId = ref<number | null>(null);
const collapsedOrgs = ref<number[]>([]);
const expandedContacts = ref<number[]>([]);
const expandingAll = ref(false);
const selectedContactId = ref<number | null>(null);
const contactInspector = ref<{
  id: number;
  name: string;
  title: string | null;
  organizationPath: string[];
  position: string | null;
} | null>(null);

const view360 = computed(() => route.query.view === '360');

function countLoadedNodes(nodes: TreeNode[]): number {
  return nodes.reduce(
    (total, node) => total + (node.id > 0 ? 1 : 0) + countLoadedNodes((node.children ?? []).filter((item) => item.id > 0)),
    0,
  );
}

const loadedNodeCount = computed(() => countLoadedNodes(tree.value));

function treeNodeCount(node: TreeNode): number {
  const loadedChildren = (node.children ?? []).filter((item) => item.id > 0).length;
  return loadedChildren || node.contactCount || 0;
}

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

const mapRootTree = computed(() => {
  void mapEpoch.value;
  if (!mapRootId.value) return null;
  return buildMapTree(mapRootId.value);
});

function bumpMap() {
  mapEpoch.value += 1;
}

function buildMapTree(orgId: number): MapOrgNode | null {
  const base = mapData.value[orgId];
  if (!base) return null;
  const childOrgs = (base.childOrgs ?? []).map((child) => {
    const built = buildMapTree(child.id);
    return built ?? child;
  });
  return { ...base, childOrgs };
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

function upsertMapOrg(org: OrganizationUnitPublic & { topicIds?: number[]; currentAffiliationCount?: number; children?: OrganizationUnitPublic[] }) {
  const existing = mapData.value[org.id];
  mapData.value[org.id] = {
    ...existing,
    ...org,
    topicCount: org.topicIds?.length ?? org.topicCount ?? existing?.topicCount ?? 0,
    contactCount: org.currentAffiliationCount ?? org.contactCount ?? existing?.contactCount ?? 0,
    childOrgs: existing?.childOrgs ?? org.children ?? existing?.childOrgs,
    contacts: existing?.contacts,
    contactsLoaded: existing?.contactsLoaded,
  };
}

async function loadMapChildren(orgId: number) {
  const children = await listOrgChildren(orgId);
  const node = mapData.value[orgId];
  if (!node) return;
  node.childOrgs = children;
  for (const child of children) {
    upsertMapOrg(child);
  }
  bumpMap();
}

async function loadMapContacts(orgId: number) {
  const node = mapData.value[orgId];
  if (!node) return;
  const result = await listContacts({ organizationUnitId: String(orgId), pageSize: '30' });
  node.contacts = result.items.map((item) => ({
    id: item.id,
    name: item.name,
    position: item.title,
  }));
  node.contactsLoaded = true;
  bumpMap();
}

async function ensureMapPath(seed: Awaited<ReturnType<typeof getOrg>>) {
  upsertMapOrg(seed);
  if (seed.children?.length) {
    const node = mapData.value[seed.id];
    if (node) node.childOrgs = seed.children;
    for (const child of seed.children) {
      upsertMapOrg(child);
    }
  }

  const chain: number[] = [];
  let current = seed;
  while (current.parentId) {
    const parent = await getOrg(current.parentId);
    upsertMapOrg(parent);
    if (parent.children?.length) {
      const parentNode = mapData.value[parent.id];
      if (parentNode) parentNode.childOrgs = parent.children;
      for (const child of parent.children) {
        upsertMapOrg(child);
      }
    }
    chain.unshift(parent.id);
    current = parent;
  }

  mapRootId.value = current.id;
  collapsedOrgs.value = collapsedOrgs.value.filter((id) => id !== seed.id && !chain.includes(id));
  const needChildren = chain.filter((id) => !mapData.value[id]?.childOrgs?.length);
  if (needChildren.length) {
    await Promise.all(needChildren.map((id) => loadMapChildren(id)));
  } else {
    bumpMap();
  }
}

async function openContactInspector(contactId: number, orgId: number) {
  selectedContactId.value = contactId;
  try {
    const data = await getContact(contactId);
    const aff = data.affiliations.find((item) => item.organizationUnitId === orgId && !item.endDate);
    contactInspector.value = {
      id: data.id,
      name: data.name,
      title: data.title,
      organizationPath: aff?.organizationPath ?? mapData.value[orgId]?.path ?? [],
      position: aff?.position ?? null,
    };
  } catch {
    const cached = mapData.value[orgId]?.contacts?.find((item) => item.id === contactId);
    contactInspector.value = {
      id: contactId,
      name: cached?.name ?? '联系人',
      title: null,
      organizationPath: mapData.value[orgId]?.path ?? [],
      position: cached?.position ?? null,
    };
  }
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
  const exact = result.items.find((item) => item.path.join(' / ') === query || item.name === query);
  return exact?.id ?? result.items[0]?.id ?? null;
}

async function ensureNodeInTree(orgId: number): Promise<void> {
  const org = await getOrg(orgId);
  if (org.parentId) {
    await ensureNodeInTree(org.parentId);
    const parentNode = findNode(tree.value, org.parentId);
    if (parentNode?.hasChildren) {
      const onlyPlaceholder = !parentNode.children || parentNode.children.every((item) => item.id < 0);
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
  if (!node.hasChildren) return;
  if (node.children && node.children.some((item) => item.id > 0)) return;
  const children = await listOrgChildren(node.id);
  node.children = children.map((item) => ({
    ...item,
    children: item.hasChildren ? [placeholderChild(item.id, item.type, item.importance)] : [],
  }));
}

async function openDetail(id: number, options?: { keepMap?: boolean }) {
  selectedContactId.value = null;
  contactInspector.value = null;
  const query: Record<string, string> = { ...route.query, id: String(id) } as Record<string, string>;
  if (!view360.value) {
    delete query.view;
  }
  void router.replace({ query });
  try {
    const [org, data, contactsResult] = await Promise.all([
      getOrg(id),
      getOrgOverview(id),
      listContacts({ organizationUnitId: String(id), includeDescendants: 'true', pageSize: '20' }),
    ]);
    detail.value = org;
    overview.value = data;
    const titleById = new Map(contactsResult.items.map((contact) => [contact.id, contact.title]));
    orgContacts.value = data.contacts.items.map((contact) => ({
      id: contact.id,
      name: contact.name,
      title: titleById.get(contact.id) ?? null,
    }));
    if (options?.keepMap) {
      upsertMapOrg(org);
      bumpMap();
    } else {
      await ensureMapPath(org);
    }
    const selectedMapNode = mapData.value[id];
    if ((selectedMapNode?.contactCount ?? 0) > 0) {
      if (!selectedMapNode?.contactsLoaded) await loadMapContacts(id);
      if (!expandedContacts.value.includes(id)) {
        expandedContacts.value = [...expandedContacts.value, id];
      }
    }
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '无法读取详情';
  }
}

function open360() {
  void router.replace({ query: { ...route.query, view: '360' } });
}

function backToMap() {
  const query = { ...route.query };
  delete query.view;
  void router.replace({ query });
}

function onSelectOrgFromMap(orgId: number) {
  void openDetail(orgId, { keepMap: true });
}

function onSelectContactFromMap(contactId: number, orgId: number) {
  void openContactInspector(contactId, orgId);
}

async function toggleOrgCollapse(orgId: number) {
  const node = mapData.value[orgId];
  const collapsed = collapsedOrgs.value.includes(orgId);
  const unloaded = Boolean(node?.hasChildren && !node.childOrgs?.length);
  if (collapsed || unloaded) {
    collapsedOrgs.value = collapsedOrgs.value.filter((id) => id !== orgId);
    if (unloaded) await loadMapChildren(orgId);
  } else {
    collapsedOrgs.value = [...collapsedOrgs.value, orgId];
  }
}

async function toggleContacts(orgId: number) {
  if (expandedContacts.value.includes(orgId)) {
    expandedContacts.value = expandedContacts.value.filter((id) => id !== orgId);
  } else {
    if (!mapData.value[orgId]?.contactsLoaded) {
      await loadMapContacts(orgId);
    }
    expandedContacts.value = [...expandedContacts.value, orgId];
  }
}

function expandAllLoaded() {
  void expandAllOrganizations();
}

async function expandAllOrganizations() {
  if (!mapRootId.value || expandingAll.value) return;
  expandingAll.value = true;
  const queue = [mapRootId.value];
  const visited = new Set<number>();
  try {
    while (queue.length) {
      const batch = queue.splice(0, 6).filter((id) => !visited.has(id));
      batch.forEach((id) => visited.add(id));
      await Promise.all(batch.map(async (id) => {
        const node = mapData.value[id];
        if (node?.hasChildren && !node.childOrgs?.length) {
          await loadMapChildren(id);
        }
        const refreshedNode = mapData.value[id];
        if ((refreshedNode?.contactCount ?? 0) > 0 && !refreshedNode?.contactsLoaded) {
          await loadMapContacts(id);
        }
      }));
      for (const id of batch) {
        for (const child of mapData.value[id]?.childOrgs ?? []) {
          if (!visited.has(child.id)) queue.push(child.id);
        }
      }
    }
    collapsedOrgs.value = [];
    expandedContacts.value = [...visited].filter((id) => (mapData.value[id]?.contacts?.length ?? 0) > 0);
    bumpMap();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '无法展开全部机构');
  } finally {
    expandingAll.value = false;
  }
}

function moreContacts(orgId: number) {
  void router.push({ path: '/contacts', query: { organizationUnitId: String(orgId) } });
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
      await refreshChildren(oldParentId);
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
  topicsEditing.value = false;
  await openDetail(detail.value.id);
}

function onEdit() {
  editOpen.value = true;
}

async function onEditSaved() {
  if (!detail.value) return;
  await loadRoots();
  await openDetail(detail.value.id);
}

function onMore(command: string | number | object) {
  if (command === 'move') void onMove();
  else if (command === 'archive') void onArchive();
  else if (command === 'merge') void onMerge();
}

function onCreateContact() {
  if (!detail.value) return;
  void router.push({ path: '/contacts', query: { create: '1', organizationUnitId: String(detail.value.id) } });
}

function onCreateOpportunity() {
  if (!detail.value) return;
  void router.push({ path: '/opportunities', query: { create: '1', organizationUnitId: String(detail.value.id) } });
}
</script>

<template>
  <div class="customer-map-page">
    <div class="map-command-bar">
      <el-button v-if="canEdit" type="primary" data-testid="org-create" @click="openCreate">
        <el-icon><Plus /></el-icon>
        新建机构
      </el-button>
      <div class="command-search">
        <el-input
          :model-value="q"
          placeholder="搜索机构、课题组或联系人所在机构"
          clearable
          @update:model-value="router.replace({ query: { ...route.query, q: $event } })"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
      </div>
      <span v-if="detail" class="current-path">{{ detail.path.join(' / ') }}</span>
      <span class="command-spacer" />
      <el-button v-if="detail" plain @click="open360">查看客户 360</el-button>
    </div>

    <aside class="page-split__aside customer-tree-panel">
      <div class="aside-heading">
        <div>
          <strong>组织架构树</strong>
          <span>按层级浏览客户关系</span>
        </div>
        <span class="loaded-count">已载 {{ loadedNodeCount }}</span>
      </div>
      <el-input class="tree-search" :model-value="q" placeholder="搜索组织名称" clearable @update:model-value="router.replace({ query: { ...route.query, q: $event } })">
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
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
        :current-node-key="selectedId"
        highlight-current
        :props="{ label: 'name', children: 'children' }"
        @node-click="openDetailFromTree"
        @node-expand="onExpand"
      >
        <template #default="{ data }">
          <span class="tree-node-row">
            <span class="tree-type-mark" :class="`tree-type-mark--${data.type}`">
              <el-icon><OfficeBuilding /></el-icon>
            </span>
            <span class="tree-node-label">{{ data.name }}</span>
            <span v-if="treeNodeCount(data)" class="tree-node-count">{{ treeNodeCount(data) }}</span>
          </span>
        </template>
      </el-tree>
      <button v-if="canEdit" class="tree-collapse-hint" type="button" @click="openCreate">
        <el-icon><Plus /></el-icon>
        在当前层级新建机构
      </button>
    </aside>

    <div class="customer-map-workspace">
      <template v-if="view360 && detail">
        <div class="workspace-360">
          <div class="workspace-360-bar">
            <el-button link type="primary" @click="backToMap">返回关系图谱</el-button>
          </div>
          <Org360Panel
            :detail="detail"
            :overview="overview"
            :org-contacts="orgContacts"
            :topics-editing="topicsEditing"
            :topic-options="topicOptions"
            :can-edit="canEdit"
            :can-opportunity-edit="canOpportunityEdit"
            :can-archive="canArchive"
            :is-admin="auth.isAdmin"
            @edit="onEdit"
            @create-contact="onCreateContact"
            @create-opportunity="onCreateOpportunity"
            @more="onMore"
            @topics="onTopics"
            @open-detail="openDetail"
            @toggle-topics-editing="topicsEditing = !topicsEditing"
          />
        </div>
      </template>

      <template v-else>
        <OrgMindMap
          :root-org="mapRootTree"
          :collapsed-orgs="collapsedOrgs"
          :expanded-contacts="expandedContacts"
          :expanding-all="expandingAll"
          :selected-org-id="selectedId"
          :selected-contact-id="selectedContactId"
          @select-org="onSelectOrgFromMap"
          @select-contact="onSelectContactFromMap"
          @toggle-org-collapse="toggleOrgCollapse"
          @toggle-contacts="toggleContacts"
          @expand-all-loaded="expandAllLoaded"
          @more-contacts="moreContacts"
        />
        <OrgMapInspector
          :mode="selectedContactId ? 'contact' : 'org'"
          :org-detail="detail"
          :contact-detail="contactInspector"
          :overview="overview"
          @open360="open360"
        />
      </template>
    </div>

    <OrgEditDialog v-model:open="editOpen" :org="detail" @saved="onEditSaved" />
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
.customer-map-page {
  display: grid;
  grid-template-columns: 258px minmax(0, 1fr);
  grid-template-rows: 44px minmax(0, 1fr);
  gap: 10px;
  height: calc(100dvh - 100px);
  min-height: 620px;
}

.customer-tree-panel {
  grid-column: 1;
  grid-row: 2;
  display: flex;
  min-width: 0;
  max-width: none;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  padding: 14px 12px 10px;
  border: 1px solid #e7ebf2;
  border-radius: 9px;
  background: #fff;
  box-shadow: 0 1px 2px rgb(15 35 70 / 0.03);
}

.customer-map-workspace {
  grid-column: 2;
  grid-row: 2;
  min-width: 0;
  display: flex;
  gap: 10px;
  align-items: stretch;
  min-height: 0;
}

.map-command-bar {
  grid-column: 1 / -1;
  grid-row: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 0 2px;
}

.map-command-bar :deep(.el-button) {
  height: 34px;
}

.command-search {
  width: min(330px, 26vw);
}

.command-search :deep(.el-input__wrapper) {
  min-height: 34px;
  background: #fff;
}

.current-path {
  max-width: 300px;
  overflow: hidden;
  color: var(--rd-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.command-spacer {
  flex: 1;
}

.workspace-360 {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
}

.workspace-360-bar {
  margin-bottom: 8px;
}

.aside-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 11px;
}

.aside-heading div {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.aside-heading strong {
  font-size: 15px;
  font-weight: 650;
}

.aside-heading span {
  color: var(--rd-muted);
  font-size: 11px;
}

.aside-heading .loaded-count {
  flex: none;
  padding: 2px 6px;
  border-radius: 5px;
  background: #f1f4f8;
  color: #637083;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.tree-search {
  margin-bottom: 9px;
}

.tree-search :deep(.el-input__wrapper) {
  min-height: 34px;
  border-radius: 6px;
  background: #fbfcfe;
}

.customer-tree-panel :deep(.el-tree) {
  flex: 1;
  min-height: 0;
  overflow: auto;
  margin: 0 -5px;
  padding-right: 2px;
}

.customer-tree-panel :deep(.el-tree-node__content) {
  height: 34px;
  margin: 1px 0;
  border-radius: 6px;
}

.customer-tree-panel :deep(.el-tree-node__content:hover) {
  background: #f4f7fb;
}

.customer-tree-panel :deep(.el-tree-node.is-current > .el-tree-node__content) {
  background: #eaf2ff;
  color: #1558d6;
}

.customer-tree-panel :deep(.el-tree-node__expand-icon) {
  color: #9aa6b5;
}

.tree-node-row {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 7px;
  padding-right: 6px;
}

.tree-type-mark {
  display: grid;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  place-items: center;
  border-radius: 5px;
  background: #e9f2ff;
  color: #2468db;
  font-size: 12px;
}

.tree-type-mark--college,
.tree-type-mark--department { background: #f1ebff; color: #6f42c1; }
.tree-type-mark--laboratory { background: #e8f7ed; color: #23924a; }
.tree-type-mark--research_group { background: #fff2e2; color: #d97706; }

.tree-node-label {
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-node-count {
  flex: none;
  min-width: 18px;
  padding: 1px 4px;
  border-radius: 5px;
  background: #edf1f6;
  color: #68768a;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.hits {
  margin: 0;
  padding: 6px 0;
  list-style: none;
}

.tree-collapse-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 34px;
  margin-top: 8px;
  border: 1px dashed #cfd7e3;
  border-radius: 6px;
  background: #fbfcfe;
  color: #617087;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.tree-collapse-hint:hover {
  border-color: #8db5ff;
  background: #f3f7ff;
  color: var(--rd-accent-strong);
}

@media (max-width: 1100px) {
  .customer-map-page {
    display: flex;
    height: auto;
    min-height: 0;
    flex-direction: column;
  }

  .map-command-bar { order: 0; flex-wrap: wrap; }
  .customer-tree-panel { order: 1; }
  .customer-map-workspace { order: 2; }

  .customer-tree-panel {
    flex: none;
    width: 100%;
    max-width: none;
  }

  .customer-map-workspace {
    flex-direction: column;
    min-height: auto;
  }
}
</style>
