<script setup lang="ts">
import RelatedQueryButton from '../../components/RelatedQueryButton.vue';
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox, type TreeInstance } from 'element-plus';
import { OfficeBuilding, Plus, Search } from '@element-plus/icons-vue';
import type { OrganizationUnitPublic, ResearchTopicPublic } from '@ruiding/shared';
import {
  ORGANIZATION_IMPORTANCE,
  ORGANIZATION_IMPORTANCE_LABELS,
  ORGANIZATION_TYPES,
  ORGANIZATION_TYPE_LABELS,
  labelOf,
} from '@ruiding/shared';
import {
  archiveOrg,
  createOrg,
  getOrg,
  invalidateOrgChildren,
  listOrgChildren,
  listOrgRoots,
  mergeOrg,
  moveOrg,
  prefetchOrgChildren,
  previewOrgMerge,
  putOrgTopics,
  rememberOrgChildren,
  restoreOrg,
  searchOrgs,
} from '../../api/organization';
import { getTopicTree } from '../../api/catalog';
import { getOrgOverview } from '../../api/organization';
import type { OrganizationOverview } from '@ruiding/shared';
import { listContacts, getContact } from '../../api/contact';
import { ApiClientError } from '../../api/client';
import {
  contentEmptyDescription,
  formatApiError,
  isForbiddenApiError,
  parseContentLoadFailure,
} from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import OrgEditDialog from './OrgEditDialog.vue';
import Org360Panel from './Org360Panel.vue';
import OrgMapInspector from './OrgMapInspector.vue';
import OrgMindMap, { type MapOrgNode } from './OrgMindMap.vue';
import MotionReveal from '../../components/MotionReveal.vue';
import {
  clampTreeWidth,
  DEFAULT_TREE_WIDTH,
  findUnlinkedMapPathParents,
  MAX_TREE_WIDTH,
  mergeOrganizationChildren,
  MIN_TREE_WIDTH,
  placeholderChild,
  TREE_WIDTH_STORAGE_KEY,
  type TreeNode,
} from './organization-tree';
import { fetchOrganizationSuggestions } from '../../lib/org-search';
import { createAutocompleteSelection } from '../../lib/autocomplete-selection';
import { useDebouncedSearch } from '../../composables/useDebouncedSearch';
import { useResponsive } from '../../composables/useResponsive';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const { isMobile } = useResponsive();
const showMobileMindMap = ref(false);

function goBackUp() {
  if (!detail.value) return;
  if (detail.value.parentId) {
    void openDetail(detail.value.parentId);
  } else {
    detail.value = null;
    const nextQuery = { ...route.query };
    delete nextQuery.id;
    delete nextQuery.view;
    void router.replace({ query: nextQuery });
  }
}
const canEdit = computed(() => auth.canEdit('customer_map'));
// 联系人归属维护属于客户地图权限范围，和联系人入口保持同一权限口径。
const canContactEdit = canEdit;
const canOpportunityEdit = computed(() => auth.canEdit('opportunity') || auth.canEdit('research'));
const canContractEdit = computed(() => auth.canEdit('contract'));
const canAssetEdit = computed(() => auth.canEdit('asset'));
const canServiceEdit = computed(() => auth.canEdit('service'));
const canArchive = computed(() =>
  Boolean(
    auth.account?.isAdmin ||
    auth.account?.permissions.some((item) => item.module === 'customer_map' && item.canArchive),
  ),
);

