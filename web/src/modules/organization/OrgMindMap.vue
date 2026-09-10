<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { FullScreen, Plus, RefreshRight, Minus } from '@element-plus/icons-vue';
import type { OrganizationUnitPublic } from '@ruiding/shared';
import { Flip, motionDuration } from '../../lib/motion';
import {
  CONTACT_CARD_H,
  CONTACT_CARD_W,
  layoutMindMap,
  ORG_CARD_H,
  ORG_CARD_W,
  type LayoutInputNode,
  type LayoutToggle,
  type PositionedNode,
} from './org-map-layout';
import { orgTypeTone } from './org-map-utils';

export type MapContactNode = { id: number; name: string; position?: string | null };
export type MapOrgNode = OrganizationUnitPublic & {
  childOrgs?: OrganizationUnitPublic[];
  contacts?: MapContactNode[];
  contactsLoaded?: boolean;
};

const props = defineProps<{
  rootOrg: MapOrgNode | null;
  collapsedOrgs: number[];
  expandedContacts: number[];
  expandingAll: boolean;
  selectedOrgId: number | null;
  selectedContactId: number | null;
}>();

const emit = defineEmits<{
  selectOrg: [id: number];
  selectContact: [id: number, orgId: number];
  toggleOrgCollapse: [orgId: number];
  toggleContacts: [orgId: number];
  expandAllLoaded: [];
  moreContacts: [orgId: number];
}>();

const viewportRef = ref<HTMLElement | null>(null);
const stageRef = ref<HTMLElement | null>(null);
const shellRef = ref<HTMLElement | null>(null);
const isExpanded = ref(false);
const camera = { x: 24, y: 24, scale: 1 };
const dragging = { on: false, startX: 0, startY: 0, panX: 0, panY: 0 };

const collapsedSet = computed(() => new Set(props.collapsedOrgs));
const expandedContactSet = computed(() => new Set(props.expandedContacts));

function buildLayoutTree(org: MapOrgNode): LayoutInputNode {
  const children: LayoutInputNode[] = [];
  const orgCollapsed = collapsedSet.value.has(org.id);
  const contactsExpanded = expandedContactSet.value.has(org.id);
  const hasChildOrgs = Boolean(org.hasChildren || (org.childOrgs?.length ?? 0) > 0);
  const hasContacts = (org.contactCount ?? 0) > 0;

  if (!orgCollapsed && org.childOrgs) {
    for (const child of org.childOrgs) {
      children.push(buildLayoutTree(child as MapOrgNode));
    }
  }

  if (contactsExpanded && org.contacts) {
    const shown = org.contacts.slice(0, 24);
    for (const contact of shown) {
      children.push({
        key: `contact:${contact.id}`,
        kind: 'contact',
        label: contact.name,
        sublabel: contact.position || undefined,
        width: CONTACT_CARD_W,
        height: CONTACT_CARD_H,
        children: [],
        meta: { contactId: contact.id, orgId: org.id, type: 'contact' },
      });
    }
    const more = (org.contactCount ?? org.contacts.length) - shown.length;
    if (more > 0) {
      children.push({
        key: `contact-more:${org.id}`,
        kind: 'contact',
        label: `还有 ${more} 人`,
        sublabel: '打开名单',
        width: CONTACT_CARD_W,
        height: CONTACT_CARD_H,
        children: [],
        meta: { orgId: org.id, contactsMore: more, type: 'more' },
      });
    }
  }

  return {
    key: `org:${org.id}`,
    kind: 'org',
    label: org.name,
    sublabel: `方向 ${org.topicCount ?? 0} · 联系人 ${org.contactCount ?? 0}`,
    width: ORG_CARD_W,
    height: ORG_CARD_H,
    children,
    meta: {
      orgId: org.id,
      type: org.type,
      hasChildOrgs,
      hasContacts,
      orgCollapsed: orgCollapsed || (hasChildOrgs && !org.childOrgs?.length),
      contactsExpanded,
    },
  };
}

const layout = computed(() => {
  if (!props.rootOrg) {
    return { nodes: [] as PositionedNode[], edges: [], toggles: [] as LayoutToggle[], width: 400, height: 200 };
  }
  return layoutMindMap(buildLayoutTree(props.rootOrg));
});

function applyCamera() {
  const stage = stageRef.value;
  if (!stage) return;
  stage.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
}

