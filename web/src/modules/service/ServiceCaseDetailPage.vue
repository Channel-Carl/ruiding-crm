<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  cancelServiceCase,
  closeServiceCase,
  createServiceAction,
  getServiceCase,
  listServiceActions,
  resolveServiceCase,
} from '../../api/service-case';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('service'));

const STATUS_LABELS: Record<string, string> = {
  new: '新建',
  diagnosing: '诊断中',
  waiting_customer: '待客户',
  waiting_part: '待配件',
  scheduled: '已预约',
  in_progress: '处理中',
  resolved: '已解决',
  closed: '已关闭',
  cancelled: '已取消',
};

const TYPE_LABELS: Record<string, string> = {
  repair: '维修',
  maintenance: '保养',
  calibration: '校准',
  consumable: '耗材',
  installation: '安装',
  training: '培训',
  inspection: '巡检',
  other: '其他',
};

const ACTION_TYPE_LABELS: Record<string, string> = {
  diagnosis: '诊断',
  communication: '沟通',
  onsite: '现场',
  remote: '远程',
  repair: '维修',
  calibration: '校准',
  training: '培训',
  shipment: '发货',
  note: '备注',
  other: '其他',
};

const detail = ref<Awaited<ReturnType<typeof getServiceCase>> | null>(null);
const actions = ref<Awaited<ReturnType<typeof listServiceActions>>['items']>([]);
const loading = ref(false);
const errorMessage = ref('');
const notFound = ref(false);

const isTerminal = computed(
  () => detail.value?.status === 'closed' || detail.value?.status === 'cancelled',
);

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  try {
    detail.value = await getServiceCase(Number(route.params.id));
    const feed = await listServiceActions(detail.value.id);
    actions.value = feed.items;
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) notFound.value = true;
    else
      errorMessage.value =
        error instanceof ApiClientError ? error.envelope.error.message : '无法加载售后详情';
  } finally {
    loading.value = false;
  }
}

onMounted(load);

async function run(action: () => Promise<unknown>, successText: string) {
  try {
    await action();
    ElMessage.success(successText);
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

async function onResolve() {
  if (!detail.value) return;
  const { value: resolution } = await ElMessageBox.prompt('解决方案', '标记已解决', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    inputType: 'textarea',
  });
  if (resolution === null) return;
  await run(
    () =>
      resolveServiceCase(detail.value!.id, {
        resolution,
        rowVersion: detail.value!.rowVersion,
      }),
    '已标记解决',
  );
}

async function onClose() {
  if (!detail.value) return;
  await ElMessageBox.confirm('确认处理结果、费用和客户确认已补齐？', '结案', {
    confirmButtonText: '确认结案',
    cancelButtonText: '取消',
    type: 'warning',
  });
  await run(
    () => closeServiceCase(detail.value!.id, detail.value!.rowVersion),
    '已结案',
  );
}

async function onCancel() {
  if (!detail.value) return;
  const { value: reason } = await ElMessageBox.prompt('取消原因', '取消事件', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
  });
  if (reason === null) return;
  await run(
    () => cancelServiceCase(detail.value!.id, reason, detail.value!.rowVersion),
    '已取消',
  );
}

async function onAddAction() {
  if (!detail.value) return;
  const { value: description } = await ElMessageBox.prompt('处理说明', '添加处理记录', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    inputType: 'textarea',
  });
  if (description === null) return;
  await run(
    () =>
      createServiceAction(detail.value!.id, {
        actionAt: new Date().toISOString(),
        actionType: 'note',
        description,
      }),
    '已添加处理记录',
  );
}

function yuan(cents: number | null): string {
  if (cents === null) return '—';
  return (cents / 100).toLocaleString();
}
</script>

<template>
  <div>
    <el-button link @click="router.push('/service-cases')">← 返回列表</el-button>
    <el-alert v-if="notFound" title="售后事件不存在" type="warning" :closable="false" show-icon />
    <el-alert v-else-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="8" animated />
    <template v-else-if="detail">
      <el-card>
        <template #header>
          <div class="header-row">
            <span>{{ detail.caseNo }} — {{ detail.subject }}</span>
            <div v-if="canEdit && !isTerminal" class="actions">
              <el-button size="small" @click="onAddAction">添加处理</el-button>
              <el-button
                v-if="detail.status !== 'resolved'"
                size="small"
                type="warning"
                @click="onResolve"
              >
                标记解决
              </el-button>
              <el-button
                v-if="detail.status === 'resolved'"
                size="small"
                type="success"
                @click="onClose"
              >
                结案
              </el-button>
              <el-button size="small" type="danger" @click="onCancel">取消</el-button>
            </div>
          </div>
        </template>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="状态">
            {{ STATUS_LABELS[detail.status] ?? detail.status }}
          </el-descriptions-item>
          <el-descriptions-item label="类型">
            {{ TYPE_LABELS[detail.type] ?? detail.type }}
          </el-descriptions-item>
          <el-descriptions-item label="设备 ID">
            <router-link :to="`/assets/${detail.assetId}`">{{ detail.assetId }}</router-link>
          </el-descriptions-item>
          <el-descriptions-item label="负责人 ID">{{ detail.ownerAccountId }}</el-descriptions-item>
          <el-descriptions-item label="报告时间">{{ detail.reportedAt }}</el-descriptions-item>
          <el-descriptions-item label="预约时间">{{ detail.scheduledAt ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="收费类型">{{ detail.chargeType }}</el-descriptions-item>
          <el-descriptions-item label="预估费用（元）">
            {{ yuan(detail.estimatedFeeCents) }}
          </el-descriptions-item>
          <el-descriptions-item label="实际费用（元）">
            {{ yuan(detail.actualFeeCents) }}
          </el-descriptions-item>
          <el-descriptions-item label="解决时间">{{ detail.resolvedAt ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="关闭时间">{{ detail.closedAt ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="问题描述" :span="2">
            {{ detail.problemDescription }}
          </el-descriptions-item>
          <el-descriptions-item v-if="detail.resolution" label="解决方案" :span="2">
            {{ detail.resolution }}
          </el-descriptions-item>
        </el-descriptions>
      </el-card>

      <el-card class="block">
        <template #header>处理记录</template>
        <el-empty v-if="!actions.length" description="暂无处理记录" />
        <el-timeline v-else>
          <el-timeline-item
            v-for="action in actions"
            :key="action.id"
            :timestamp="action.actionAt"
            :type="action.voidedAt ? 'info' : 'primary'"
          >
            <div :class="{ voided: action.voidedAt }">
              <strong>{{ ACTION_TYPE_LABELS[action.actionType] ?? action.actionType }}</strong>
              <span v-if="action.voidedAt" class="void-tag">（已作废）</span>
              <p>{{ action.description }}</p>
              <p v-if="action.result" class="muted">结果：{{ action.result }}</p>
            </div>
          </el-timeline-item>
        </el-timeline>
      </el-card>
    </template>
  </div>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.block {
  margin-top: 16px;
}
.voided {
  opacity: 0.6;
}
.void-tag {
  color: #999;
  font-size: 12px;
}
.muted {
  color: #666;
  font-size: 13px;
}
</style>