const tree = ref<TreeNode[]>([]);
const treeRef = ref<TreeInstance>();
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const detail = ref<Awaited<ReturnType<typeof getOrg>> | null>(null);
const createOpen = ref(false);
const createSaving = ref(false);
const form = ref({
  name: '',
  shortName: '',
  type: 'university' as OrganizationUnitPublic['type'],
  province: '',
  city: '',
  address: '',
  website: '',
  importance: 'normal' as OrganizationUnitPublic['importance'],
  isInternal: false,
  remark: '',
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
const mergeTargetSelection = createAutocompleteSelection(() => {
  mergeTargetId.value = 0;
});
const selectedId = computed(() => Number(route.query.id || 0) || null);
const q = computed(() => String(route.query.q ?? ''));
const search = useDebouncedSearch(q, (value, signal) => searchOrgs({ q: value }, signal));
const searchHits = computed(() => search.data.value?.items ?? []);
const searchFailure = computed(() =>
  search.error.value ? formatApiError(search.error.value, '机构搜索失败') : '',
);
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
let detailRequestEpoch = 0;
let detailController: AbortController | undefined;
onBeforeUnmount(() => {
  detailRequestEpoch += 1;
  detailController?.abort();
});

function getInitialTreeWidth(): number {
  try {
    const saved = localStorage.getItem(TREE_WIDTH_STORAGE_KEY);
    if (saved) {
      const parsed = Number(saved);
      if (Number.isFinite(parsed) && parsed >= MIN_TREE_WIDTH && parsed <= MAX_TREE_WIDTH) {
        return parsed;
      }
    }
  } catch {
    // ignore localStorage error
  }
  return DEFAULT_TREE_WIDTH;
}

const treeWidth = ref(getInitialTreeWidth());
const isResizing = ref(false);
let startClientX = 0;
let startWidth = 0;

function onSplitterPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  isResizing.value = true;
  startClientX = e.clientX;
  startWidth = treeWidth.value;
  (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId);
}

function onSplitterPointerMove(e: PointerEvent) {
  if (!isResizing.value) return;
  const delta = e.clientX - startClientX;
  const maxAllowed = Math.min(MAX_TREE_WIDTH, Math.floor(window.innerWidth * 0.6));
  const newWidth = clampTreeWidth(startWidth + delta, maxAllowed);
  treeWidth.value = newWidth;
}

function onSplitterPointerUp(e: PointerEvent) {
  if (!isResizing.value) return;
  isResizing.value = false;
  try {
    (e.currentTarget as HTMLElement)?.releasePointerCapture?.(e.pointerId);
  } catch {
    // ignore
  }
  try {
    localStorage.setItem(TREE_WIDTH_STORAGE_KEY, String(treeWidth.value));
  } catch {
    // ignore
  }
}

function resetTreeWidth() {
  treeWidth.value = DEFAULT_TREE_WIDTH;
  try {
    localStorage.setItem(TREE_WIDTH_STORAGE_KEY, String(DEFAULT_TREE_WIDTH));
  } catch {
    // ignore
  }
}

const view360 = computed(() => route.query.view === '360');

function countLoadedNodes(nodes: TreeNode[]): number {
  return nodes.reduce(
    (total, node) =>
      total +
      (node.id > 0 ? 1 : 0) +
      countLoadedNodes((node.children ?? []).filter((item) => item.id > 0)),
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
  invalidateOrgChildren(parentId);
  const parent = findNode(tree.value, parentId);
  if (!parent) return;
  const children = await listOrgChildren(parentId);
  applyChildrenToTree(parentId, children);
}

function applyChildrenToTree(parentId: number, children: OrganizationUnitPublic[]) {
  const parent = findNode(tree.value, parentId);
  if (!parent) return;
  parent.hasChildren = children.length > 0;
  parent.children = mergeOrganizationChildren(parent.children, children);
}

function prefetchGrandchildren(children: OrganizationUnitPublic[]) {
  prefetchOrgChildren(children.filter((item) => item.hasChildren).map((item) => item.id));
}

function onTreeHover(data: TreeNode) {
  if (data.id > 0 && data.hasChildren) {
    void listOrgChildren(data.id);
  }
}

function upsertMapOrg(
  org: OrganizationUnitPublic & {
    topicIds?: number[];
    currentAffiliationCount?: number;
    children?: OrganizationUnitPublic[];
  },
) {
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
  prefetchGrandchildren(children);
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
    rememberOrgChildren(seed.id, seed.children);
  }

  const ancestors = seed.ancestors ?? [];
  for (const ancestor of ancestors) {
    upsertMapOrg(ancestor);
  }

  mapRootId.value = ancestors[0]?.id ?? seed.id;
  const chainIds = ancestors.map((item) => item.id);
  collapsedOrgs.value = collapsedOrgs.value.filter(
    (id) => id !== seed.id && !chainIds.includes(id),
  );
  const needChildren = findUnlinkedMapPathParents([...ancestors, seed], mapData.value);
  if (needChildren.length) {
    await Promise.all(needChildren.map((id) => loadMapChildren(id)));
  } else {
    bumpMap();
  }
}

async function ensureTreePath(seed: Awaited<ReturnType<typeof getOrg>>) {
  for (const ancestor of seed.ancestors ?? []) {
    const children = await listOrgChildren(ancestor.id);
    applyChildrenToTree(ancestor.id, children);
    await nextTick();
    treeRef.value?.getNode(ancestor.id)?.expand();
  }
  await nextTick();
  treeRef.value?.setCurrentKey(seed.id, true);
}

async function openContactInspector(contactId: number, orgId: number) {
  selectedContactId.value = contactId;
  try {
    const data = await getContact(contactId);
    const aff = data.affiliations.find(
      (item) => item.organizationUnitId === orgId && !item.endDate,
    );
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
    shortName: '',
    type: selectedId.value ? 'college' : 'university',
    province: '',
    city: '',
    address: '',
    website: '',
    importance: 'normal',
    isInternal: false,
    remark: '',
    parentId: selectedId.value,
    parentLabel: detail.value?.path.join(' / ') ?? '',
  };
  createOpen.value = true;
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
    shortName: form.value.shortName.trim() || null,
    type: form.value.type,
    province: form.value.province.trim() || null,
    city: form.value.city.trim() || null,
    address: form.value.address.trim() || null,
    website: form.value.website.trim() || null,
    importance: form.value.importance,
    isInternal: form.value.isInternal,
    remark: form.value.remark.trim() || null,
    parentId,
    confirmSimilar,
  };
}

