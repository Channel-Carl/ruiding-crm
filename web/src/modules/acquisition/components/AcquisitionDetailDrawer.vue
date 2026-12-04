<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { CaretTop, CaretBottom, ArrowUp, ArrowDown, TopRight, InfoFilled } from '@element-plus/icons-vue';
import { hasAcquisitionOriginalLink, type AcquisitionCandidate, type AcquisitionRecord } from '@ruiding/shared';
import { formatBudgetAmount } from '../utils/budget';
import type { acquisitionDetail } from '../../../api/acquisition';

type DetailData = Awaited<ReturnType<typeof acquisitionDetail>>;

const props = defineProps<{
  modelValue: boolean;
  candidateId: number | null;
  detail: DetailData | null;
  loading: boolean;
  currentIndex: number;
  totalCount: number;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void;
  (e: 'navigate', direction: 'prev' | 'next'): void;
  (e: 'selectCandidate', id: number): void;
  (e: 'copyText', value: string): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (val) => emit('update:modelValue', val),
});

const activeCollapse = ref<string[]>([]);

const sourceTitles = computed(() => {
  const payload = props.detail?.payload;
  if (!payload) return [];
  const originals = payload.evidence.filter(
    (e) => e.sourceTitle && (e.kind === 'original' || e.kind === 'attachment'),
  );
  const original = originals.find((e) => e.url === payload.canonicalUrl) ?? originals[0];
  const index = payload.evidence.find((e) => e.kind === 'index' && e.sourceTitle);
  return [original, index].filter((e) => e !== undefined);
});

function sourceTitleLabel(kind: string) {
  if (kind === 'index') return '搜索结果标题（正文待核）';
  return kind === 'attachment' ? '附件标题' : '原文标题';
}

const stageNames: Record<string, string> = {
  intention: '采购意向',
  open: '招标中',
  changed: '更正公告',
  terminated: '终止作废',
  failed: '流标/废标',
  retender: '重新采购',
  result: '中标/成交结果',
  contract: '合同公告',
  early: '早期立项',
  background: '背景信息',
};

const changeKindNames: Record<string, { label: string; tone: 'success' | 'warning' | 'info' | 'primary' }> = {
  new: { label: '首次发现', tone: 'success' },
  changed: { label: '事实变化', tone: 'warning' },
  evidence: { label: '补充证据', tone: 'primary' },
  unchanged: { label: '已重核未变', tone: 'info' },
  unverified: { label: '未核成', tone: 'info' },
};

const contactRoles: Record<string, string> = {
  buyer: '采购人',
  project: '项目联系人',
  agency: '代理机构',
  supplier: '供货方',
  channel: '渠道',
  other: '其他联系方',
};

const supplierRoles: Record<string, string> = {
  winner: '中标/成交单位',
  supplier: '供货方',
  channel: '渠道',
};

const labelNames: Record<string, string> = {
  procurement: '采购线索',
  early: '早期需求',
  channel: '合作渠道',
  background: '背景观察',
  stage: '公告阶段',
  budget: '预算规模',
  deadline: '截止时间',
  publishedAt: '发布时间',
};

const fieldLabel = (key: string) => labelNames[key] ?? key;
const changeKindInfo = (kind: string) => changeKindNames[kind] ?? { label: kind, tone: 'info' };

const fact = (candidate: AcquisitionCandidate | undefined, field: string) =>
  candidate?.facts.find((f) => f.field === field)?.value;

const stageThemeMap: Record<string, { label: string; theme: 'open' | 'result' | 'intention' | 'early' | 'failed' | 'muted' }> = {
  open: { label: '招标中', theme: 'open' },
  result: { label: '中标/成交结果', theme: 'result' },
  contract: { label: '合同公告', theme: 'result' },
  intention: { label: '采购意向', theme: 'intention' },
  early: { label: '早期立项', theme: 'early' },
  changed: { label: '更正公告', theme: 'intention' },
  retender: { label: '重新采购', theme: 'open' },
  terminated: { label: '终止作废', theme: 'muted' },
  failed: { label: '流标/废标', theme: 'failed' },
  background: { label: '背景信息', theme: 'muted' },
};

const stageMeta = (candidate: AcquisitionCandidate | undefined) => {
  if (!candidate) return { label: '-', theme: 'muted' as const };
  const val = fact(candidate, 'stage') || '';
  return stageThemeMap[val] ?? { label: stageNames[val] || val || '待定', theme: 'muted' as const };
};

const stageLabel = (candidate: AcquisitionCandidate | undefined) =>
  stageMeta(candidate).label;

