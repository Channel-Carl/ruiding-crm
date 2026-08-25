<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  addCompetitor,
  deleteCompetitor,
  getOpp,
  putProducts,
  putStakeholders,
  reopenOpp,
  resumeOpp,
} from '../../api/opportunity';
import { getTimeline } from '../../api/work';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('opportunity'));

const STAGE_LABELS: Record<string, string> = Object.fromEntries([
  ['lead', '潜在线索'],
  ['need_confirmed', '需求确认'],
  ['project_formed', '项目形成'],
  ['budget_confirmed', '预算确认'],
  ['solution_proposed', '技术方案'],
  ['spec_aligned', '参数锁定'],
  ['procurement', '采购/招标'],
  ['commercial', '商务确认'],
]);

const detail = ref<Awaited<ReturnType<typeof getOpp>> | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const notFound = ref(false);
const timeline = ref<Awaited<ReturnType<typeof getTimeline>>['items']>([]);

const STATUS_LABELS: Record<string, string> = {
  open: '进行中',
  on_hold: '已暂停',
  won: '已成交',
  lost: '已失败',
};

const INFLUENCE_LABELS: Record<string, string> = {
  none: '无',
  discussing: '讨论中',
  partially_adopted: '部分采纳',
  strongly_aligned: '明显有利',
  confirmed: '已确认',
};

const productForm = ref('');
const stakeholderForm = ref('');
const competitorForm = ref({ competitorName: '', productText: '' });
const dirty = computed(
  () =>
    productForm.value.trim() !== '' ||
    stakeholderForm.value.trim() !== '' ||
    competitorForm.value.competitorName.trim() !== '',
);

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  try {
    detail.value = await getOpp(Number(route.params.id));
    const feed = await getTimeline({ entityType: 'opportunity', entityId: detail.value.id, limit: 10 });
    timeline.value = feed.items;
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) {
      notFound.value = true;
    } else {
      errorMessage.value =
        error instanceof ApiClientError ? error.envelope.error.message : '无法加载商机详情';
    }
  } finally {
    loading.value = false;
  }
}

onMounted(load);

onBeforeRouteLeave(async () => {
  if (!dirty.value) return true;
  try {
    await ElMessageBox.confirm('有未保存的修改，确定离开吗？', '未保存更改', {
      confirmButtonText: '离开',
      cancelButtonText: '留下',
      type: 'warning',
    });
    return true;
  } catch {
    return false;
  }
});

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
}

async function run(action: () => Promise<unknown>, successText: string) {
  try {
    await action();
    ElMessage.success(successText);
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

async function prompt(title: string, pattern?: RegExp, message?: string): Promise<string | null> {
  const { value } = await ElMessageBox.prompt(message ?? '请输入：', title, {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    ...(pattern ? { inputPattern: pattern, inputErrorMessage: '格式不正确' } : {}),
  });
  return value;
}

async function onResume() {
  if (!detail.value) return;
  await run(() => resumeOpp(detail.value!.id, detail.value!.rowVersion), '已恢复');
}

async function onReopen() {
  if (!detail.value) return;
  const reason = await prompt('重新开启后续机会', /.+/, '请填写原因：');
  if (reason === null) return;
  await run(() => reopenOpp(detail.value!.id, { rowVersion: detail.value!.rowVersion, reason }), '已创建后续机会');
}

async function onSaveProducts() {
  if (!detail.value) return;
  let items: unknown[] = [];
  try {
    items = productForm.value
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [productId, quantity, price] = line.split(',').map((part) => part.trim());
        return {
          productId: Number(productId),
          quantity: Number(quantity),
          estimatedUnitPriceCents: Math.round(Number(price) * 100),
        };
      });
  } catch {
    ElMessage.error('产品行格式：产品ID,数量,单价（元）');
    return;
  }
  await run(() => putProducts(detail.value!.id, items, detail.value!.rowVersion), '产品方案已保存');
}

async function onSaveStakeholders() {
  if (!detail.value) return;
  const items = stakeholderForm.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [contactId, role] = line.split(',').map((part) => part.trim());
      return { contactId: Number(contactId), roles: [role || 'other'] };
    });
  await run(() => putStakeholders(detail.value!.id, items, detail.value!.rowVersion), '干系人已保存');
}

async function onAddCompetitor() {
  if (!detail.value) return;
  await run(() => addCompetitor(detail.value!.id, competitorForm.value), '竞品已添加');
  competitorForm.value = { competitorName: '', productText: '' };
}

async function onDeleteCompetitor(competitorId: number) {
  if (!detail.value) return;
  await run(() => deleteCompetitor(detail.value!.id, competitorId), '竞品已删除');
}
</script>