async function loadRoots() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    tree.value = (await listOrgRoots()).map((item) => ({
      ...item,
      children: item.hasChildren ? [placeholderChild(item.id, item.type, item.importance)] : [],
    }));
    prefetchGrandchildren(tree.value);
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载机构树');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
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
  if (node.children && node.children.some((item) => item.id > 0)) {
    prefetchGrandchildren(node.children);
    return;
  }
  const children = await listOrgChildren(node.id);
  applyChildrenToTree(node.id, children);
  prefetchGrandchildren(children);
}

async function openDetail(id: number, options?: { keepMap?: boolean }) {
  const requestEpoch = ++detailRequestEpoch;
  detailController?.abort();
  detailController = new AbortController();
  const signal = detailController.signal;
  const isLatestRequest = () => requestEpoch === detailRequestEpoch;
  selectedContactId.value = null;
  contactInspector.value = null;
  const query: Record<string, string> = { ...route.query, id: String(id) } as Record<
    string,
    string
  >;
  if (!view360.value) {
    delete query.view;
  }
  void router.replace({ query });
  try {
    const [org, data] = await Promise.all([getOrg(id, signal), getOrgOverview(id, signal)]);
    if (!isLatestRequest()) return;
    detail.value = org;
    rememberOrgChildren(id, org.children);
    applyChildrenToTree(id, org.children);
    if (options?.keepMap) {
      upsertMapOrg(org);
      bumpMap();
    } else {
      await Promise.all([ensureMapPath(org), ensureTreePath(org)]);
    }
    if (!isLatestRequest()) return;
    if (!isLatestRequest()) return;
    overview.value = data;
    orgContacts.value = data.contacts.items.map((contact) => ({
      id: contact.id,
      name: contact.name,
      title: contact.title,
    }));
    const selectedMapNode = mapData.value[id];
    if ((selectedMapNode?.contactCount ?? 0) > 0) {
      if (!selectedMapNode?.contactsLoaded) await loadMapContacts(id);
      if (!isLatestRequest()) return;
      if (!expandedContacts.value.includes(id)) {
        expandedContacts.value = [...expandedContacts.value, id];
      }
    }
  } catch (error) {
    if (!isLatestRequest()) return;
    if (isForbiddenApiError(error)) {
      detail.value = null;
      overview.value = null;
      errorMessage.value = '';
      return;
    }
    errorMessage.value = formatApiError(error, '无法读取详情');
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
      await Promise.all(
        batch.map(async (id) => {
          const node = mapData.value[id];
          if (node?.hasChildren && !node.childOrgs?.length) {
            await loadMapChildren(id);
          }
          const refreshedNode = mapData.value[id];
          if ((refreshedNode?.contactCount ?? 0) > 0 && !refreshedNode?.contactsLoaded) {
            await loadMapContacts(id);
          }
        }),
      );
      for (const id of batch) {
        for (const child of mapData.value[id]?.childOrgs ?? []) {
          if (!visited.has(child.id)) queue.push(child.id);
        }
      }
    }
    collapsedOrgs.value = [];
    expandedContacts.value = [...visited].filter(
      (id) => (mapData.value[id]?.contacts?.length ?? 0) > 0,
    );
    bumpMap();
  } catch (error) {
    ElMessage.error(formatApiError(error, '无法展开全部机构'));
  } finally {
    expandingAll.value = false;
  }
}

