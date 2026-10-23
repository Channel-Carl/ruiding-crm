<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  Document,
  Headset,
  Location,
  Medal,
  Monitor,
  MoreFilled,
  OfficeBuilding,
  TrendCharts,
  User,
} from '@element-plus/icons-vue';
import type {
  OrganizationOverview,
  OrganizationUnitPublic,
  ResearchTopicPublic,
} from '@ruiding/shared';
import { ORGANIZATION_TYPE_LABELS, ORGANIZATION_IMPORTANCE_LABELS, labelOf } from '@ruiding/shared';
import OrgActivityPanel from './OrgActivityPanel.vue';
import OrgTasksPanel from './OrgTasksPanel.vue';
import { formatBeijingDateTime } from '../../lib/beijing-time';

type OrgDetail = OrganizationUnitPublic & {
  aliases: Array<{ id: number; alias: string }>;
  topicIds: number[];
  children: OrganizationUnitPublic[];
};

type OrgContactPreview = {
  id: number;
  name: string;
  title: string | null;
};

const props = defineProps<{
  detail: OrgDetail;
  overview: OrganizationOverview | null;
  orgContacts: OrgContactPreview[];
  topicsEditing: boolean;
  topicOptions: ResearchTopicPublic[];
  canEdit: boolean;
  canContactEdit: boolean;
  canOpportunityEdit: boolean;
  canContractEdit: boolean;
  canAssetEdit: boolean;
  canServiceEdit: boolean;
  canArchive: boolean;
  isAdmin: boolean;
}>();

const emit = defineEmits<{
  edit: [];
  createContact: [];
  createOpportunity: [];
  more: [command: string];
  topics: [topicIds: number[]];
  openDetail: [id: number];
  toggleTopicsEditing: [];
}>();

const router = useRouter();
const topicsDialogOpen = ref(false);

const regionLabel = computed(() => {
  const region = [props.detail.province, props.detail.city].filter(Boolean).join(' · ');
  return region || '未填写';
});

const updatedLabel = computed(() => formatBeijingDateTime(props.detail.updatedAt, 'minute'));

const parentNameLabel = computed(() => {
  const path = props.detail.path ?? [];
  return path.length >= 2 ? path[path.length - 2] : '上级机构';
});

const kpiCards = computed(() => [
  {
    key: 'contacts',
    label: '联系人',
    value: props.overview?.contacts.total ?? props.orgContacts.length,
    unit: '人',
    icon: User,
    tone: 'blue',
  },
  {
    key: 'opportunities',
    label: '活跃商机',
    value: props.overview?.opportunities.forbidden
      ? '暂无'
      : (props.overview?.opportunities.total ?? 0),
    unit: '个',
    icon: TrendCharts,
    tone: 'purple',
  },
  {
    key: 'assets',
    label: '设备',
    value: props.overview?.assets.forbidden ? '暂无' : (props.overview?.assets.total ?? 0),
    unit: '台',
    icon: Monitor,
    tone: 'green',
  },
  {
    key: 'service',
    label: '售后工单',
    value: props.overview?.serviceCases.forbidden
      ? '暂无'
      : (props.overview?.serviceCases.total ?? 0),
    unit: '个',
    icon: Headset,
    tone: 'orange',
  },
]);

function topicLabel(id: number): string {
  return props.topicOptions.find((topic) => topic.id === id)?.path.join(' / ') ?? `#${id}`;
}

function formatYuan(cents: number): string {
  return `¥${(cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`;
}

function rfmTagType(segment: string | null | undefined): '' | 'success' | 'warning' | 'info' {
  if (!segment) return 'info';
  if (segment === '111') return '';
  if (segment.startsWith('1')) return 'success';
  if (segment.startsWith('0') && segment.includes('1')) return 'warning';
  return 'info';
}

function goToCustomerRfm() {
  void router.push({
    path: '/customer-rfm',
    query: { q: props.detail.name },
  });
}

function contractPaymentLabel(outstandingCents: number): string {
  if (outstandingCents > 0) return `未收 ${formatYuan(outstandingCents)}`;
  return '已收清';
}

function formatSchedule(value: string | null): string {
  if (!value) return '';
  return value.slice(0, 16).replace('T', ' ');
}

function openTopicsDialog() {
  topicsDialogOpen.value = true;
  if (!props.topicsEditing) emit('toggleTopicsEditing');
}

