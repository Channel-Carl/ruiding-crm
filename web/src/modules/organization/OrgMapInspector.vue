<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import type { OrganizationOverview, OrganizationUnitPublic } from '@ruiding/shared';
import { ORGANIZATION_TYPE_LABELS, labelOf } from '@ruiding/shared';
import OrgActivityPanel from './OrgActivityPanel.vue';
import RelatedQueryButton from '../../components/RelatedQueryButton.vue';
import { formatMoneyYuan, orgTypeTone } from './org-map-utils';

type OrgDetail = OrganizationUnitPublic & {
  topicIds?: number[];
  path: string[];
};

const props = defineProps<{
  mode: 'org' | 'contact';
  orgDetail: OrgDetail | null;
  contactDetail: {
    id: number;
    name: string;
    title: string | null;
    organizationPath: string[];
    position: string | null;
  } | null;
  overview: OrganizationOverview | null;
}>();

const emit = defineEmits<{
  open360: [];
}>();

const router = useRouter();

const parentPathLabel = computed(() => {
  if (props.mode === 'contact' && props.contactDetail) {
    return props.contactDetail.organizationPath.join(' / ');
  }
  if (props.orgDetail) {
    return props.orgDetail.path.slice(0, -1).join(' / ') || '客户机构';
  }
  return '';
});

const title = computed(() => {
  if (props.mode === 'contact' && props.contactDetail) return props.contactDetail.name;
  return props.orgDetail?.name ?? '';
});

const typeLabel = computed(() => {
  if (props.mode === 'contact') return '联系人';
  if (props.orgDetail) return labelOf(ORGANIZATION_TYPE_LABELS, props.orgDetail.type);
  return '';
});

const typeTone = computed(() => props.orgDetail ? orgTypeTone(props.orgDetail.type) : 'teal');
</script>

<template>
  <aside class="map-inspector" aria-label="机构详情">
    <el-empty v-if="mode === 'org' && !orgDetail" description="选择机构查看详情" />
    <el-empty v-else-if="mode === 'contact' && !contactDetail" description="选择联系人查看详情" />
    <template v-else>
      <header class="inspector-head">
        <p class="inspector-path">{{ parentPathLabel }}</p>
        <div class="inspector-title-row">
          <span class="inspector-emblem" :class="`inspector-emblem--${typeTone}`" aria-hidden="true"></span>
          <div>
            <h2>{{ title }}</h2>
            <span class="type-pill">{{ typeLabel }}</span>
          </div>
        </div>
        <div class="inspector-meta">
          <span v-if="mode === 'org' && overview" class="inspector-facts">
            <b>{{ overview.contacts.forbidden ? '暂无' : overview.contacts.total }}</b> 联系人
            <i aria-hidden="true"></i>
            <b>{{ orgDetail?.topicCount ?? orgDetail?.topicIds?.length ?? 0 }}</b> 研究方向
          </span>
          <div class="inspector-actions">
            <RelatedQueryButton
              v-if="mode === 'org' && orgDetail"
              entity-type="organization_unit"
              :entity-id="orgDetail.id"
              size="small"
              plain
            />
            <RelatedQueryButton
              v-else-if="mode === 'contact' && contactDetail"
              entity-type="contact"
              :entity-id="contactDetail.id"
              size="small"
              plain
            />
            <el-button v-if="mode === 'org'" type="primary" size="small" data-testid="org-open-360" @click="emit('open360')">
              查看 360
            </el-button>
            <el-button
              v-else-if="contactDetail"
              type="primary"
              size="small"
              @click="router.push({ path: '/contacts', query: { contactId: String(contactDetail.id) } })"
            >
              打开联系人
            </el-button>
          </div>
        </div>
        <div v-if="mode === 'org' && overview?.rfm && !overview.rfm.forbidden" class="inspector-rfm-bar">
          <el-tag
            v-if="overview.rfm.segmentLabel"
            size="small"
            effect="plain"
            :type="overview.rfm.segment?.startsWith('1') ? 'success' : (overview.rfm.segment === 'no_period_orders' ? 'info' : 'warning')"
          >
            {{ overview.rfm.segmentLabel }}
          </el-tag>
          <span v-if="overview.rfm.recencyDays !== null" class="inspector-rfm-time">
            最近签约：{{ overview.rfm.recencyDays }} 天前
          </span>
          <span v-else class="inspector-rfm-time">尚未签约</span>
        </div>
      </header>

      <template v-if="mode === 'contact' && contactDetail">
        <section class="inspector-section">
          <h3>任职</h3>
          <p v-if="contactDetail.position" class="inspector-line">{{ contactDetail.position }}</p>
          <p class="inspector-line muted">{{ contactDetail.organizationPath.join(' / ') }}</p>
        </section>
      </template>

      <template v-if="mode === 'org' && overview">
        <section class="inspector-section">
          <div class="section-head">
            <h3>销售机会</h3>
            <span>{{ overview.opportunities.forbidden ? '暂无' : overview.opportunities.total }}</span>
          </div>
          <ul v-if="overview.opportunities.items.length" class="inspector-list">
            <li v-for="item in overview.opportunities.items" :key="item.id">
              <div class="inspector-item-row">
                <el-button link @click="router.push(`/opportunities/${item.id}`)">{{ item.title }}</el-button>
                <strong v-if="item.amountCents > 0">¥{{ formatMoneyYuan(item.amountCents) }}</strong>
              </div>
              <small v-if="item.trackingStatus"><span class="status-pill status-pill--blue">{{ item.trackingStatus }}</span></small>
            </li>
          </ul>
          <p v-else class="inspector-empty">{{ overview.opportunities.forbidden ? '暂无' : '暂无销售机会' }}</p>
        </section>

        <section class="inspector-section">
          <div class="section-head">
            <h3>合同</h3>
            <span>{{ overview.contracts.forbidden ? '暂无' : overview.contracts.total }}</span>
          </div>
          <ul v-if="overview.contracts.items.length" class="inspector-list">
            <li v-for="item in overview.contracts.items" :key="item.id">
              <div class="inspector-item-row">
                <el-button link @click="router.push(`/contracts/${item.id}`)">{{ item.contractNo }}</el-button>
                <strong v-if="item.outstandingCents > 0">¥{{ formatMoneyYuan(item.outstandingCents) }}</strong>
              </div>
              <small v-if="item.outstandingCents > 0"><span class="status-pill status-pill--green">执行中</span> 未收款</small>
            </li>
          </ul>
          <p v-else class="inspector-empty">{{ overview.contracts.forbidden ? '暂无' : '暂无合同' }}</p>
        </section>

        <div class="inspector-feed">
          <OrgActivityPanel v-if="orgDetail" :org-id="orgDetail.id" />
        </div>
      </template>
    </template>
  </aside>