function moreContacts(orgId: number) {
  void router.push({ path: '/contacts', query: { organizationUnitId: String(orgId) } });
}

onMounted(async () => {
  await Promise.all([
    getTopicTree()
      .then((items) => {
        topics.value = items;
      })
      .catch((error) => {
        errorMessage.value = formatApiError(error, '无法加载研究方向');
      }),
    loadRoots(),
  ]);
  if (selectedId.value) {
    await openDetail(selectedId.value);
  }
});

async function refreshTreeAfterChange(parentId: number | null) {
  invalidateOrgChildren();
  await loadRoots();
  if (parentId) {
    await ensureNodeInTree(parentId);
    await refreshChildren(parentId);
  }
}

async function onCreate() {
  if (createSaving.value) return;
  createSaving.value = true;
  let parentId = form.value.parentId;
  try {
    const parentLabel = form.value.parentLabel.trim();
    if (parentLabel) {
      parentId = (await resolveParentId(parentLabel)) ?? parentId;
    }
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
      errorMessage.value = formatApiError(error, '创建失败');
    }
  } finally {
    createSaving.value = false;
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
      await ElMessageBox.confirm(
        `仍有 ${error.envelope.error.fields.affiliationCount} 条未结束任职，确认归档？`,
        '归档确认',
      );
      await archiveOrg(detail.value.id, detail.value.rowVersion, true);
      await openDetail(detail.value.id);
    } else {
      ElMessage.error(formatApiError(error, '归档失败'));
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
    ElMessage.error(formatApiError(error, '移动失败'));
  }
}

async function onMerge() {
  if (!detail.value || !auth.isAdmin) return;
  mergeTargetId.value = 0;
  mergeTargetLabel.value = '';
  mergeOpen.value = true;
}

async function confirmMerge() {
  if (!detail.value) return;
  const targetId = mergeTargetId.value || (await resolveParentId(mergeTargetLabel.value));
  if (!targetId) {
    ElMessage.warning('请选择要并入的目标机构');
    return;
  }
  mergeTargetId.value = targetId;
  try {
    const preview = await previewOrgMerge(detail.value.id, targetId);
    await ElMessageBox.confirm(
      `将 ${preview.sourceName} 合并入 ${preview.targetName}。别名 ${preview.aliasCount}，任职 ${preview.affiliationCount}，研究方向 ${preview.topicCount}，下级机构 ${preview.childCount}。`,
      '确认合并',
    );
    await mergeOrg(detail.value.id, {
      targetId,
      rowVersion: preview.sourceRowVersion,
      targetRowVersion: preview.targetRowVersion,
      previewHash: preview.previewHash,
      reason: '界面合并',
    });
    mergeOpen.value = false;
    await loadRoots();
    await openDetail(targetId);
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '合并失败'));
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
  void router.push({
    path: '/contacts',
    query: { create: '1', organizationUnitId: String(detail.value.id) },
  });
}

function onCreateOpportunity() {
  if (!detail.value) return;
  void router.push({
    path: '/opportunities',
    query: { create: '1', organizationUnitId: String(detail.value.id) },
  });
}
</script>