function onWheel(event: WheelEvent) {
  event.preventDefault();
  const viewport = viewportRef.value;
  if (!viewport) return;
  const rect = viewport.getBoundingClientRect();
  const mx = event.clientX - rect.left;
  const my = event.clientY - rect.top;
  const old = camera.scale;
  const next = Math.min(2, Math.max(0.4, old * (event.deltaY > 0 ? 0.92 : 1.08)));
  camera.x = mx - ((mx - camera.x) / old) * next;
  camera.y = my - ((my - camera.y) / old) * next;
  camera.scale = next;
  applyCamera();
}

function onPointerDown(event: PointerEvent) {
  if ((event.target as HTMLElement).closest('.mind-node, .edge-toggle')) return;
  dragging.on = true;
  dragging.startX = event.clientX;
  dragging.startY = event.clientY;
  dragging.panX = camera.x;
  dragging.panY = camera.y;
  viewportRef.value?.classList.add('mind-viewport--dragging');
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.on) return;
  camera.x = dragging.panX + (event.clientX - dragging.startX);
  camera.y = dragging.panY + (event.clientY - dragging.startY);
  applyCamera();
}

function onPointerUp(event: PointerEvent) {
  dragging.on = false;
  viewportRef.value?.classList.remove('mind-viewport--dragging');
  try {
    (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
  } catch {
    /* ignore */
  }
}

function zoomBy(factor: number) {
  const viewport = viewportRef.value;
  if (!viewport) return;
  const cx = viewport.clientWidth / 2;
  const cy = viewport.clientHeight / 2;
  const old = camera.scale;
  const next = Math.min(2, Math.max(0.4, old * factor));
  camera.x = cx - ((cx - camera.x) / old) * next;
  camera.y = cy - ((cy - camera.y) / old) * next;
  camera.scale = next;
  applyCamera();
}

function fitGraph() {
  const viewport = viewportRef.value;
  if (!viewport) return;
  if (!layout.value.nodes.length) return;
  const availableWidth = Math.max(240, viewport.clientWidth - 72);
  const availableHeight = Math.max(180, viewport.clientHeight - 72);
  camera.scale = Math.min(1, availableWidth / layout.value.width, availableHeight / layout.value.height);
  camera.scale = Math.max(isExpanded.value ? 0.28 : 0.52, camera.scale);
  camera.x = Math.max(24, (viewport.clientWidth - layout.value.width * camera.scale) / 2);
  camera.y = Math.max(24, (viewport.clientHeight - layout.value.height * camera.scale) / 2);
  applyCamera();
}

function toggleExpanded() {
  const shell = shellRef.value;
  const state = shell && motionDuration(0.45) ? Flip.getState(shell) : null;
  isExpanded.value = !isExpanded.value;
  void nextTick(() => {
    if (state && shell) {
      Flip.from(state, {
        duration: motionDuration(0.45),
        ease: 'power3.inOut',
        absolute: true,
        onComplete: fitGraph,
      });
    } else {
      fitGraph();
    }
  });
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isExpanded.value) toggleExpanded();
}

function onNodeClick(node: PositionedNode) {
  if (node.meta?.contactsMore && node.meta.orgId) {
    emit('moreContacts', node.meta.orgId);
    return;
  }
  if (node.kind === 'contact' && node.meta?.contactId && node.meta.orgId) {
    emit('selectContact', node.meta.contactId, node.meta.orgId);
    return;
  }
  if (node.kind === 'org' && node.meta?.orgId) {
    emit('selectOrg', node.meta.orgId);
  }
}

function onToggle(toggle: LayoutToggle) {
  if (toggle.kind === 'org-children') emit('toggleOrgCollapse', toggle.orgId);
  else emit('toggleContacts', toggle.orgId);
}

function isSelected(node: PositionedNode): boolean {
  if (node.kind === 'contact') return node.meta?.contactId === props.selectedContactId;
  return node.meta?.orgId === props.selectedOrgId && !props.selectedContactId;
}