</template>

<style scoped>
.map-inspector {
  flex: 0 0 304px;
  max-width: 32vw;
  min-width: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 0;
  max-height: none;
  overflow: auto;
  padding: 14px 14px 8px;
  border: 1px solid #e7ebf2;
  border-radius: 9px;
  background: var(--rd-paper-raised);
  box-shadow: 0 1px 2px rgb(15 35 70 / 0.03);
}

.inspector-head {
  margin-bottom: 10px;
}

.inspector-path {
  overflow: hidden;
  margin: 0 0 9px;
  color: var(--rd-muted);
  font-size: 11px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.inspector-head h2 {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 650;
  letter-spacing: -0.02em;
  line-height: 1.25;
}

.inspector-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 11px;
}

.inspector-emblem {
  position: relative;
  display: grid;
  flex: 0 0 34px;
  width: 34px;
  height: 34px;
  place-items: center;
  border-radius: 50%;
  background: #e8f2ff;
  color: #1664db;
}

.inspector-emblem::after {
  content: '';
  width: 10px;
  height: 10px;
  border: 2px solid currentColor;
  border-radius: 2px;
}

.inspector-emblem--purple { background: #f1eafe; color: #7444c3; }
.inspector-emblem--green { background: #e6f6eb; color: #29964d; }
.inspector-emblem--orange { background: #fff1df; color: #e18409; }
.inspector-emblem--teal { background: #e5f7f4; color: #0e9185; }

.type-pill {
  display: inline-flex;
  padding: 1px 6px;
  border: 1px solid #d9e4f5;
  border-radius: 5px;
  background: #f7faff;
  color: #5e718c;
  font-size: 10px;
  line-height: 17px;
}

.inspector-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.inspector-meta span {
  color: var(--rd-muted);
  font-size: 12px;
}

.inspector-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.inspector-actions :deep(.related-query-button) {
  margin-left: 0;
}

.inspector-facts {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.inspector-facts b {
  color: var(--rd-ink);
  font-weight: 650;
}

.inspector-facts i {
  width: 1px;
  height: 10px;
  margin: 0 2px;
  background: var(--rd-line);
}

.inspector-section {
  padding: 11px 0 9px;
  border-top: 1px solid var(--rd-line);
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.section-head h3,
.inspector-section > h3 {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 600;
}

.section-head span {
  color: var(--rd-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.inspector-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.inspector-list li {
  padding: 6px 0;
  border-top: 1px solid var(--rd-line);
}

.inspector-list li:first-child {
  border-top: 0;
  padding-top: 0;
}

.inspector-list .el-button {
  max-width: 100%;
  height: auto;
  justify-content: flex-start;
  padding: 0;
  text-align: left;
  white-space: normal;
}

.inspector-list small {
  display: block;
  color: var(--rd-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.inspector-item-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.inspector-item-row .el-button {
  flex: 1;
  min-width: 0;
  color: var(--rd-ink);
}

.inspector-item-row strong {
  flex: none;
  color: #34425a;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.status-pill {
  display: inline-flex;
  margin-right: 5px;
  padding: 0 5px;
  border-radius: 4px;
  line-height: 17px;
}

.status-pill--blue { background: #eaf2ff; color: #2364d8; }
.status-pill--green { background: #e8f7ed; color: #248a49; }

.inspector-line {
  margin: 0 0 4px;
  font-size: 13px;
}

.inspector-line.muted {
  color: var(--rd-muted);
  font-size: 12px;
}

.inspector-empty {
  margin: 0;
  color: var(--rd-muted);
  font-size: 12px;
}

.inspector-feed {
  padding-top: 8px;
  border-top: 1px solid var(--rd-line);
}

.inspector-feed :deep(.panel-card) {
  padding: 0;
  border: 0;
  background: transparent;
}

.inspector-feed :deep(.panel-head) {
  margin-bottom: 4px;
}

.inspector-feed :deep(.feed-list li:nth-child(n + 5)) {
  display: none;
}

.inspector-rfm-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 6px 10px;
  background: #f8fafc;
  border-radius: 4px;
  border: 1px solid #e2e8f0;
}

.inspector-rfm-time {
  font-size: 12px;
  color: #64748b;
}

@media (max-width: 1100px) {
  .map-inspector {
    flex: 1;
    max-width: none;
    max-height: none;
  }
}
</style>