<template>
  <div class="customer-map-page" :class="{ 'customer-map-page--360': view360, 'is-resizing': isResizing }">
    <div v-if="!view360" class="map-command-bar">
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
          <template #prefix
            ><el-icon><Search /></el-icon
          ></template>
        </el-input>
      </div>
      <span v-if="detail" class="current-path">{{ detail.path.join(' / ') }}</span>
      <span class="command-spacer" />
      <RelatedQueryButton v-if="detail" entity-type="organization_unit" :entity-id="detail.id" plain />
      <el-button v-if="detail" plain @click="open360">查看客户 360</el-button>
    </div>

    <div class="customer-map-body">
      <!-- 手机端层级下钻主视图 -->
      <div v-if="isMobile && !showMobileMindMap && !view360" class="org-mobile-drilldown" data-testid="org-mobile-drilldown">
        <!-- 路径条与返回上一级 -->
        <div class="mobile-path-bar">
          <button
            v-if="detail"
            class="back-up-btn"
            type="button"
            @click="goBackUp"
          >
            ← 返回上一级
          </button>
          <span class="mobile-breadcrumb">{{ detail ? detail.path.join(" > ") : "全部机构" }}</span>
          <el-button
            link
            size="small"
            class="toggle-map-btn"
            @click="showMobileMindMap = true"
          >
            关系图谱
          </el-button>
        </div>

        <!-- 搜索匹配结果列表 -->
        <ul v-if="searchHits.length" class="mobile-hits">
          <li v-for="hit in searchHits" :key="hit.id" class="mobile-hit-item" @click="openDetail(hit.id)">
            <span class="mobile-hit-name">{{ hit.name }}</span>
            <span class="mobile-hit-path">{{ hit.path.join(" / ") }}</span>
          </li>
        </ul>

        <!-- 选中机构详情卡片与下级下钻 -->
        <template v-else-if="detail">
          <div class="org-detail-card">
            <div class="org-detail-title">
              <h2>{{ detail.name }}</h2>
              <div class="org-tags">
                <el-tag size="small" type="info">{{ labelOf(ORGANIZATION_TYPE_LABELS, detail.type) }}</el-tag>
                <el-tag v-if="detail.importance !== 'normal'" size="small" type="warning">
                  {{ labelOf(ORGANIZATION_IMPORTANCE_LABELS, detail.importance) }}
                </el-tag>
              </div>
            </div>

            <div class="org-detail-actions">
              <el-button type="primary" size="small" @click="open360">查看客户 360</el-button>
              <RelatedQueryButton entity-type="organization_unit" :entity-id="detail.id" plain size="small" />
              <el-button v-if="canEdit" size="small" @click="openCreate">在当前新建</el-button>
            </div>

            <!-- 下级机构列表 -->
            <div class="sub-org-section">
              <div class="section-title">下级机构 ({{ detail.children?.length ?? 0 }})</div>
              <div v-if="detail.children && detail.children.length > 0" class="sub-org-list">
                <div
                  v-for="child in detail.children"
                  :key="child.id"
                  class="sub-org-card"
                  @click="openDetail(child.id)"
                >
                  <div class="sub-org-info">
                    <strong>{{ child.name }}</strong>
                    <span class="sub-org-type">{{ labelOf(ORGANIZATION_TYPE_LABELS, child.type) }}</span>
                  </div>
                  <span class="drilldown-arrow">›</span>
                </div>
              </div>
              <div v-else class="empty-hint">暂无下级机构</div>
            </div>

            <!-- 本级联系人列表 -->
            <div class="contacts-section">
              <div class="section-title">
                <span>联系人 ({{ orgContacts.length }})</span>
                <el-button v-if="canContactEdit" link type="primary" size="small" @click="onCreateContact">
                  + 添加联系人
                </el-button>
              </div>
              <div v-if="orgContacts.length > 0" class="contact-card-list">
                <div v-for="c in orgContacts" :key="c.id" class="contact-card-item">
                  <div class="contact-card-name">
                    <strong>{{ c.name }}</strong>
                    <span v-if="c.title" class="contact-title">{{ c.title }}</span>
                  </div>
                  <div class="contact-card-actions">
                    <el-button link type="primary" size="small" @click="router.push(`/contacts?contactId=${c.id}`)">
                      查看资料
                    </el-button>
                  </div>
                </div>
              </div>
              <div v-else class="empty-hint">暂无本级联系人</div>
            </div>
          </div>
        </template>

        <!-- 根层级：顶级机构列表 -->
        <div v-else class="root-org-list">
          <div class="root-heading">请选择要查看的高校或机构：</div>
          <div
            v-for="node in tree"
            :key="node.id"
            class="sub-org-card root-org-card"
            @click="openDetail(node.id)"
          >
            <div class="sub-org-info">
              <strong>{{ node.name }}</strong>
              <span class="sub-org-type">{{ labelOf(ORGANIZATION_TYPE_LABELS, node.type) }}</span>
            </div>
            <span class="drilldown-arrow">›</span>
          </div>
        </div>
      </div>

      <!-- 手机端图谱返回按钮 -->
      <div v-if="isMobile && showMobileMindMap" class="mobile-map-bar">
        <el-button size="small" @click="showMobileMindMap = false">← 返回层级列表</el-button>
      </div>

      <aside
        v-if="!view360 && (!isMobile || !showMobileMindMap)"
        class="page-split__aside customer-tree-panel"
        :style="{ width: `${treeWidth}px` }"
      >
      <div class="aside-heading">
        <div>
          <strong>组织架构树</strong>
          <span>按层级浏览客户关系</span>
        </div>
        <span class="loaded-count">已载 {{ loadedNodeCount }}</span>
      </div>
      <el-input
        class="tree-search"
        :model-value="q"
        placeholder="搜索组织名称"
        clearable
        @update:model-value="router.replace({ query: { ...route.query, q: $event } })"
      >
        <template #prefix
          ><el-icon><Search /></el-icon
        ></template>
      </el-input>
      <el-alert
        v-if="errorMessage || searchFailure"
        :title="errorMessage || searchFailure"
        type="error"
        :closable="false"
        show-icon
      />
      <el-skeleton v-if="loading" :rows="8" animated />
      <el-empty
        v-else-if="tree.length === 0 && !q"
        :description="contentEmptyDescription(forbiddenEmpty, '暂无机构')"
      />
      <ul v-if="searchHits.length" class="hits">
        <li v-for="hit in searchHits" :key="hit.id">
          <el-button link @click="openDetail(hit.id)">{{ hit.path.join(' / ') }}</el-button>
        </li>
      </ul>
      <el-tree
        v-else
        ref="treeRef"
        :data="tree"
        node-key="id"
        :current-node-key="selectedId"
        :expand-on-click-node="false"
        highlight-current
        :props="{ label: 'name', children: 'children' }"
        @node-click="openDetailFromTree"
        @node-expand="onExpand"
      >
        <template #default="{ data }">
          <span class="tree-node-row" @mouseenter="onTreeHover(data)">
            <span class="tree-type-mark" :class="`tree-type-mark--${data.type}`">
              <el-icon><OfficeBuilding /></el-icon>
            </span>
            <span class="tree-node-label" :title="data.name">{{ data.name }}</span>
            <span v-if="treeNodeCount(data)" class="tree-node-count">{{
              treeNodeCount(data)
            }}</span>
          </span>
        </template>
      </el-tree>
      <button v-if="canEdit" class="tree-collapse-hint" type="button" @click="openCreate">
        <el-icon><Plus /></el-icon>
        在当前层级新建机构
      </button>
    </aside>

    <div
      v-if="!view360"
      class="tree-splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整组织架构树宽度"
      title="按住拖拽调整宽度，双击恢复默认"
      :class="{ 'is-resizing': isResizing }"
      @pointerdown="onSplitterPointerDown"
      @pointermove="onSplitterPointerMove"
      @pointerup="onSplitterPointerUp"
      @pointercancel="onSplitterPointerUp"
      @dblclick="resetTreeWidth"
    >
      <div class="tree-splitter__handle" />
    </div>

    <div class="customer-map-workspace">
      <template v-if="view360 && detail">
        <div class="workspace-360">
          <div class="workspace-360-bar">
            <el-button link type="primary" @click="backToMap">返回关系图谱</el-button>
          </div>
          <MotionReveal :content-key="detail.id">
            <Org360Panel
              :detail="detail"
              :overview="overview"
              :org-contacts="orgContacts"
              :topics-editing="topicsEditing"
              :topic-options="topicOptions"
              :can-edit="canEdit"
              :can-contact-edit="canContactEdit"
              :can-opportunity-edit="canOpportunityEdit"
              :can-contract-edit="canContractEdit"
              :can-asset-edit="canAssetEdit"
              :can-service-edit="canServiceEdit"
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
          </MotionReveal>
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
        <MotionReveal :content-key="selectedContactId ?? detail?.id ?? 'empty'">
          <OrgMapInspector
            :mode="selectedContactId ? 'contact' : 'org'"
            :org-detail="detail"
            :contact-detail="contactInspector"
            :overview="overview"
            @open360="open360"
          />
        </MotionReveal>
      </template>
    </div>
  </div>

    <OrgEditDialog v-model:open="editOpen" :org="detail" @saved="onEditSaved" />
    <el-dialog v-model="createOpen" title="新建机构" width="520px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="名称"
          ><el-input v-model="form.name" data-testid="org-name"
        /></el-form-item>
        <div class="form-grid">
          <el-form-item label="简称"
            ><el-input v-model="form.shortName" placeholder="可空"
          /></el-form-item>
          <el-form-item label="类型">
            <el-select v-model="form.type" data-testid="org-type">
              <el-option
                v-for="item in ORGANIZATION_TYPES"
                :key="item"
                :label="labelOf(ORGANIZATION_TYPE_LABELS, item)"
                :value="item"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="省份"
            ><el-input v-model="form.province" placeholder="可空"
          /></el-form-item>
          <el-form-item label="城市"
            ><el-input v-model="form.city" placeholder="可空"
          /></el-form-item>
          <el-form-item label="客户级别">
            <el-select v-model="form.importance">
              <el-option
                v-for="item in ORGANIZATION_IMPORTANCE"
                :key="item"
                :label="labelOf(ORGANIZATION_IMPORTANCE_LABELS, item)"
                :value="item"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="网站"
            ><el-input v-model="form.website" placeholder="可空"
          /></el-form-item>
        </div>
        <el-form-item label="上级机构">
          <el-autocomplete
            v-model="form.parentLabel"
            :fetch-suggestions="fetchOrganizationSuggestions"
            placeholder="搜索并点选上级机构（可空）"
            clearable
            style="width: 100%"
            @select="onPickParent"
            @clear="
              () => {
                form.parentId = null;
                form.parentLabel = '';
              }
            "
            @input="
              () => {
                form.parentId = null;
              }
            "
          />
        </el-form-item>
        <el-form-item label="地址"
          ><el-input v-model="form.address" placeholder="可空"
        /></el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.remark" type="textarea" :rows="2" placeholder="可空" />
        </el-form-item>
        <el-checkbox v-model="form.isInternal">内部机构（自己公司，不算客户）</el-checkbox>
      </el-form>
      <template #footer>
        <el-button :disabled="createSaving" @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="createSaving" data-testid="org-save" @click="onCreate"
          >保存</el-button
        >
      </template>
    </el-dialog>
    <el-dialog v-model="moveOpen" title="移动机构" width="420px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="新的上级机构">
          <el-autocomplete
            v-model="moveParentLabel"
            :fetch-suggestions="fetchOrganizationSuggestions"
            placeholder="搜索并点选，留空放到最上级"
            clearable
            style="width: 100%"
            @select="
              (item: { id: number; value: string }) => {
                moveParentId = item.id;
                moveParentLabel = item.value;
              }
            "
            @clear="
              () => {
                moveParentId = null;
                moveParentLabel = '';
              }
            "
            @input="
              () => {
                moveParentId = null;
              }
            "
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="moveOpen = false">取消</el-button>
        <el-button type="primary" @click="confirmMove">确定</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="mergeOpen" title="合并机构" width="420px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="并入目标机构">
          <el-autocomplete
            v-model="mergeTargetLabel"
            v-bind="mergeTargetSelection.events"
            :fetch-suggestions="fetchOrganizationSuggestions"
            placeholder="搜索要并入的机构"
            style="width: 100%"
            @select="
              (item: { id: number; value: string }) => {
                mergeTargetId = item.id;
                mergeTargetLabel = item.value;
              }
            "
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="mergeOpen = false">取消</el-button>
        <el-button type="primary" :disabled="!mergeTargetLabel.trim()" @click="confirmMerge"
          >确定</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.customer-map-page {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: calc(100dvh - 100px);
  min-height: 620px;
}