<template>
  <el-card v-loading="loading">
    <template #header>
      <div class="header-row">
        <span>商机详情</span>
        <div>
          <el-button v-if="canEdit && detail?.status === 'on_hold'" @click="onResume">恢复</el-button>
          <el-button v-if="canEdit && ['won', 'lost'].includes(detail?.status ?? '')" type="primary" plain @click="onReopen">
            重开后续机会
          </el-button>
          <el-button @click="router.back()">返回</el-button>
        </div>
      </div>
    </template>
    <el-empty v-if="notFound" description="商机不存在或已归档" />
    <el-alert v-else-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <template v-else-if="detail">
      <el-alert
        v-for="(warning, index) in detail.warnings"
        :key="index"
        :title="warning"
        type="warning"
        :closable="false"
        show-icon
      />

      <section class="block">
        <h4>概览</h4>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="标题">{{ detail.title }}</el-descriptions-item>
          <el-descriptions-item label="状态/阶段">{{ STATUS_LABELS[detail.status] ?? detail.status }} / {{ STAGE_LABELS[detail.stage] ?? detail.stage }}</el-descriptions-item>
          <el-descriptions-item label="客户组织">{{ detail.organizationName }}</el-descriptions-item>
          <el-descriptions-item label="关联需求">{{ detail.needTitle ?? '未知' }}</el-descriptions-item>
          <el-descriptions-item label="金额">{{ yuan(detail.amountCents) }} 元</el-descriptions-item>
          <el-descriptions-item label="概率">{{ detail.winProbability }}%</el-descriptions-item>
          <el-descriptions-item label="预计成交">{{ detail.expectedCloseDate ?? '未知' }}</el-descriptions-item>
          <el-descriptions-item label="参数影响">{{ INFLUENCE_LABELS[detail.parameterInfluence] ?? detail.parameterInfluence }}</el-descriptions-item>
          <el-descriptions-item label="当前阻塞">{{ detail.currentBlocker ?? '无' }}</el-descriptions-item>
          <el-descriptions-item label="下一步">
            {{ detail.nextActionSummary ?? '缺失' }}（{{ detail.nextActionDueDate ?? '未知' }}）
          </el-descriptions-item>
          <el-descriptions-item label="健康度/停滞天数">{{ detail.health }} / {{ detail.staleDays }}</el-descriptions-item>
          <el-descriptions-item v-if="detail.wonDate" label="成交日期">{{ detail.wonDate }}</el-descriptions-item>
          <el-descriptions-item v-if="detail.lostDate" label="失败日期/原因">{{ detail.lostDate }} / {{ detail.lostReason }}</el-descriptions-item>
          <el-descriptions-item v-if="detail.holdReason" label="暂停原因">{{ detail.holdReason }}</el-descriptions-item>
        </el-descriptions>
      </section>

      <section class="block">
        <h4>产品方案（合计 {{ yuan(detail.products.reduce((sum, item) => sum + item.quantity * item.estimatedUnitPriceCents, 0)) }} 元）</h4>
        <el-table :data="detail.products" size="small">
          <el-table-column prop="productId" label="产品ID" width="90" />
          <el-table-column prop="quantity" label="数量" width="80" />
          <el-table-column label="单价（元）" width="110">
            <template #default="{ row }">{{ yuan(row.estimatedUnitPriceCents) }}</template>
          </el-table-column>
          <el-table-column prop="solutionRole" label="方案角色" />
        </el-table>
        <template v-if="canEdit && detail.status === 'open'">
          <el-input
            v-model="productForm"
            type="textarea"
            :rows="2"
            placeholder="每行一条：产品ID,数量,单价（元），保存为整体替换"
          />
          <el-button class="mt" size="small" type="primary" @click="onSaveProducts">保存产品方案</el-button>
        </template>
      </section>

      <section class="block">
        <h4>干系人</h4>
        <el-table :data="detail.stakeholders" size="small">
          <el-table-column prop="contactId" label="联系人ID" width="100" />
          <el-table-column prop="role" label="角色" />
          <el-table-column prop="influenceLevel" label="影响度" width="100" />
          <el-table-column prop="attitude" label="态度" width="100" />
        </el-table>
        <template v-if="canEdit">
          <el-input
            v-model="stakeholderForm"
            type="textarea"
            :rows="2"
            placeholder="每行一条：联系人ID,角色，保存为整体替换"
          />
          <el-button class="mt" size="small" type="primary" @click="onSaveStakeholders">保存干系人</el-button>
        </template>
      </section>

      <section class="block">
        <h4>竞品</h4>
        <el-table :data="detail.competitors" size="small">
          <el-table-column prop="competitorName" label="名称" />
          <el-table-column prop="productText" label="产品" />
          <el-table-column prop="status" label="状态" width="100" />
          <el-table-column v-if="canEdit" label="操作" width="90">
            <template #default="{ row }">
              <el-button size="small" link type="danger" @click="onDeleteCompetitor(row.id)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <template v-if="canEdit">
          <div class="mt competitor-form">
            <el-input v-model="competitorForm.competitorName" placeholder="竞品名称" />
            <el-input v-model="competitorForm.productText" placeholder="竞品产品（可空）" />
            <el-button type="primary" @click="onAddCompetitor">添加竞品</el-button>
          </div>
        </template>
      </section>

      <section class="block">
        <h4>阶段历史</h4>
        <el-timeline v-if="timeline.length" class="feed">
          <el-timeline-item
            v-for="event in timeline"
            :key="event.eventId"
            :timestamp="event.occurredAt"
            :type="event.category === 'work' ? 'primary' : undefined"
          >
            {{ event.title }}
          </el-timeline-item>
        </el-timeline>
        <p v-else class="hint">暂无事件。</p>
      </section>

      <section class="block">
        <h4>跟进与待办</h4>
        <p class="hint">完整工作台见「跟进与待办」页；上方时间轴包含最近事件。</p>
      </section>
    </template>
  </el-card>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0;
}
.block {
  margin-top: 16px;
}
.mt {
  margin-top: 8px;
}
.competitor-form {
  display: flex;
  gap: 8px;
}
.hint {
  color: #909399;
  font-size: 12px;
}
</style>