const regionLabel = (candidate: AcquisitionCandidate | undefined): string => {
  if (!candidate) return '-';
  if (candidate.region?.province) {
    const parts = [candidate.region.province, candidate.region.city].filter(Boolean);
    return parts.length ? parts.join(' · ') : '-';
  }
  // 健壮保底：若历史数据未结构化 region，尝试从 judgment 的【搜索线索·地区】解析
  if (candidate.judgment) {
    const match = candidate.judgment.match(/【(?:搜索线索[·\-])?地区】\s*([^\s。；，]+)(?:\s+([^\s。；，]+))?/);
    if (match && match[1]) {
      const p = match[1];
      const c = match[2];
      return c ? `${p} · ${c}` : p;
    }
  }
  return '-';
};

const when = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '-';

const canPrev = computed(() => props.currentIndex > 0);
const canNext = computed(() => props.currentIndex < props.totalCount - 1);

function handlePrev() {
  if (canPrev.value && !props.loading) {
    emit('navigate', 'prev');
  }
}

function handleNext() {
  if (canNext.value && !props.loading) {
    emit('navigate', 'next');
  }
}

// 键盘切单与焦点避让
function handleKeyDown(event: KeyboardEvent) {
  if (!visible.value) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

  const target = event.target as HTMLElement | null;
  if (
    target?.closest(
      'input, textarea, select, [contenteditable="true"], a, button, .el-collapse-item__header',
    )
  ) {
    return;
  }

  if (event.key === 'ArrowUp') {
    if (canPrev.value) {
      event.preventDefault();
      handlePrev();
    }
  } else if (event.key === 'ArrowDown') {
    if (canNext.value) {
      event.preventDefault();
      handleNext();
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown);
});

// 计算历史节点的 facts diff
function getFactDiff(
  currentFacts: AcquisitionCandidate['facts'],
  prevFacts?: AcquisitionCandidate['facts'],
) {
  if (!prevFacts) return [];
  const diffs: { field: string; label: string; oldValue: string; newValue: string }[] = [];
  const prevMap = new Map(prevFacts.map((f) => [f.field, f.value]));

  for (const f of currentFacts) {
    const oldVal = prevMap.get(f.field);
    if (oldVal !== undefined && oldVal !== f.value) {
      diffs.push({
        field: f.field,
        label: fieldLabel(f.field),
        oldValue: oldVal,
        newValue: f.value,
      });
    }
  }
  return diffs;
}
</script>