.customer-map-page.is-resizing {
  user-select: none;
  cursor: col-resize;
}

.customer-map-page.is-resizing * {
  user-select: none !important;
  cursor: col-resize !important;
}

.customer-map-page--360 {
  gap: 0;
}

.customer-map-body {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: stretch;
  gap: 0;
  min-width: 0;
}

.customer-tree-panel {
  box-sizing: border-box;
  flex: none;
  display: flex;
  min-width: 220px;
  max-width: 75vw;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  padding: 14px 12px 10px;
  border: 1px solid #e7ebf2;
  border-radius: 9px;
  background: #fff;
  box-shadow: 0 1px 2px rgb(15 35 70 / 0.03);
}

.tree-splitter {
  flex: none;
  width: 10px;
  margin: 0 1px;
  cursor: col-resize;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  user-select: none;
  touch-action: none;
  border-radius: 4px;
  transition: background-color 0.15s ease;
  z-index: 2;
}

.tree-splitter:hover,
.tree-splitter.is-resizing {
  background: rgba(36, 104, 219, 0.08);
}

.tree-splitter__handle {
  width: 2px;
  height: 36px;
  border-radius: 2px;
  background: #d4dce7;
  transition: background-color 0.15s ease, height 0.15s ease, width 0.15s ease;
}

