<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  OPPORTUNITY_STAGES,
  OPPORTUNITY_STAGE_LABELS,
  OPPORTUNITY_HEALTH_LABELS,
  OPPORTUNITY_LOST_REASON_LABELS,
} from '@ruiding/shared';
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
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('opportunity'));

const stages = ref<PipelineResult['stages']>([]);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const draggingId = ref<number | null>(null);
const createOpen = ref(false);
const outcomeOpen = ref(false);
const outcomeSaving = ref(false);
const outcomeMode = ref<'win' | 'lose'>('win');
const outcomeCard = ref<PipelineCardDto | null>(null);
const outcomeDate = ref('');
const outcomeLostReason = ref('other');
const createForm = ref({
  title: '',
  organizationUnitId: '',
  procurementNeedId: '',
  source: 'outbound',
});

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
    createForm.value = {
      title: '',
      organizationUnitId: '',
      procurementNeedId: '',
      source: 'outbound',
    };
    ElMessage.success('商机已创建');
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '创建失败'));
  }
}

const STAGE_LABELS = OPPORTUNITY_STAGE_LABELS;
const HEALTH_LABELS = OPPORTUNITY_HEALTH_LABELS;
const outcomeTitle = computed(() => (outcomeMode.value === 'win' ? '标记成交' : '标记失败'));

function todayInShanghai(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function openOutcome(card: PipelineCardDto, mode: 'win' | 'lose') {
  outcomeCard.value = card;
  outcomeMode.value = mode;
  outcomeDate.value = todayInShanghai();
  outcomeLostReason.value = 'other';
  outcomeOpen.value = true;
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const data = await pipeline(10);
    stages.value = data.stages;
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载商机看板');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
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
  const card = stages.value
    .flatMap((item) => item.cards)
    .find((item) => item.id === draggingId.value);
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
    if (
      error instanceof ApiClientError &&
      error.status === 422 &&
      error.envelope.error.fields?.reason
    ) {
      const { value } = await ElMessageBox.prompt('阶段回退或一次跳过多级时，请填写原因：', '换阶段', {
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        inputPattern: /.+/,
        inputErrorMessage: '必须填写原因',
      });
      try {
        await changeStage(card.id, {
          toStage: targetStage,
          rowVersion: await rowVersionOf(card.id),
          reason: value,
        });
        ElMessage.success('阶段已更新');
      } catch (retryError) {
        ElMessage.error(
          formatApiError(retryError, '换阶段失败'),
        );
      }
    } else {
      ElMessage.error(
        formatApiError(error, '换阶段失败'),
      );
    }
    await load();
  }
}

async function rowVersionOf(id: number): Promise<number> {
  const { getOpp } = await import('../../api/opportunity');
  const detail = await getOpp(id);
  return detail.rowVersion;
}

async function confirmOutcome() {
  const card = outcomeCard.value;
  if (!card || !outcomeDate.value) {
    ElMessage.warning('请选择日期');
    return;
  }
  outcomeSaving.value = true;
  try {
    if (outcomeMode.value === 'win') {
      await winOpp(card.id, outcomeDate.value, await rowVersionOf(card.id));
      ElMessage.success('已标记成交');
    } else {
      await loseOpp(card.id, {
        lostDate: outcomeDate.value,
        lostReason: outcomeLostReason.value,
        rowVersion: await rowVersionOf(card.id),
      });
      ElMessage.success('已标记失败');
    }
    outcomeOpen.value = false;
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  } finally {
    outcomeSaving.value = false;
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
      ElMessage.error(formatApiError(error, '操作失败'));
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
    <el-dialog v-model="createOpen" title="新建商机" width="480px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="标题"
          ><el-input v-model="createForm.title" data-testid="opp-title"
        /></el-form-item>
        <el-form-item label="所属机构编号"
          ><el-input v-model="createForm.organizationUnitId" data-testid="opp-org"
        /></el-form-item>
        <el-form-item label="关联采购需求编号"
          ><el-input
            v-model="createForm.procurementNeedId"
            data-testid="opp-need"
            placeholder="可空（潜在线索阶段可不填）"
        /></el-form-item>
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
    <el-dialog v-model="outcomeOpen" :title="outcomeTitle" width="440px" append-to-body>
      <el-form label-position="top">
        <el-form-item :label="outcomeMode === 'win' ? '成交日期' : '失败日期'">
          <el-date-picker
            v-model="outcomeDate"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            placeholder="选择日期"
            popper-class="rd-date-popper"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item v-if="outcomeMode === 'lose'" label="失败原因">
          <el-select v-model="outcomeLostReason" style="width: 100%">
            <el-option
              v-for="(label, value) in OPPORTUNITY_LOST_REASON_LABELS"
              :key="value"
              :label="label"
              :value="value"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="outcomeOpen = false">取消</el-button>
        <el-button
          :type="outcomeMode === 'win' ? 'success' : 'danger'"
          :loading="outcomeSaving"
          @click="confirmOutcome"
        >
          确定
        </el-button>
      </template>
    </el-dialog>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-empty v-else-if="forbiddenEmpty" description="暂无" />
    <MotionReveal v-else :content-key="loading ? 'loading' : 'board'">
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
            <span class="summary"
              >{{ yuan(stages.find((s) => s.stage === stageKey)?.amountCents ?? 0) }}元 /
              {{ stages.find((s) => s.stage === stageKey)?.count ?? 0 }}个</span
            >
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
            <div class="card-row">金额：{{ yuan(card.amountCents) }} 元</div>
            <div class="card-row">预计：{{ card.expectedCloseDate ?? '未知' }}</div>
            <div class="card-row">
              推进情况：<el-tag
                :type="
                  card.health === 'healthy'
                    ? 'success'
                    : card.health === 'attention'
                      ? 'warning'
                      : 'danger'
                "
                size="small"
              >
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
              <el-button size="small" link type="success" @click="openOutcome(card, 'win')"
                >成交</el-button
              >
              <el-button size="small" link type="danger" @click="openOutcome(card, 'lose')"
                >失败</el-button
              >
              <el-button size="small" link type="warning" @click="onHold(card)">暂停</el-button>
            </div>
          </div>
          <div v-if="cardStage(stageKey).length === 0" class="empty-column">空</div>
        </div>
      </div>
    </MotionReveal>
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
  background: var(--rd-void);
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