function closeTopicsDialog() {
  topicsDialogOpen.value = false;
  if (props.topicsEditing) emit('toggleTopicsEditing');
}

function viewAllContacts() {
  void router.push({
    path: '/contacts',
    query: { organizationUnitId: String(props.detail.id), includeDescendants: '1' },
  });
}

function viewAllOpportunities() {
  void router.push({
    path: '/opportunities',
    query: { organizationUnitId: String(props.detail.id) },
  });
}

function viewAllContracts() {
  void router.push({ path: '/contracts', query: { organizationUnitId: String(props.detail.id) } });
}

function viewAllAssets() {
  void router.push({ path: '/assets', query: { organizationUnitId: String(props.detail.id) } });
}

function viewAllServiceCases() {
  void router.push({
    path: '/service-cases',
    query: { organizationUnitId: String(props.detail.id) },
  });
}

function createContract() {
  void router.push({
    path: '/contracts',
    query: { create: '1', organizationUnitId: String(props.detail.id) },
  });
}

function createAsset() {
  void router.push({
    path: '/assets',
    query: { create: '1', organizationUnitId: String(props.detail.id) },
  });
}

function createServiceCase() {
  void router.push({
    path: '/service-cases',
    query: { create: '1', organizationUnitId: String(props.detail.id) },
  });
}
</script>