.tree-splitter:hover .tree-splitter__handle,
.tree-splitter.is-resizing .tree-splitter__handle {
  width: 3px;
  height: 52px;
  background: var(--rd-accent, #2468db);
}

.customer-map-workspace {
  flex: 1 1 0%;
  min-width: 0;
  display: flex;
  gap: 10px;
  align-items: stretch;
  min-height: 0;
}

.map-command-bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 44px;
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
.tree-type-mark--department {
  background: #f1ebff;
  color: #6f42c1;
}
.tree-type-mark--laboratory {
  background: #e8f7ed;
  color: #23924a;
}
.tree-type-mark--research_group {
  background: #fff2e2;
  color: #d97706;
}

.tree-node-label {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  font-size: 13px;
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

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}

@media (max-width: 1100px) {
  .customer-map-page {
    height: auto;
    min-height: 0;
  }

  .map-command-bar {
    flex-wrap: wrap;
    height: auto;
  }

  .customer-map-body {
    flex-direction: column;
    gap: 10px;
  }

  .customer-tree-panel {
    flex: none;
    width: 100% !important;
    max-width: none;
  }

  .tree-splitter {
    display: none;
  }

  .customer-map-workspace {
    flex-direction: column;
    min-height: auto;
  }
}

/* 手机端层级下钻样式 */
.org-mobile-drilldown {
  box-sizing: border-box;
  min-width: 0;
  width: 100%;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mobile-path-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  background: var(--rd-surface-subtle);
  border-radius: var(--rd-radius);
  font-size: 13px;
}

.back-up-btn {
  background: transparent;
  border: none;
  color: var(--rd-accent-strong);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  padding: 0;
  flex-shrink: 0;
}

.mobile-breadcrumb {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--rd-ink-soft);
}

