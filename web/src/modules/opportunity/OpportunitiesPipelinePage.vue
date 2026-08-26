<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { OPPORTUNITY_STAGES, OPPORTUNITY_STAGE_LABELS, OPPORTUNITY_HEALTH_LABELS, OPPORTUNITY_LOST_REASON_LABELS, parseLabeledValue } from '@ruiding/shared';
import {
  changeStage,
  createOpp,
  holdOpp,
  loseOpp,
  pipeline,
  winOpp,
  type PipelineCardDto,
  type PipelineResult,
} from '../../api/opportunity';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('opportunity'));

const stages = ref<PipelineResult['stages']>([]);
const loading = ref(false);
const errorMessage = ref('');
const draggingId = ref<number | null>(null);
const createOpen = ref(false);
const createForm = ref({ title: '', organizationUnitId: '', procurementNeedId: '', source: 'outbound' });

async function onCreate() {
  try {
    await createOpp({
      title: createForm.value.title || undefined,
      organizationUnitId: createForm.value.organizationUnitId
        ? Number(createForm.value.organizationUnitId)
        : undefined,
      procurementNeedId: createForm.value.procurementNeedId
        ? Number(createForm.value.procurementNeedId)
        : null,
      source: createForm.value.source || undefined,
    });
    createOpen.value = false;
    createForm.value = { title: '', organizationUnitId: '', procurementNeedId: '', source: 'outbound' };
    ElMessage.success('商机已创建');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '创建失败');
  }
}

const STAGE_LABELS = OPPORTUNITY_STAGE_LABELS;
const HEALTH_LABELS = OPPORTUNITY_HEALTH_LABELS;

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await pipeline(10);
    stages.value = data.stages;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载商机看板';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch(() => route.query, load);

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
}

function cardStage(stage: string): PipelineCardDto[] {
  return stages.value.find((item) => item.stage === stage)?.cards ?? [];
}

function onDragStart(card: PipelineCardDto) {
  draggingId.value = card.id;
}

async function onDropTo(stage: string) {
  if (!canEdit.value || draggingId.value === null) return;
  const card = stages.value.flatMap((item) => item.cards).find((item) => item.id === draggingId.value);
  draggingId.value = null;
  if (!card || card.stage === stage) return;
  await moveCard(card, stage);
}

/** Keyboard/menu path shares the same service call as drag-and-drop. */
async function moveCard(card: PipelineCardDto, targetStage: string) {
  try {
    await changeStage(card.id, { toStage: targetStage, rowVersion: await rowVersionOf(card.id) });
    ElMessage.success('阶段已更新');
    await load();
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 422 && error.envelope.error.fields?.reason) {
      const { value } = await ElMessageBox.prompt('退回或跨两级以上必须填写原因：', '换阶段', {
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        inputPattern: /.+/,
        inputErrorMessage: '必须填写原因',
      });
      try {
        await changeStage(card.id, { toStage: targetStage, rowVersion: await rowVersionOf(card.id), reason: value });
        ElMessage.success('阶段已更新');
      } catch (retryError) {
        ElMessage.error(retryError instanceof ApiClientError ? retryError.envelope.error.message : '换阶段失败');
      }
    } else {
      ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '换阶段失败');
    }
    await load();
  }
}

async function rowVersionOf(id: number): Promise<number> {
  const { getOpp } = await import('../../api/opportunity');
  const detail = await getOpp(id);
  return detail.rowVersion;
}

async function onWin(card: PipelineCardDto) {
  try {
    const { value } = await ElMessageBox.prompt('成交日期（YYYY-MM-DD）：', '标记成交', {
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      inputPattern: /^\d{4}-\d{2}-\d{2}$/,
      inputErrorMessage: '日期格式 YYYY-MM-DD',
    });
    await winOpp(card.id, value, await rowVersionOf(card.id));
    ElMessage.success('已标记成交');
    await load();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
    }
  }
}

async function onLose(card: PipelineCardDto) {
  try {
    const { value } = await ElMessageBox.prompt(
      `失败日期（年-月-日，可空）与失败原因（${Object.values(OPPORTUNITY_LOST_REASON_LABELS).join(' / ')}，可空），用逗号分隔：`,
      '标记失败',
      { confirmButtonText: '确定', cancelButtonText: '取消' },
    );
    const [datePart = '', reasonPart = ''] = value.split(',').map((part: string) => part.trim());
    const lostReason = parseLabeledValue(OPPORTUNITY_LOST_REASON_LABELS, reasonPart) ?? 'other';
    const lostDate = datePart || new Date().toISOString().slice(0, 10);
    await loseOpp(card.id, { lostDate, lostReason, rowVersion: await rowVersionOf(card.id) });
    ElMessage.success('已标记失败');
    await load();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
    }
  }
}