<template>
  <div class="org-360">
    <header class="org-360-hero">
      <div class="org-360-hero__main">
        <div class="org-360-title-row">
          <h1>{{ detail.name }}</h1>
          <div class="org-360-tags">
            <el-tag effect="plain" size="small">
              <span data-testid="org-detail-type">{{
                labelOf(ORGANIZATION_TYPE_LABELS, detail.type)
              }}</span>
            </el-tag>
            <el-tag v-if="detail.importance === 'key'" type="warning" effect="plain" size="small"
              >重点客户</el-tag
            >
            <el-tag :type="detail.archivedAt ? 'info' : 'success'" effect="plain" size="small">
              {{ detail.archivedAt ? '已归档' : '有效' }}
            </el-tag>
          </div>
        </div>
        <div class="org-360-meta">
          <span
            ><el-icon><Location /></el-icon>{{ regionLabel }}</span
          >
          <span
            ><el-icon><Medal /></el-icon>客户级别：{{
              labelOf(ORGANIZATION_IMPORTANCE_LABELS, detail.importance)
            }}</span
          >
        </div>
      </div>
      <div class="org-360-hero__side">
        <small v-if="updatedLabel" class="org-360-updated">最近更新：{{ updatedLabel }}</small>
        <div class="org-360-actions">
          <el-button v-if="canEdit" size="small" @click="emit('edit')">编辑机构</el-button>
          <el-button
            v-if="canContactEdit"
            size="small"
            data-testid="org-create-contact"
            @click="emit('createContact')"
            >新增联系人</el-button
          >
          <el-button
            v-if="canOpportunityEdit"
            type="primary"
            size="small"
            @click="emit('createOpportunity')"
            >新增商机</el-button
          >
          <el-button
            v-if="canEdit"
            size="small"
            data-testid="org-topics-manage"
            @click="openTopicsDialog"
            >研究方向</el-button
          >
          <el-dropdown
            v-if="canEdit || canArchive || isAdmin"
            trigger="click"
            @command="(cmd: string) => emit('more', cmd)"
          >
            <el-button size="small" :icon="MoreFilled" aria-label="更多操作" />
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-if="canEdit" command="move">移动机构</el-dropdown-item>
                <el-dropdown-item v-if="canArchive" command="archive">{{
                  detail.archivedAt ? '恢复机构' : '归档机构'
                }}</el-dropdown-item>
                <el-dropdown-item v-if="isAdmin" divided command="merge">合并机构</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </div>
    </header>

    <section class="org-360-kpis" aria-label="关键指标">
      <article v-for="card in kpiCards" :key="card.key" class="kpi-card">
        <span class="kpi-card__icon" :class="`kpi-card__icon--${card.tone}`">
          <el-icon><component :is="card.icon" /></el-icon>
        </span>
        <div class="kpi-card__body">
          <span class="kpi-card__label">{{ card.label }}</span>
          <strong class="kpi-card__value">
            {{ card.value }}<small>{{ card.unit }}</small>
          </strong>
          <span class="kpi-card__delta">较上月 <em class="flat">暂无对比</em></span>
        </div>
      </article>
    </section>

    <!-- RFM 客户价值分析看板 -->
    <section v-if="overview?.rfm && !overview.rfm.forbidden" class="org-360-rfm" aria-label="RFM 客户价值画像">
      <div class="rfm-card">
        <header class="rfm-card__header">
          <div class="rfm-card__title-group">
            <span class="rfm-card__badge-icon">
              <el-icon><TrendCharts /></el-icon>
            </span>
            <div class="rfm-card__titles">
              <div class="rfm-card__heading">
                <h3>RFM 客户价值画像</h3>
                <el-tag
                  v-if="overview.rfm.segmentLabel"
                  :type="rfmTagType(overview.rfm.segment)"
                  effect="dark"
                  round
                  size="small"
                  class="rfm-tag"
                >
                  {{ overview.rfm.segmentLabel }}
                </el-tag>
                <el-tag v-else type="info" effect="plain" round size="small">尚未签约</el-tag>
              </div>
              <p v-if="overview.rfm.strategyAdvice" class="rfm-card__advice">
                <span>{{ overview.rfm.strategyAdvice }}</span>
              </p>
            </div>
          </div>
          <el-button
            link
            type="primary"
            class="rfm-card__link"
            @click="goToCustomerRfm"
          >
            在 RFM 象限中查看 &gt;
          </el-button>
        </header>

        <div class="rfm-card__grid">
          <div class="rfm-metric">
            <span class="rfm-metric__label">最近签约距今 (R)</span>
            <div class="rfm-metric__main">
              <strong v-if="overview.rfm.recencyDays !== null" class="rfm-metric__value">
                {{ overview.rfm.recencyDays }}<small>天前</small>
              </strong>
              <strong v-else class="rfm-metric__value rfm-metric__value--empty">暂无</strong>
            </div>
            <span class="rfm-metric__sub">
              {{ overview.rfm.lastSignDate ? `签约日：${overview.rfm.lastSignDate}` : '无历史有效合同' }}
            </span>
          </div>

          <div class="rfm-metric">
            <span class="rfm-metric__label">近1年签单频次 (F)</span>
            <div class="rfm-metric__main">
              <strong class="rfm-metric__value">
                {{ overview.rfm.recent1YearCount }}<small>单</small>
              </strong>
            </div>
            <span class="rfm-metric__sub">
              近1年 / 累计 {{ overview.rfm.totalCount }} 份合同
            </span>
          </div>

          <div class="rfm-metric">
            <span class="rfm-metric__label">近1年成交总额 (M)</span>
            <div class="rfm-metric__main">
              <strong v-if="overview.rfm.recent1YearAmountCents !== null" class="rfm-metric__value">
                {{ formatYuan(overview.rfm.recent1YearAmountCents) }}
              </strong>
              <strong v-else class="rfm-metric__value rfm-metric__value--empty">保密/无权限</strong>
            </div>
            <span v-if="overview.rfm.totalAmountCents !== null" class="rfm-metric__sub">
              近1年 / 累计 {{ formatYuan(overview.rfm.totalAmountCents) }}
            </span>
            <span v-else class="rfm-metric__sub">受金额权限保护</span>
          </div>
        </div>

        <div class="rfm-card__footer">
          <div class="rfm-touchpoint">
            <span class="rfm-touchpoint__item">
              <el-icon><Monitor /></el-icon>
              在运设备 <strong>{{ overview.assets.total }}</strong> 台
              <span v-if="(overview.rfm.expiringAssetsCount ?? 0) > 0" class="rfm-warn-text">
                (<strong>{{ overview.rfm.expiringAssetsCount }}</strong> 台将在60天内过保)
              </span>
            </span>
            <span class="rfm-touchpoint__sep">·</span>
            <span class="rfm-touchpoint__item">
              <el-icon><Document /></el-icon>
              <template v-if="overview.rfm.outstandingCents !== null && overview.rfm.outstandingCents !== undefined">
                <span v-if="overview.rfm.outstandingCents > 0" class="rfm-debt-text">
                  待收尾款 <strong>{{ formatYuan(overview.rfm.outstandingCents) }}</strong>
                </span>
                <span v-else class="rfm-safe-text">款项已全部收清</span>
              </template>
              <template v-else>
                <span>款项状态正常</span>
              </template>
            </span>
          </div>
        </div>
      </div>
    </section>

    <section v-if="overview" class="org-360-blocks" aria-label="经营关系概览">
      <article class="block-card">
        <header class="block-card__head">
          <h3>联系人</h3>
          <span>{{ overview.contacts.total }}</span>
        </header>
        <ul v-if="orgContacts.length" class="block-list">
          <li v-for="item in orgContacts.slice(0, 3)" :key="item.id">
            <el-button
              link
              class="block-list__title"
              @click="router.push({ path: '/contacts', query: { contactId: String(item.id) } })"
            >
              {{ item.name }}
            </el-button>
            <p v-if="item.title" class="block-list__sub">{{ item.title }}</p>
          </li>
        </ul>
        <p v-else class="block-empty">暂无联系人</p>
        <div class="block-card__actions">
          <el-button class="block-card__action" size="small" plain @click="viewAllContacts"
            >查看全部</el-button
          >
          <el-button
            v-if="canContactEdit"
            class="block-card__action"
            size="small"
            type="primary"
            @click="emit('createContact')"
            >新建</el-button
          >
        </div>
      </article>

      <article class="block-card block-card--accent">
        <header class="block-card__head">
          <h3>销售机会</h3>
          <span>{{
            overview.opportunities.forbidden ? '暂无' : overview.opportunities.total
          }}</span>
        </header>
        <ul v-if="overview.opportunities.items.length" class="block-list">
          <li v-for="item in overview.opportunities.items.slice(0, 3)" :key="item.id">
            <div class="block-list__row">
              <el-button
                link
                class="block-list__title"
                @click="router.push(`/opportunities/${item.id}`)"
                >{{ item.title }}</el-button
              >
              <span v-if="item.trackingStatus" class="block-tag block-tag--blue">{{
                item.trackingStatus
              }}</span>
            </div>
            <p v-if="item.amountCents > 0" class="block-list__sub">
              {{ formatYuan(item.amountCents) }}
            </p>
          </li>
        </ul>
        <p v-else class="block-empty">
          {{ overview.opportunities.forbidden ? '暂无' : '暂无销售机会' }}
        </p>
        <div v-if="!overview.opportunities.forbidden" class="block-card__actions">
          <el-button class="block-card__action" size="small" plain @click="viewAllOpportunities"
            >查看全部</el-button
          >
          <el-button
            v-if="canOpportunityEdit"
            class="block-card__action"
            size="small"
            type="primary"
            @click="emit('createOpportunity')"
            >新建</el-button
          >
        </div>
      </article>

      <article class="block-card">
        <header class="block-card__head">
          <h3>合同</h3>
          <span>{{ overview.contracts.forbidden ? '暂无' : overview.contracts.total }}</span>
        </header>
        <ul v-if="overview.contracts.items.length" class="block-list">
          <li v-for="item in overview.contracts.items.slice(0, 3)" :key="item.id">
            <div class="block-list__row">
              <el-button
                link
                class="block-list__title"
                @click="router.push(`/contracts/${item.id}`)"
              >
                <el-icon><Document /></el-icon>{{ item.contractNo }}
              </el-button>
              <span
                v-if="overview.contracts.paymentStatusVisible"
                class="block-tag"
                :class="item.outstandingCents > 0 ? 'block-tag--orange' : 'block-tag--green'"
              >
                {{ contractPaymentLabel(item.outstandingCents) }}
              </span>
            </div>
          </li>
        </ul>
        <p v-else class="block-empty">
          {{ overview.contracts.forbidden ? '暂无' : '暂无合同' }}
        </p>
        <div v-if="!overview.contracts.forbidden" class="block-card__actions">
          <el-button class="block-card__action" size="small" plain @click="viewAllContracts"
            >查看全部</el-button
          >
          <el-button
            v-if="canContractEdit"
            class="block-card__action"
            size="small"
            type="primary"
            @click="createContract"
            >新建</el-button
          >
        </div>
      </article>

      <article class="block-card">
        <header class="block-card__head">
          <h3>设备</h3>
          <span>{{ overview.assets.forbidden ? '暂无' : overview.assets.total }}</span>
        </header>
        <ul v-if="overview.assets.items.length" class="block-list">
          <li v-for="item in overview.assets.items.slice(0, 3)" :key="item.id">
            <div class="block-list__row">
              <el-button link class="block-list__title" @click="router.push(`/assets/${item.id}`)">
                {{ item.brand }} {{ item.model }}
              </el-button>
              <span class="block-tag block-tag--green">使用中</span>
            </div>
            <p v-if="item.serialNo" class="block-list__sub">{{ item.serialNo }}</p>
          </li>
        </ul>
        <p v-else class="block-empty">
          {{ overview.assets.forbidden ? '暂无' : '暂无设备' }}
        </p>
        <div v-if="!overview.assets.forbidden" class="block-card__actions">
          <el-button class="block-card__action" size="small" plain @click="viewAllAssets"
            >查看全部</el-button
          >
          <el-button
            v-if="canAssetEdit"
            class="block-card__action"
            size="small"
            type="primary"
            @click="createAsset"
            >新建</el-button
          >
        </div>
      </article>

      <article class="block-card">
        <header class="block-card__head">
          <h3>售后</h3>
          <span>{{
            overview.serviceCases.forbidden ? '暂无' : overview.serviceCases.total
          }}</span>
        </header>
        <ul v-if="overview.serviceCases.items.length" class="block-list">
          <li v-for="item in overview.serviceCases.items.slice(0, 3)" :key="item.id">
            <div class="block-list__row">
              <el-button
                link
                class="block-list__title"
                @click="router.push(`/service-cases/${item.id}`)"
                >{{ item.subject }}</el-button
              >
              <span class="block-tag block-tag--blue">待处理</span>
            </div>
            <p v-if="item.scheduledAt" class="block-list__sub">
              {{ formatSchedule(item.scheduledAt) }}
            </p>
          </li>
        </ul>
        <p v-else class="block-empty">
          {{ overview.serviceCases.forbidden ? '暂无' : '暂无售后' }}
        </p>
        <div v-if="!overview.serviceCases.forbidden" class="block-card__actions">
          <el-button class="block-card__action" size="small" plain @click="viewAllServiceCases"
            >查看全部</el-button
          >
          <el-button
            v-if="canServiceEdit"
            class="block-card__action"
            size="small"
            type="primary"
            @click="createServiceCase"
            >新建</el-button
          >
        </div>
      </article>
    </section>

    <section class="org-360-bottom">
      <OrgActivityPanel :org-id="detail.id" />
      <OrgTasksPanel :org-id="detail.id" />
      <section class="panel-card" aria-label="机构关系图">
        <div class="panel-head">
          <h3>机构关系图</h3>
          <span v-if="detail.children.length">下级 {{ detail.children.length }} 个</span>
        </div>
        <div v-if="detail.parentId || detail.children.length" class="org-tree">
          <div
            v-if="detail.parentId"
            class="tree-node tree-node--clickable"
            @click="emit('openDetail', detail.parentId!)"
          >
            <span class="tree-avatar"
              ><el-icon><OfficeBuilding /></el-icon
            ></span>
            <span class="tree-name">{{ parentNameLabel }}</span>
          </div>
          <span v-if="detail.parentId" class="tree-drop"></span>
          <div class="tree-node tree-node--current">
            <span class="tree-avatar tree-avatar--self"
              ><el-icon><OfficeBuilding /></el-icon
            ></span>
            <span class="tree-name tree-name--self">{{ detail.name }}</span>
          </div>
          <template v-if="detail.children.length">
            <span class="tree-drop"></span>
            <div class="tree-children">
              <div v-for="child in detail.children.slice(0, 4)" :key="child.id" class="tree-child">
                <div class="tree-node tree-node--clickable" @click="emit('openDetail', child.id)">
                  <span class="tree-avatar"
                    ><el-icon><OfficeBuilding /></el-icon
                  ></span>
                  <span class="tree-name">{{ child.name }}</span>
                </div>
              </div>
              <span v-if="detail.children.length > 4" class="tree-more"
                >等 {{ detail.children.length }} 个</span
              >
            </div>
          </template>
        </div>
        <p v-else class="panel-empty">暂无上下级机构</p>
      </section>
    </section>

    <el-dialog
      v-model="topicsDialogOpen"
      title="研究方向"
      width="480px"
      append-to-body
      @close="closeTopicsDialog"
    >
      <p class="topics-hint">为当前机构关联研究方向标签，便于检索与归类。</p>
      <el-select
        :model-value="detail.topicIds ?? []"
        multiple
        filterable
        :disabled="!canEdit"
        placeholder="选择研究方向"
        data-testid="org-topics"
        style="width: 100%"
        @update:model-value="(ids: number[]) => emit('topics', ids)"
      >
        <el-option
          v-for="topic in topicOptions"
          :key="topic.id"
          :label="topic.path.join(' / ')"
          :value="topic.id"
        />
      </el-select>
      <div v-if="(detail.topicIds ?? []).length" class="topic-preview">
        <el-tag v-for="id in detail.topicIds" :key="id" effect="plain" size="small">{{
          topicLabel(id)
        }}</el-tag>
      </div>
      <template #footer>
        <el-button type="primary" @click="closeTopicsDialog">完成</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.org-360 {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.org-360-hero {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: #fff;
}

.org-360-hero__main {
  min-width: 0;
  flex: 1;
}

.org-360-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.org-360-hero h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 650;
  letter-spacing: -0.02em;
}