watch(
  () => `${props.rootOrg?.id ?? 0}:${layout.value.width}:${layout.value.height}`,
  () => nextTick(() => fitGraph()),
);

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  void nextTick(() => {
    applyCamera();
    fitGraph();
  });
});

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div ref="shellRef" class="mind-map-shell" :class="{ 'mind-map-shell--expanded': isExpanded }">
    <div class="mind-toolbar">
      <strong>关系图谱</strong>
      <div class="mind-toolbar-actions">
        <el-button size="small" link type="primary" :loading="expandingAll" @click="emit('expandAllLoaded')">
          {{ expandingAll ? '正在展开' : '展开全部' }}
        </el-button>
        <span class="mind-legend" aria-label="图例">
          <span><i class="legend-dot legend-dot--blue" />机构</span>
          <span><i class="legend-dot legend-dot--purple" />学院</span>
          <span><i class="legend-dot legend-dot--green" />实验室</span>
          <span><i class="legend-dot legend-dot--orange" />课题组</span>
          <span><i class="legend-dot legend-dot--teal" />联系人</span>
        </span>
      </div>
    </div>

    <div
      ref="viewportRef"
      class="mind-viewport"
      @wheel="onWheel"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <div
        ref="stageRef"
        class="mind-stage"
        :style="{ width: `${layout.width}px`, height: `${layout.height}px` }"
      >
        <svg class="mind-edges" :width="layout.width" :height="layout.height" aria-hidden="true">
          <path
            v-for="edge in layout.edges"
            :key="edge.key"
            :d="`M ${edge.x1} ${edge.y1} H ${edge.midX} V ${edge.y2} H ${edge.x2}`"
            class="mind-edge-path"
          />
        </svg>

        <button
          v-for="toggle in layout.toggles"
          :key="toggle.key"
          type="button"
          class="edge-toggle"
          :class="{ 'edge-toggle--contacts': toggle.kind === 'contacts' }"
          :style="{ transform: `translate(${toggle.x}px, ${toggle.y}px)` }"
          :aria-label="toggle.collapsed ? '展开' : '折叠'"
          @click.stop="onToggle(toggle)"
          @pointerdown.stop
        >
          {{ toggle.collapsed ? '+' : '−' }}
        </button>

        <button
          v-for="node in layout.nodes"
          :key="node.key"
          type="button"
          class="mind-node"
          :class="[
            `mind-node--${node.kind}`,
            node.kind === 'org'
              ? `mind-node--tone-${orgTypeTone((node.meta?.type as OrganizationUnitPublic['type']) ?? 'other')}`
              : '',
            { 'mind-node--selected': isSelected(node), 'mind-node--more': node.meta?.type === 'more' },
          ]"
          :style="{ transform: `translate(${node.x}px, ${node.y}px)`, width: `${node.width}px`, height: `${node.height}px` }"
          @click.stop="onNodeClick(node)"
          @pointerdown.stop
        >
          <i class="mind-mark" aria-hidden="true"></i>
          <span class="mind-node-text">
            <strong>{{ node.label }}</strong>
            <small v-if="node.sublabel">{{ node.sublabel }}</small>
          </span>
        </button>
      </div>

      <el-empty v-if="!rootOrg" class="mind-empty" description="在左侧选择机构，图谱会从最上级展开到当前节点" />
    </div>

    <div class="mind-zoom" aria-label="缩放控制">
      <el-button size="small" :icon="Plus" aria-label="放大" @click="zoomBy(1.15)" />
      <el-button size="small" :icon="Minus" aria-label="缩小" @click="zoomBy(1 / 1.15)" />
      <el-button size="small" :icon="RefreshRight" aria-label="适应画布" @click="fitGraph" />
      <el-button
        size="small"
        :icon="FullScreen"
        :aria-label="isExpanded ? '还原关系图谱' : '放大关系图谱'"
        @click="toggleExpanded"
      />
    </div>
  </div>
</template>

<style scoped>
.mind-map-shell {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #e7ebf2;
  border-radius: 9px;
  background: #fbfcff;
  box-shadow: 0 1px 2px rgb(15 35 70 / 0.03);
}

.mind-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 46px;
  padding: 0 14px 0 16px;
  border-bottom: 1px solid #e8ecf3;
  background: var(--rd-paper-raised);
}

.mind-toolbar strong {
  font-size: 14px;
  font-weight: 650;
}

.mind-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.mind-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 10px;
  color: var(--rd-muted);
  font-size: 11px;
}

.mind-legend span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.legend-dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
}