<template>
  <el-drawer
    v-model="visible"
    direction="rtl"
    size="min(680px, 92vw)"
    class="acquisition-detail-drawer"
    :destroy-on-close="true"
    :show-close="false"
  >
    <!-- 抽屉顶部导航与控制栏 -->
    <template #header>
      <div class="drawer-header-strip">
        <div class="pager-controls">
          <span class="index-indicator">
            第 <strong>{{ totalCount > 0 ? currentIndex + 1 : 0 }}</strong> / {{ totalCount }} 条
          </span>
          <el-button-group class="nav-btn-group">
            <el-button
              size="small"
              :icon="ArrowUp"
              :disabled="!canPrev || loading"
              title="上一条 (快捷键 ↑)"
              @click="handlePrev"
            >
              上一条
            </el-button>
            <el-button
              size="small"
              :icon="ArrowDown"
              :disabled="!canNext || loading"
              title="下一条 (快捷键 ↓)"
              @click="handleNext"
            >
              下一条
            </el-button>
          </el-button-group>
        </div>
        <button
          type="button"
          class="drawer-close-btn"
          aria-label="关闭抽屉"
          title="关闭"
          @click="visible = false"
        >
          ✕
        </button>
      </div>
    </template>

    <!-- 抽屉主体工作区 -->
    <div v-loading="loading" class="drawer-content-container">
      <template v-if="detail">
        <!-- 第一层：顶部核心摘要条（Summary Banner） -->
        <header class="summary-banner">
          <div class="banner-headline">
            <h2 class="buyer-title" :title="detail.payload.buyer">{{ detail.payload.buyer }}</h2>
            <a
              :href="detail.payload.canonicalUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="original-btn"
              :title="hasAcquisitionOriginalLink(detail.payload) ? '在新标签页中打开原文' : '在新标签页中打开待核来源'"
            >
              {{ hasAcquisitionOriginalLink(detail.payload) ? '查看原文' : '查看来源（待核）' }}
              <el-icon><TopRight /></el-icon>
            </a>
          </div>

          <p class="project-subtitle" :title="detail.payload.title">
            {{ detail.payload.title }}
          </p>

          <div class="banner-meta-grid">
            <div class="meta-item">
              <span class="meta-label">公告阶段</span>
              <span class="stage-capsule" :class="`stage-${stageMeta(detail.payload).theme}`">
                <span class="stage-dot" />
                <span class="stage-text">{{ stageMeta(detail.payload).label }}</span>
              </span>
            </div>
            <div class="meta-item">
              <span class="meta-label">所属地区</span>
              <span class="meta-value">{{ regionLabel(detail.payload) }}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">预算规模</span>
              <strong class="meta-value budget-highlight">
                {{ formatBudgetAmount(detail.payload) || '待核' }}
              </strong>
            </div>
            <div class="meta-item">
              <span class="meta-label">截止时间</span>
              <span class="meta-value">
                {{ fact(detail.payload, 'deadline') || '未公布/不适用' }}
              </span>
            </div>
            <div class="meta-item">
              <span class="meta-label">编号</span>
              <span class="meta-value code-font">{{ detail.payload.projectNo?.trim() || '-' }}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">发布时间</span>
              <span class="meta-value">{{ fact(detail.payload, 'publishedAt') || '-' }}</span>
            </div>
          </div>

          <details
            v-if="sourceTitles.length || detail.payload.projectNo?.trim() || detail.payload.lookupQuery || !hasAcquisitionOriginalLink(detail.payload)"
            class="source-lookup-details"
            :open="!hasAcquisitionOriginalLink(detail.payload)"
          >
            <summary class="source-lookup-summary">
              {{ hasAcquisitionOriginalLink(detail.payload) ? '来源定位与回查线索' : '未直达原文 · 怎么回查' }}
            </summary>
            <div class="source-lookup-body" aria-label="怎么回查">
              <div v-if="detail.payload.projectNo?.trim()" class="lookup-row">
                <span class="lookup-key">先搜编号</span>
                <span class="lookup-val code-font">{{ detail.payload.projectNo }}</span>
                <el-button link type="primary" size="small" @click="emit('copyText', detail.payload.projectNo!)">复制编号</el-button>
              </div>
              <div v-for="source in sourceTitles" :key="source.id" class="lookup-row">
                <span class="lookup-key">{{ sourceTitleLabel(source.kind) }}</span>
                <span class="lookup-val">{{ source.sourceTitle }}</span>
                <el-button link type="primary" size="small" @click="emit('copyText', source.sourceTitle!)">复制标题</el-button>
              </div>
              <div v-if="detail.payload.lookupQuery" class="lookup-row">
                <span class="lookup-key">建议搜索词</span>
                <span class="lookup-val">{{ detail.payload.lookupQuery }}</span>
                <el-button link type="primary" size="small" @click="emit('copyText', detail.payload.lookupQuery!)">复制搜索词</el-button>
              </div>
              <p v-if="!sourceTitles.length && !detail.payload.projectNo?.trim() && !detail.payload.lookupQuery" class="muted">
                暂无法定位具体页面。
              </p>
            </div>
          </details>

          <div v-if="detail.knownOrganizations.length" class="known-org-alert">
            <el-icon class="alert-icon"><InfoFilled /></el-icon>
            <span>
              已在客户资料中匹配同名机构：
              <strong v-for="org in detail.knownOrganizations" :key="org.id">
                {{ org.name }}
              </strong>
            </span>
          </div>
        </header>

        <!-- 第二层：中部核心工作区（按“先结论与动作，后客观依据”排序） -->
        <main class="drawer-body-cards">
          <!-- 卡片 1 · 研判与跟进建议（行动优先，左强调边线） -->
          <section v-if="detail.payload.judgment || detail.payload.nextSteps?.length" class="body-card body-card--action">
            <div class="card-title-row">
              <h3>研究判断与跟进建议</h3>
            </div>
            <div v-if="detail.payload.judgment" class="judgment-block">
              <p class="judgment-text">{{ detail.payload.judgment }}</p>
            </div>
            <div v-if="detail.payload.nextSteps?.length" class="nextsteps-block">
              <span class="nextsteps-title">建议下一步动作</span>
              <ol class="nextsteps-list">
                <li v-for="(n, idx) in detail.payload.nextSteps" :key="idx">{{ n }}</li>
              </ol>
            </div>
          </section>

          <!-- 卡片 2 · 设备需求与核心参数对比 -->
          <section class="body-card instrument-section">
            <div class="card-title-row">
              <div class="card-title-group">
                <h3>设备需求与核心参数</h3>
              </div>
              <span v-if="detail.payload.demands.length" class="card-count-badge">
                {{ detail.payload.demands.length }} 项需求
              </span>
            </div>

            <!-- 需求清单（去卡片嵌套，使用分隔列表） -->
            <div v-if="detail.payload.demands.length" class="instrument-card-list">
              <article
                v-for="d in detail.payload.demands"
                :key="`${d.group}:${d.name}`"
                class="instrument-card"
              >
                <div class="instrument-header">
                  <div class="instrument-name-wrap">
                    <strong class="instrument-name">{{ d.name }}</strong>
                  </div>
                  <div class="instrument-badge-group">
                    <span class="instrument-group-pill">{{ d.group }}</span>
                    <span
                      v-if="detail.payload.productFit === 'core_match'"
                      class="fit-badge fit-core"
                      title="核心主力品匹配"
                    >
                      核心匹配
                    </span>
                  </div>
                </div>
                <div v-if="d.basis" class="instrument-basis-box">
                  <span class="basis-prefix">依据：</span>
                  <span class="basis-text">{{ d.basis }}</span>
                </div>
              </article>
            </div>

            <!-- 核心规格摘要 -->
            <div v-if="detail.payload.keySpecs" class="specs-box">
              <span class="specs-title">规格参数摘要</span>
              <p class="specs-text">{{ detail.payload.keySpecs.text }}</p>
              <small class="muted">出处：证据 {{ detail.payload.keySpecs.evidenceIds.join('、') }}</small>
            </div>

            <!-- 结构化事实参数表（双列对齐键值对网格） -->
            <dl v-if="detail.payload.facts.length" class="facts-definition-grid">
              <div
                v-for="f in detail.payload.facts"
                :key="f.field"
                class="fact-def-row"
              >
                <dt class="fact-def-key">{{ fieldLabel(f.field) }}</dt>
                <dd class="fact-def-val">
                  <span>{{ f.field === 'stage' ? stageMeta(detail.payload).label : f.value }}</span>
                  <span class="fact-def-evidence">证据 {{ f.evidenceIds.join('、') }}</span>
                </dd>
              </div>
            </dl>
          </section>

          <!-- 卡片 3 · 采购联系人列表 -->
          <section class="body-card">
            <div class="card-title-row">
              <h3>采购与业务联系人</h3>
              <span v-if="detail.payload.contacts?.length" class="card-count-badge">
                {{ detail.payload.contacts.length }} 位
              </span>
            </div>

            <div v-if="detail.payload.contacts?.length" class="contact-grid">
              <article
                v-for="(c, i) in detail.payload.contacts"
                :key="i"
                class="contact-card"
              >
                <div class="contact-head">
                  <span class="contact-role-tag">{{ contactRoles[c.role] || c.role }}</span>
                  <strong class="contact-org" :title="c.organization">{{ c.organization }}</strong>
                </div>
                <div v-if="c.name || c.department" class="contact-person">
                  <span v-if="c.name" class="person-name">{{ c.name }}</span>
                  <span v-if="c.department" class="person-dept">{{ c.department }}</span>
                </div>
                <div class="contact-channels">
                  <p v-if="c.phone" class="channel-line">
                    <span class="channel-label">电话</span>
                    <span class="channel-val code-font">{{ c.phone }}</span>
                  </p>
                  <p v-if="c.email" class="channel-line">
                    <span class="channel-label">邮箱</span>
                    <span class="channel-val code-font">{{ c.email }}</span>
                  </p>
                </div>
                <div class="contact-evidence-foot">
                  <small class="muted">出处：证据 {{ c.evidenceIds.join('、') }}</small>
                </div>
              </article>
            </div>
            <p v-else class="empty-hint">暂无公开联系人与电话</p>
          </section>

          <!-- 卡片 4 · 中标供应商与渠道信息 -->
          <section v-if="detail.payload.suppliers?.length" class="body-card">
            <div class="card-title-row">
              <h3>中标供应商与渠道合作</h3>
              <span class="card-count-badge">{{ detail.payload.suppliers.length }} 家单位</span>
            </div>

            <div class="supplier-list">
              <article
                v-for="(s, i) in detail.payload.suppliers"
                :key="i"
                class="supplier-card"
              >
                <div class="supplier-head">
                  <span class="supplier-role-tag">{{ supplierRoles[s.role] || s.role }}</span>
                  <strong class="supplier-name">{{ s.name }}</strong>
                </div>
                <p v-if="s.scope" class="supplier-scope">
                  <span class="muted">供货范围：</span>{{ s.scope }}
                </p>
                <div class="supplier-amount-row">
                  <span v-if="s.awardAmount" class="award-amount">
                    成交总额：<strong>{{ s.awardAmount }}</strong>
                  </span>
                  <span v-if="s.unitPrice" class="unit-price">
                    设备单价：<strong>{{ s.unitPrice }}</strong>
                  </span>
                </div>
                <div class="supplier-evidence-foot">
                  <small class="muted">出处：证据 {{ s.evidenceIds.join('、') }}</small>
                </div>
              </article>
            </div>
          </section>
        </main>

        <!-- 第三层：底部溯源折叠区（默认折叠，按需展开） -->
        <footer class="drawer-trace-footer">
          <el-collapse v-model="activeCollapse" class="trace-collapse">
            <!-- 待核事项 -->
            <el-collapse-item name="unknowns">
              <template #title>
                <span class="collapse-title">
                  待核与未知事项
                  <span v-if="detail.payload.unknowns?.length" class="count-tag">
                    ({{ detail.payload.unknowns.length }})
                  </span>
                </span>
              </template>
              <ul v-if="detail.payload.unknowns?.length" class="unknown-list">
                <li v-for="(u, idx) in detail.payload.unknowns" :key="idx">{{ u }}</li>
              </ul>
              <p v-else class="muted">无未决待核事项。</p>
            </el-collapse-item>

            <!-- 来源证据链 -->
            <el-collapse-item name="evidence">
              <template #title>
                <span class="collapse-title">
                  来源证据链
                  <span v-if="detail.payload.evidence?.length" class="count-tag">
                    ({{ detail.payload.evidence.length }})
                  </span>
                </span>
              </template>
              <ol class="evidence-list">
                <li
                  v-for="e in detail.payload.evidence"
                  :key="`${e.traceId}-${e.id}`"
                  class="evidence-item"
                >
                  <a
                    :href="e.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="evidence-url"
                  >
                    证据 {{ e.id }} · {{ e.location || '网页正文' }}
                  </a>
                  <p v-if="e.sourceTitle" class="evidence-summary">
                    {{ sourceTitleLabel(e.kind) }}：{{ e.sourceTitle }}
                  </p>
                  <p class="evidence-summary">{{ e.summary }}</p>
                  <div class="evidence-meta">
                    <span class="evidence-kind">{{ e.kind }}</span>
                    <span class="evidence-status">
                      {{ e.tablesRead ? '已读取具体表格' : '表格/选项未核' }}
                    </span>
                    <span class="evidence-trace code-font">轨迹 {{ e.traceId }}</span>
                  </div>
                </li>
              </ol>
            </el-collapse-item>

            <!-- 变更历史时间轴（彻底废除 <pre> 裸 JSON） -->
            <el-collapse-item name="history">
              <template #title>
                <span class="collapse-title">
                  变更历史时间轴
                  <span v-if="detail.history?.length" class="count-tag">
                    ({{ detail.history.length }})
                  </span>
                </span>
              </template>

              <div v-if="detail.history?.length" class="timeline-container">
                <el-timeline>
                  <el-timeline-item
                    v-for="(h, idx) in detail.history"
                    :key="h.id"
                    :type="changeKindInfo(h.changeKind).tone === 'success' ? 'success' : changeKindInfo(h.changeKind).tone === 'warning' ? 'warning' : 'primary'"
                    :timestamp="when(h.createdAt)"
                    placement="top"
                  >
                    <div class="timeline-node-card">
                      <div class="node-head">
                        <el-tag
                          size="small"
                          :type="changeKindInfo(h.changeKind).tone"
                          effect="light"
                        >
                          {{ changeKindInfo(h.changeKind).label }}
                        </el-tag>
                        <span class="node-round code-font">研究批次 #{{ h.runId }} · 线索 #{{ h.candidateId }}</span>
                      </div>

                      <p>{{ h.payload.title }}</p>
                      <a :href="h.payload.canonicalUrl" target="_blank" rel="noopener noreferrer">
                        {{ hasAcquisitionOriginalLink(h.payload) ? '查看当时原文' : '查看当时来源（待核）' }}
                      </a>
                      <ul v-if="h.payload.facts.length">
                        <li v-for="fact in h.payload.facts" :key="fact.field">
                          {{ fieldLabel(fact.field) }} · {{ fact.field === 'stage' ? (stageNames[fact.value] ?? fact.value) : fact.value }}
                        </li>
                      </ul>
                      <details v-if="h.payload.evidence.length">
                        <summary>当时的证据（{{ h.payload.evidence.length }}）</summary>
                        <ul>
                          <li v-for="item in h.payload.evidence" :key="item.id">
                            <a :href="item.url" target="_blank" rel="noopener noreferrer">{{ item.location }}</a>
                            <p>{{ item.summary }}</p>
                          </li>
                        </ul>
                      </details>
                      <p v-if="h.payload.judgment" class="node-judgment">
                        {{ h.payload.judgment }}
                      </p>

                      <!-- 与前序记录比较产生的 diff -->
                      <div
                        v-if="idx < detail.history.length - 1 && getFactDiff(h.payload.facts, detail.history[idx + 1]?.payload.facts).length"
                        class="node-diff-box"
                      >
                        <span class="diff-title">事实变动：</span>
                        <div
                          v-for="d in getFactDiff(h.payload.facts, detail.history[idx + 1]?.payload.facts)"
                          :key="d.field"
                          class="diff-item"
                        >
                          <span class="diff-field">{{ d.label }}：</span>
                          <span class="diff-old">{{ d.oldValue }}</span>
                          <span class="diff-arrow">→</span>
                          <span class="diff-new">{{ d.newValue }}</span>
                        </div>
                      </div>
                    </div>
                  </el-timeline-item>
                </el-timeline>
              </div>
              <p v-else class="muted">暂无历史变更记录。</p>
            </el-collapse-item>
          </el-collapse>
        </footer>
      </template>
    </div>
  </el-drawer>