.org-360-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.org-360-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin-top: 8px;
  color: var(--rd-muted);
  font-size: 13px;
}

.org-360-meta span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.org-360-hero__side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  flex-shrink: 0;
}

.org-360-updated {
  color: var(--rd-muted);
  font-size: 12px;
  white-space: nowrap;
}

.org-360-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.org-360-actions .el-button + .el-button {
  margin-left: 0;
}

.org-360-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.kpi-card {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: #fff;
}

.kpi-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  font-size: 18px;
}

.kpi-card__icon--blue {
  background: color-mix(in srgb, #1f6feb 12%, #fff);
  color: #1f6feb;
}

.kpi-card__icon--purple {
  background: color-mix(in srgb, #6941c6 12%, #fff);
  color: #6941c6;
}

.kpi-card__icon--green {
  background: color-mix(in srgb, #1a7f37 12%, #fff);
  color: #1a7f37;
}

.kpi-card__icon--orange {
  background: color-mix(in srgb, #b7791f 14%, #fff);
  color: #b7791f;
}

.kpi-card__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.kpi-card__label {
  color: var(--rd-muted);
  font-size: 12px;
}

.kpi-card__value {
  font-size: 22px;
  font-weight: 650;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.kpi-card__value small {
  margin-left: 2px;
  font-size: 13px;
  font-weight: 500;
  color: var(--rd-muted);
}

.kpi-card__delta {
  color: var(--rd-muted);
  font-size: 11px;
}

.kpi-card__delta em {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  font-style: normal;
}

.kpi-card__delta em.flat {
  color: var(--rd-muted);
}

.org-360-blocks {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
  min-height: 220px;
}

.block-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 12px 14px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: #fff;
}

.block-card--accent {
  background: color-mix(in srgb, var(--rd-accent) 3%, #fff);
}

.block-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--rd-line);
}

.block-card__head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.block-card__head span {
  color: var(--rd-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.block-list {
  flex: 1;
  margin: 0;
  padding: 0;
  list-style: none;
}

.block-list li {
  padding: 6px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 70%, transparent);
}

.block-list li:last-child {
  border-bottom: 0;
}

.block-list__row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}

.block-list__title {
  flex: 1;
  min-width: 0;
  height: auto;
  justify-content: flex-start;
  padding: 0;
  color: var(--rd-ink);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  white-space: normal;
}

.block-list__title:hover {
  color: var(--rd-accent-strong);
}

.block-list__sub {
  margin: 2px 0 0;
  color: var(--rd-muted);
  font-size: 11px;
}

.block-tag {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10px;
  line-height: 18px;
  white-space: nowrap;
}

.block-tag--blue {
  background: color-mix(in srgb, #1f6feb 10%, #fff);
  color: #1f6feb;
}

.block-tag--green {
  background: color-mix(in srgb, #1a7f37 10%, #fff);
  color: #1a7f37;
}

.block-tag--orange {
  background: color-mix(in srgb, #b7791f 12%, #fff);
  color: #b7791f;
}

.block-empty {
  flex: 1;
  margin: 0;
  padding: 8px 0;
  color: var(--rd-muted);
  font-size: 12px;
}

.block-card__actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: auto;
}

.block-card__action {
  width: 100%;
  margin-left: 0;
}

.block-card__action.el-button + .el-button {
  margin-left: 0;
}

.org-360-bottom {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.panel-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  min-height: 200px;
  padding: 12px 14px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: #fff;
}

.panel-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.panel-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.panel-head span {
  color: var(--rd-muted);
  font-size: 11px;
}

.panel-empty {
  margin: 0;
  padding: 2px 0 4px;
  color: var(--rd-muted);
  font-size: 12px;
}

.org-tree {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 4px 0;
}

.tree-drop {
  width: 1px;
  height: 12px;
  background: var(--rd-line);
}

.tree-node {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  max-width: 110px;
  padding: 6px 10px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: #fff;
}

.tree-node--current {
  border-color: color-mix(in srgb, var(--rd-accent) 40%, var(--rd-line));
  background: color-mix(in srgb, var(--rd-accent) 4%, #fff);
}

.tree-node--clickable {
  cursor: pointer;
}

.tree-node--clickable:hover {
  border-color: color-mix(in srgb, var(--rd-accent) 45%, var(--rd-line));
}

.tree-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: color-mix(in srgb, #1f6feb 10%, #fff);
  color: #1f6feb;
  font-size: 13px;
}

.tree-avatar--self {
  background: color-mix(in srgb, var(--rd-accent) 14%, #fff);
  color: var(--rd-accent-strong);
}

.tree-name {
  max-width: 100%;
  overflow: hidden;
  color: var(--rd-ink);
  font-size: 11px;
  line-height: 1.3;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-name--self {
  color: var(--rd-accent-strong);
  font-weight: 600;
}

.tree-children {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px 12px;
  padding-top: 12px;
}

.tree-children::before {
  content: '';
  position: absolute;
  top: 0;
  right: 24px;
  left: 24px;
  height: 1px;
  background: var(--rd-line);
}

.tree-child {
  position: relative;
  padding-top: 12px;
}

.tree-child::before {
  content: '';
  position: absolute;
  top: 0;
  left: 50%;
  width: 1px;
  height: 12px;
  background: var(--rd-line);
}

.tree-more {
  align-self: center;
  padding-top: 12px;
  color: var(--rd-muted);
  font-size: 11px;
}

.topics-hint {
  margin: 0 0 12px;
  color: var(--rd-muted);
  font-size: 13px;
}

.topic-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 12px;
}

@media (max-width: 1280px) {
  .org-360-blocks {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 1024px) {
  .org-360-kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .org-360-blocks {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .org-360-bottom {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
  .org-360-hero {
    flex-direction: column;
  }

  .org-360-hero__side {
    align-items: flex-start;
    width: 100%;
  }

  .org-360-actions {
    justify-content: flex-start;
  }

  .org-360-blocks {
    grid-template-columns: 1fr;
  }
}
.org-360-rfm {
  margin-top: 16px;
}

.rfm-card {
  background: linear-gradient(135deg, #f0f7ff 0%, #fcfdfe 100%);
  border: 1px solid #d0e3ff;
  border-radius: 8px;
  padding: 16px 20px;
  box-shadow: 0 2px 6px rgba(32, 90, 167, 0.05);
}

.rfm-card__header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 14px;
}

.rfm-card__title-group {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.rfm-card__badge-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: #2563eb;
  color: #fff;
  font-size: 18px;
  flex-shrink: 0;
}

.rfm-card__heading {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.rfm-card__heading h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #1e293b;
}

.rfm-card__advice {
  margin: 0;
  font-size: 12px;
  color: #475569;
  line-height: 1.4;
}

.rfm-card__link {
  font-size: 13px;
  font-weight: 500;
  padding: 0;
}

.rfm-card__grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  background: rgba(255, 255, 255, 0.7);
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 12px 16px;
}

.rfm-metric {
  display: flex;
  flex-direction: column;
}

.rfm-metric__label {
  font-size: 12px;
  color: #64748b;
  margin-bottom: 4px;
}

.rfm-metric__main {
  display: flex;
  align-items: baseline;
}

.rfm-metric__value {
  font-size: 18px;
  font-weight: 700;
  color: #0f172a;
}

.rfm-metric__value small {
  font-size: 12px;
  font-weight: normal;
  color: #64748b;
  margin-left: 2px;
}

.rfm-metric__value--empty {
  color: #94a3b8;
  font-size: 15px;
}

.rfm-metric__sub {
  font-size: 11px;
  color: #94a3b8;
  margin-top: 2px;
}

.rfm-card__footer {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed #dbeafe;
}

.rfm-touchpoint {
  display: flex;
  align-items: center;
  font-size: 12px;
  color: #475569;
}

.rfm-touchpoint__item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.rfm-touchpoint__sep {
  margin: 0 8px;
  color: #cbd5e1;
}

.rfm-warn-text {
  color: #d97706;
  font-weight: 500;
}

.rfm-debt-text {
  color: #dc2626;
  font-weight: 500;
}

.rfm-safe-text {
  color: #16a34a;
}
</style>