.legend-dot--blue { background: #165dff; }
.legend-dot--green { background: #00b42a; }
.legend-dot--purple { background: #722ed1; }
.legend-dot--orange { background: #ff7d00; }
.legend-dot--teal { background: #0d9488; }

.mind-viewport {
  position: relative;
  flex: 1;
  min-height: 320px;
  overflow: hidden;
  cursor: grab;
  touch-action: none;
  background-image: radial-gradient(circle, #dfe6f0 0.7px, transparent 0.8px);
  background-size: 18px 18px;
  background-position: 4px 4px;
}

.mind-viewport--dragging {
  cursor: grabbing;
}

.mind-stage {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
  contain: layout style;
}

.mind-edges {
  position: absolute;
  top: 0;
  left: 0;
  overflow: visible;
  pointer-events: none;
}

.mind-edge-path {
  fill: none;
  stroke: #79a8ff;
  stroke-width: 1.35;
}

.mind-node {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px 8px 10px;
  overflow: hidden;
  border: 1px solid #dfe5ee;
  border-radius: 9px;
  background: rgb(255 255 255 / 0.96);
  box-shadow: 0 4px 14px rgb(26 52 94 / 0.055), 0 1px 2px rgb(26 52 94 / 0.05);
  color: var(--rd-ink);
  text-align: left;
  cursor: pointer;
  contain: layout paint;
}

.mind-node:hover {
  border-color: #a9c5f7;
  box-shadow: 0 7px 18px rgb(26 77 160 / 0.09), 0 1px 2px rgb(26 52 94 / 0.05);
}

.mind-node:focus-visible {
  outline: 2px solid var(--rd-accent);
  outline-offset: 1px;
}

.mind-node--selected {
  border-color: #78a9ff;
  background: #f7faff;
  box-shadow: 0 0 0 1px rgb(22 93 255 / 0.1), 0 8px 22px rgb(22 93 255 / 0.1);
}

.mind-node--more {
  border-style: dashed;
  background: var(--rd-void);
}

.mind-mark {
  position: relative;
  display: grid;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  place-items: center;
  border-radius: 50%;
  background: #eef1f5;
  color: #677489;
}

.mind-map-shell--expanded {
  position: fixed;
  inset: 72px 18px 18px 238px;
  z-index: 120;
  border-color: #d7e0ed;
  box-shadow: 0 24px 70px rgb(14 37 76 / 0.2);
}

.mind-mark::after {
  content: '';
  width: 8px;
  height: 8px;
  border: 2px solid currentColor;
  border-radius: 2px;
}

.mind-node--tone-blue .mind-mark { background: #e8f2ff; color: #1664db; }
.mind-node--tone-purple .mind-mark { background: #f1eafe; color: #7444c3; }
.mind-node--tone-green .mind-mark { background: #e6f6eb; color: #29964d; }
.mind-node--tone-orange .mind-mark { background: #fff1df; color: #e18409; }
.mind-node--contact .mind-mark {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #e5f7f4;
  color: #0e9185;
}

.mind-node--contact .mind-mark::after {
  width: 7px;
  height: 7px;
  border-width: 0;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 7px 0 -1px currentColor;
}

.mind-node-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.mind-node-text strong {
  overflow: hidden;
  font-size: 13px;
  font-weight: 650;
  line-height: 1.25;
  letter-spacing: -0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mind-node-text small {
  overflow: hidden;
  color: var(--rd-muted);
  font-size: 11px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.edge-toggle {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 1px solid #8fb6f9;
  border-radius: 4px;
  background: #fff;
  color: #2168d4;
  font-size: 12px;
  line-height: 14px;
  cursor: pointer;
}

.edge-toggle:hover,
.edge-toggle:focus-visible {
  border-color: var(--rd-accent);
  color: var(--rd-accent-strong);
}

.edge-toggle--contacts {
  color: #0d9488;
}

.mind-empty {
  position: absolute;
  inset: 0;
}

.mind-zoom {
  position: absolute;
  right: 10px;
  bottom: 10px;
  display: flex;
  gap: 0;
  overflow: hidden;
  border: 1px solid #e1e6ee;
  border-radius: 7px;
  background: #fff;
  box-shadow: 0 6px 18px rgb(24 51 91 / 0.08);
}

.mind-zoom .el-button + .el-button {
  margin-left: 0;
}

.mind-zoom :deep(.el-button) {
  border: 0;
  border-left: 1px solid #e7ebf2;
  border-radius: 0;
}

.mind-zoom :deep(.el-button:first-child) {
  border-left: 0;
}

@media (max-width: 1100px) {
  .mind-map-shell {
    display: none;
  }
}

@media (max-width: 768px) {
  .mind-map-shell--expanded {
    inset: 12px;
  }
}
</style>