async function onHold(card: PipelineCardDto) {
  try {
    const { value } = await ElMessageBox.prompt('暂停原因：', '暂停商机', {
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写原因',
    });
    await holdOpp(card.id, { holdReason: value, rowVersion: await rowVersionOf(card.id) });
    ElMessage.success('已暂停');
    await load();
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
    }
  }
}
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>商机看板</span>
        <div>
          <el-button v-if="canEdit" type="primary" @click="createOpen = true">新建商机</el-button>
          <el-button @click="router.push('/opportunities')">列表视图</el-button>
        </div>
      </div>
    </template>
    <el-dialog v-model="createOpen" title="新建商机" width="480px">
      <el-form label-position="top">
        <el-form-item label="标题"><el-input v-model="createForm.title" data-testid="opp-title" /></el-form-item>
        <el-form-item label="所属机构编号"><el-input v-model="createForm.organizationUnitId" data-testid="opp-org" /></el-form-item>
        <el-form-item label="关联采购需求编号"><el-input v-model="createForm.procurementNeedId" data-testid="opp-need" placeholder="可空（潜在线索阶段可不填）" /></el-form-item>
        <el-form-item label="来源">
          <el-select v-model="createForm.source">
            <el-option label="展会" value="exhibition" />
            <el-option label="转介绍" value="referral" />
            <el-option label="主动开发" value="outbound" />
            <el-option label="老客户" value="existing_customer" />
            <el-option label="官网" value="website" />
            <el-option label="其他" value="other" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="6" animated />
    <div v-else class="board" role="list">
      <div
        v-for="stageKey in OPPORTUNITY_STAGES"
        :key="stageKey"
        class="column"
        role="listitem"
        @dragover.prevent
        @drop.prevent="onDropTo(stageKey)"
      >
        <div class="column-header">
          <strong>{{ STAGE_LABELS[stageKey] }}</strong>
          <span class="summary">{{ yuan(stages.find((s) => s.stage === stageKey)?.amountCents ?? 0) }}元 / {{ stages.find((s) => s.stage === stageKey)?.count ?? 0 }}个</span>
        </div>
        <div
          v-for="card in cardStage(stageKey)"
          :key="card.id"
          class="card"
          draggable="true"
          @click="router.push(`/opportunities/${card.id}`)"
          @dragstart="onDragStart(card)"
        >
          <div class="card-title">{{ card.title }}</div>
          <div class="card-row">金额：{{ yuan(card.amountCents) }} 元（{{ card.winProbability }}%）</div>
          <div class="card-row">预计：{{ card.expectedCloseDate ?? '未知' }}</div>
          <div class="card-row">
            推进情况：<el-tag :type="card.health === 'healthy' ? 'success' : card.health === 'attention' ? 'warning' : 'danger'" size="small">
              {{ HEALTH_LABELS[card.health] ?? card.health }}
            </el-tag>
            <span v-if="card.missingNextAction" class="warn">缺下一步</span>
          </div>
          <div v-if="canEdit" class="card-actions" @click.stop>
            <el-dropdown trigger="click" size="small">
              <el-button size="small" link type="primary">换阶段</el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item
                    v-for="target in OPPORTUNITY_STAGES"
                    :key="target"
                    :disabled="target === card.stage"
                    @click="moveCard(card, target)"
                  >
                    {{ STAGE_LABELS[target] }}
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <el-button size="small" link type="success" @click="onWin(card)">成交</el-button>
            <el-button size="small" link type="danger" @click="onLose(card)">失败</el-button>
            <el-button size="small" link type="warning" @click="onHold(card)">暂停</el-button>
          </div>
        </div>
        <div v-if="cardStage(stageKey).length === 0" class="empty-column">空</div>
      </div>
    </div>
  </el-card>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0;
}
.board {
  display: flex;
  gap: 10px;
  overflow-x: auto;
  padding-bottom: 8px;
}
.column {
  min-width: 228px;
  width: 228px;
  flex-shrink: 0;
  background: color-mix(in srgb, var(--rd-paper) 70%, #fff);
  border-radius: var(--rd-radius);
  padding: 10px;
}
.column-header {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 2px solid var(--rd-accent);
}
.summary {
  color: var(--rd-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.card {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  padding: 10px;
  margin-bottom: 8px;
  cursor: pointer;
}
.card:hover {
  border-color: color-mix(in srgb, var(--rd-accent) 40%, var(--rd-line));
}
.card-title {
  font-weight: 600;
  margin-bottom: 6px;
  letter-spacing: -0.02em;
}
.card-row {
  font-size: 12px;
  color: var(--rd-ink-soft);
  display: flex;
  gap: 6px;
  align-items: center;
}
.warn {
  color: var(--rd-watch);
}
.card-actions {
  display: flex;
  gap: 4px;
  margin-top: 6px;
  flex-wrap: wrap;
}
.empty-column {
  text-align: center;
  color: var(--rd-muted);
  font-size: 12px;
  padding: 16px 0;
}
@media (max-width: 800px) {
  .column {
    min-width: 180px;
    width: 180px;
  }
}
</style>