.toggle-map-btn {
  flex-shrink: 0;
}

.mobile-hits {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mobile-hit-item {
  padding: 10px 12px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: pointer;
}

.mobile-hit-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--rd-ink);
}

.mobile-hit-path {
  font-size: 12px;
  color: var(--rd-muted);
}

.org-detail-card {
  padding: 14px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.org-detail-title h2 {
  margin: 0 0 6px;
  font-size: 16px;
  color: var(--rd-ink);
}

.org-tags {
  display: flex;
  gap: 6px;
}

.org-detail-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.sub-org-section,
.contacts-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-top: 1px solid var(--rd-line);
  padding-top: 12px;
}

.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink);
}

.sub-org-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sub-org-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  background: var(--rd-surface-subtle);
  border-radius: var(--rd-radius);
  cursor: pointer;
}

.sub-org-card:active {
  background: var(--rd-paper);
}

.sub-org-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sub-org-info strong {
  font-size: 13px;
  color: var(--rd-ink);
}

.sub-org-type {
  font-size: 11px;
  color: var(--rd-muted);
}

.drilldown-arrow {
  font-size: 18px;
  color: var(--rd-muted);
}

.contact-card-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.contact-card-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  background: var(--rd-surface-subtle);
  border-radius: var(--rd-radius);
}

.contact-card-name strong {
  font-size: 13px;
  color: var(--rd-ink);
  margin-right: 6px;
}

.contact-title {
  font-size: 12px;
  color: var(--rd-muted);
}

.root-org-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.root-heading {
  font-size: 13px;
  color: var(--rd-muted);
  margin-bottom: 4px;
}

.empty-hint {
  font-size: 12px;
  color: var(--rd-muted);
  padding: 8px 0;
}

.mobile-map-bar {
  padding: 8px 12px;
  background: var(--rd-paper-raised);
  border-bottom: 1px solid var(--rd-line);
}
@media (max-width: 640px) {
  .form-grid { grid-template-columns: 1fr; }
}
</style>