</template>

<style scoped>
.acquisition-detail-drawer :deep(.el-drawer__header) {
  margin-bottom: 0;
  padding: 12px 16px;
  border-bottom: 1px solid var(--rd-line, #e2e8f0);
}

.acquisition-detail-drawer :deep(.el-drawer__body) {
  padding: 0;
  background: var(--rd-paper, #f8fafc);
  overflow-y: auto;
}

/* 顶部控制栏 */
.drawer-header-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.pager-controls {
  display: flex;
  align-items: center;
  gap: 12px;
}

.index-indicator {
  font-size: 13px;
  color: var(--rd-muted, #64748b);
  user-select: none;
}

.index-indicator strong {
  color: var(--rd-ink, #132035);
  font-weight: 600;
}

.drawer-close-btn {
  border: 0;
  background: transparent;
  color: var(--rd-muted, #64748b);
  font-size: 16px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 4px;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.drawer-close-btn:focus-visible,
.original-btn:focus-visible,
.source-lookup-summary:focus-visible {
  outline: 2px solid var(--rd-accent, #1468dc);
  outline-offset: 2px;
}

.drawer-close-btn:hover {
  background: var(--rd-line, #e2e8f0);
  color: var(--rd-ink, #132035);
}

/* 主内容容器 */
.drawer-content-container {
  min-height: 100%;
  padding-bottom: 40px;
}

/* 第一层：顶部摘要 Banner */
.summary-banner {
  background: var(--rd-paper-raised, #ffffff);
  padding: 20px 24px 16px;
  border-bottom: 1px solid var(--rd-line, #e2e8f0);
}

.banner-headline {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.buyer-title {
  font-size: 18px;
  font-weight: 700;
  color: var(--rd-ink, #132035);
  margin: 0;
  line-height: 1.4;
  overflow-wrap: break-word;
  word-break: normal;
  line-break: strict;
}

.original-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-weight: 500;
  color: var(--rd-accent, #1468dc);
  text-decoration: none;
  white-space: nowrap;
  padding: 4px 8px;
  border-radius: 4px;
  background: var(--rd-accent-soft, #eff6ff);
  transition: background 0.15s ease;
}

.original-btn:hover {
  background: color-mix(in srgb, var(--rd-accent, #1468dc) 18%, transparent);
}

.project-subtitle {
  font-size: 13px;
  color: var(--rd-ink-soft, #46556d);
  margin: 8px 0 14px;
  line-height: 1.5;
  overflow-wrap: break-word;
  word-break: normal;
  line-break: strict;
}

.source-lookup-details {
  margin-top: 12px;
  border: 1px solid var(--rd-line, #e2e8f0);
  border-radius: var(--rd-radius, 6px);
  background: var(--rd-surface-subtle, #f7f9fc);
  padding: 8px 12px;
  font-size: 12px;
  line-height: 1.5;
}

.source-lookup-summary {
  cursor: pointer;
  font-weight: 600;
  color: var(--rd-ink-soft, #46556d);
  user-select: none;
}

.source-lookup-body {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--rd-line, #e2e8f0);
  overflow-wrap: anywhere;
}

.lookup-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr) auto;
  align-items: start;
  gap: 8px;
  margin-top: 4px;
}

.lookup-key {
  color: var(--rd-muted, #64748b);
}

.lookup-val {
  color: var(--rd-ink, #132035);
}

.banner-meta-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px 16px;
  background: var(--rd-paper, #f8fafc);
  padding: 12px 16px;
  border-radius: 6px;
  border: 1px solid var(--rd-line, #e2e8f0);
}

.meta-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.meta-label {
  font-size: 11px;
  color: var(--rd-muted, #64748b);
}

.meta-value {
  font-size: 13px;
  color: var(--rd-ink, #132035);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.budget-highlight {
  color: var(--rd-accent, #1468dc);
  font-size: 14px;
  font-weight: 700;
}

.known-org-alert {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding: 8px 12px;
  background: #fefce8;
  border: 1px solid #fef08a;
  border-radius: 4px;
  font-size: 12px;
  color: #854d0e;
}

.alert-icon {
  font-size: 14px;
  color: #ca8a04;
  flex-shrink: 0;
}

/* 第二层：卡片流 */
.drawer-body-cards {
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.body-card {
  background: var(--rd-paper-raised, #ffffff);
  border: 1px solid var(--rd-line, #e2e8f0);
  border-radius: 8px;
  padding: 16px;
}

.body-card--action {
  border-left: 3px solid var(--rd-accent, #1468dc);
  background: color-mix(in srgb, var(--rd-accent, #1468dc) 2%, var(--rd-paper-raised, #ffffff));
}

.card-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.card-title-row h3 {
  font-size: 15px;
  font-weight: 600;
  color: var(--rd-ink, #132035);
  margin: 0;
}

.card-count-badge {
  font-size: 11px;
  color: var(--rd-muted, #64748b);
  background: var(--rd-paper, #f8fafc);
  padding: 2px 6px;
  border-radius: 10px;
  border: 1px solid var(--rd-line, #e2e8f0);
}

/* 状态胶囊徽章（Soft Semantic Capsule）- 替代生硬旧框 */
.stage-capsule {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  border: 1px solid transparent;
  transition: background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease;
}

.stage-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.stage-capsule.stage-open {
  background: #ecfdf5;
  color: #047857;
  border-color: #a7f3d0;
}
.stage-capsule.stage-open .stage-dot {
  background: #10b981;
  box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.2);
}

.stage-capsule.stage-result {
  background: #eff6ff;
  color: #1d4ed8;
  border-color: #bfdbfe;
}
.stage-capsule.stage-result .stage-dot {
  background: #3b82f6;
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2);
}

.stage-capsule.stage-intention {
  background: #fffbeb;
  color: #b45309;
  border-color: #fde68a;
}
.stage-capsule.stage-intention .stage-dot {
  background: #f59e0b;
  box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.2);
}

.stage-capsule.stage-early {
  background: #faf5ff;
  color: #6b21a8;
  border-color: #e9d5ff;
}
.stage-capsule.stage-early .stage-dot {
  background: #a855f7;
  box-shadow: 0 0 0 2px rgba(168, 85, 247, 0.2);
}

.stage-capsule.stage-failed {
  background: color-mix(in srgb, var(--rd-alert, #f53f3f) 10%, #fff);
  color: var(--rd-danger-ink, #c01b1b);
  border-color: color-mix(in srgb, var(--rd-alert, #f53f3f) 30%, #fff);
}
.stage-capsule.stage-failed .stage-dot {
  background: var(--rd-alert, #f53f3f);
}

.stage-capsule.stage-muted {
  background: #f8fafc;
  color: #475569;
  border-color: #e2e8f0;
}
.stage-capsule.stage-muted .stage-dot {
  background: #94a3b8;
}

/* 专业科研仪器卡片体系 (Instrument Feature Card) */
.card-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.section-icon {
  font-size: 16px;
}

.instrument-card-list {
  display: flex;
  flex-direction: column;
  margin-bottom: 12px;
}

.instrument-card {
  padding: 10px 0;
  border-bottom: 1px solid var(--rd-line, #e2e8f0);
}

.instrument-card:first-child {
  padding-top: 2px;
}

.instrument-card:last-child {
  border-bottom: 0;
  padding-bottom: 2px;
}

.instrument-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.instrument-name-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.instrument-icon {
  color: var(--rd-accent, #1468dc);
  font-size: 14px;
  opacity: 0.85;
}

.instrument-name {
  font-size: 14px;
  font-weight: 700;
  color: #0f172a;
  letter-spacing: -0.01em;
}

.instrument-badge-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.instrument-group-pill {
  font-size: 11px;
  font-weight: 500;
  color: #1e40af;
  background: #eff6ff;
  border: 1px solid #dbeafe;
  padding: 2px 8px;
  border-radius: 9999px;
  white-space: nowrap;
}

.fit-badge.fit-core {
  font-size: 10px;
  font-weight: 600;
  color: #047857;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  padding: 2px 6px;
  border-radius: 4px;
}

.instrument-basis-box {
  margin-top: 8px;
  background: #f8fafc;
  border-radius: 6px;
  padding: 8px 10px;
  border: 1px dashed #e2e8f0;
  font-size: 12px;
  line-height: 1.5;
  color: #334155;
}

.basis-prefix {
  font-weight: 600;
  color: #64748b;
  margin-right: 4px;
}

.basis-text {
  color: #1e293b;
}

/* 结构化事实：双列对齐键值对网格 */
.facts-definition-grid {
  margin: 12px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--rd-line, #e2e8f0);
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 20px;
}

.fact-def-row {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
  line-height: 1.45;
}

.fact-def-key {
  color: var(--rd-muted, #64748b);
  font-weight: 500;
}

.fact-def-val {
  margin: 0;
  color: var(--rd-ink, #132035);
  font-weight: 500;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.fact-def-evidence {
  color: var(--rd-muted, #64748b);
  font-size: 11px;
  font-weight: 400;
  white-space: nowrap;
  flex-shrink: 0;
}

.specs-box {
  background: #fdfdfd;
  border-left: 3px solid var(--rd-accent, #1468dc);
  padding: 8px 12px;
  margin: 8px 0;
  border-radius: 0 4px 4px 0;
}

.specs-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--rd-muted, #64748b);
  text-transform: uppercase;
  display: block;
  margin-bottom: 4px;
}

.specs-text {
  font-size: 13px;
  line-height: 1.5;
  color: var(--rd-ink, #132035);
  margin: 0 0 4px;
  overflow-wrap: break-word;
  word-break: normal;
  line-break: strict;
  text-wrap: pretty;
}



/* 联系人格栅 */
.contact-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.contact-card {
  background: var(--rd-surface-subtle, #f7f9fc);
  border-radius: 6px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.contact-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.contact-role-tag {
  font-size: 11px;
  background: #f1f5f9;
  color: #475569;
  padding: 1px 5px;
  border-radius: 4px;
  white-space: nowrap;
}

.contact-org {
  font-size: 13px;
  color: var(--rd-ink, #132035);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.contact-person {
  display: flex;
  gap: 8px;
  font-size: 12px;
}

.person-name {
  font-weight: 600;
  color: var(--rd-ink, #132035);
}

.person-dept {
  color: var(--rd-muted, #64748b);
}

.contact-channels {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 2px;
}

.channel-line {
  margin: 0;
  font-size: 12px;
  display: flex;
  gap: 8px;
}

.channel-label {
  color: var(--rd-muted, #64748b);
  width: 32px;
  flex-shrink: 0;
}

.channel-val {
  color: var(--rd-ink, #132035);
}

.contact-evidence-foot {
  margin-top: 4px;
}

/* 供应商列表 */
.supplier-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.supplier-card {
  background: var(--rd-surface-subtle, #f7f9fc);
  border-radius: 6px;
  padding: 10px 12px;
}

.supplier-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.supplier-role-tag {
  font-size: 11px;
  background: #fef3c7;
  color: #92400e;
  padding: 1px 6px;
  border-radius: 4px;
}

.supplier-name {
  font-size: 13px;
  color: var(--rd-ink, #132035);
}

.supplier-scope {
  font-size: 12px;
  color: var(--rd-ink, #132035);
  margin: 4px 0;
}

.supplier-amount-row {
  display: flex;
  gap: 16px;
  font-size: 12px;
  margin-top: 4px;
}

.award-amount strong,
.unit-price strong {
  color: var(--rd-accent, #1468dc);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.supplier-evidence-foot {
  margin-top: 4px;
}

/* 研判说明 */
.judgment-block {
  background: var(--rd-paper, #f8fafc);
  border-radius: 6px;
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--rd-ink, #132035);
  overflow-wrap: break-word;
  word-break: normal;
  line-break: strict;
  text-wrap: pretty;
}

.judgment-text {
  margin: 0;
}

.nextsteps-block {
  margin-top: 12px;
}

.nextsteps-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--rd-muted, #64748b);
  display: block;
  margin-bottom: 6px;
}

.nextsteps-list {
  margin: 0;
  padding-left: 20px;
  font-size: 13px;
  color: var(--rd-ink, #132035);
}

.nextsteps-list li {
  margin-bottom: 4px;
}

/* 第三层：底部折叠溯源 */
.drawer-trace-footer {
  padding: 0 20px 24px;
}

.trace-collapse :deep(.el-collapse-item__header) {
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink, #132035);
  background: transparent;
}

.trace-collapse :deep(.el-collapse-item__content) {
  padding-bottom: 12px;
}

.collapse-title {
  display: flex;
  align-items: center;
  gap: 4px;
}

.count-tag {
  color: var(--rd-muted, #64748b);
  font-weight: normal;
}

.unknown-list,
.evidence-list {
  margin: 0;
  padding-left: 20px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--rd-ink, #132035);
}

.evidence-list {
  list-style-type: decimal;
}

.evidence-item {
  margin-bottom: 8px;
}

.evidence-url {
  font-weight: 500;
  color: var(--rd-accent, #1468dc);
  text-decoration: underline;
  overflow-wrap: break-word;
}

.evidence-summary {
  margin: 2px 0;
  color: var(--rd-muted, #64748b);
}

.evidence-meta {
  display: flex;
  gap: 10px;
  font-size: 11px;
  color: var(--rd-muted, #64748b);
}

/* 变更历史时间轴卡片 */
.timeline-container {
  padding-top: 8px;
}

.timeline-node-card {
  background: var(--rd-paper-raised, #ffffff);
  border: 1px solid var(--rd-line, #e2e8f0);
  border-radius: 6px;
  padding: 10px 12px;
}

.node-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.node-round {
  font-size: 11px;
  color: var(--rd-muted, #64748b);
}

.node-judgment {
  margin: 0;
  font-size: 12px;
  color: var(--rd-ink, #132035);
  line-height: 1.5;
  overflow-wrap: break-word;
  word-break: normal;
  line-break: strict;
  text-wrap: pretty;
}

.node-diff-box {
  margin-top: 8px;
  padding: 6px 8px;
  background: var(--rd-paper, #f8fafc);
  border-radius: 4px;
  font-size: 11px;
}

.diff-title {
  color: var(--rd-muted, #64748b);
  font-weight: 600;
  display: block;
  margin-bottom: 4px;
}

.diff-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--rd-mono, monospace);
}

.diff-field {
  color: var(--rd-muted, #64748b);
}

.diff-old {
  color: #b91c1c;
  text-decoration: line-through;
}

.diff-arrow {
  color: var(--rd-muted, #64748b);
}

.diff-new {
  color: #15803d;
  font-weight: 600;
}

.empty-hint {
  font-size: 13px;
  color: var(--rd-muted, #64748b);
  margin: 4px 0;
}

.code-font {
  font-family: var(--rd-mono, monospace);
}

.muted {
  color: var(--rd-muted, #64748b);
}
</style>
