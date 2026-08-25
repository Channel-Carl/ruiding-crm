<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { ProcurementNeedDetail } from '@ruiding/shared';
import {
  archiveNeed,
  cancelNeed,
  fulfillNeed,
  getNeed,
  reopenNeed,
  restoreNeed,
} from '../../api/research';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = auth.canEdit('research');

const detail = ref<ProcurementNeedDetail | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const notFound = ref(false);

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  try {
    detail.value = await getNeed(Number(route.params.id));
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) {
      notFound.value = true;
    } else {
      errorMessage.value =
        error instanceof ApiClientError ? error.envelope.error.message : '无法加载需求详情';
    }
  } finally {
    loading.value = false;
  }
}

onMounted(load);

const STATUS_LABELS: Record<string, string> = {
  identified: '已识别',
  validating: '验证中',
  active: '推进中',
  fulfilled: '已完结',
  cancelled: '已取消',
};

const RESULT_LABELS: Record<string, string> = {
  our_win: '我方成交',
  competitor_win: '竞品成交',
  no_purchase: '取消采购',
  other: '其他',
};

async function promptReason(title: string): Promise<string | null> {
  const { value } = await ElMessageBox.prompt('请填写原因：', title, {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    inputPattern: /.+/,
    inputErrorMessage: '必须填写原因',
  });
  return value;
}

async function onFulfill() {
  if (!detail.value) return;
  const resultLabels: Array<{ label: string; value: string }> = [
    { label: '我方成交', value: 'our_win' },
    { label: '竞品成交', value: 'competitor_win' },
    { label: '取消采购', value: 'no_purchase' },
    { label: '其他', value: 'other' },
  ];
  try {
    const { value: result } = await ElMessageBox.prompt(
      `选择完结结果：${resultLabels.map((item) => item.label).join(' / ')}`,
      '标记完结',
      {
        confirmButtonText: '我方成交',
        cancelButtonText: '取消操作',
        inputPattern: /.*/,
      },
    );
    void result;
    const { value: date } = await ElMessageBox.prompt('完结日期（YYYY-MM-DD）：', '标记完结', {
      confirmButtonText: '确定（我方成交）',
      cancelButtonText: '取消',
      inputPattern: /^\d{4}-\d{2}-\d{2}$/,
      inputErrorMessage: '日期格式 YYYY-MM-DD',
    });
    await fulfillNeed(detail.value.id, 'our_win', date, detail.value.rowVersion);
    ElMessage.success('已标记完结');
    await load();
  } catch {
    // 用户取消
  }
}

async function onReopen() {
  if (!detail.value) return;
  const reason = await promptReason('重新打开需求');
  if (reason === null) return;
  try {
    await reopenNeed(detail.value.id, detail.value.rowVersion, reason);
    ElMessage.success('已重新打开');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

async function onCancel() {
  if (!detail.value) return;
  const reason = await promptReason('取消需求');
  if (reason === null) return;
  try {
    await cancelNeed(detail.value.id, detail.value.rowVersion, reason);
    ElMessage.success('已取消');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

async function onArchive() {
  if (!detail.value) return;
  const reason = await promptReason('归档需求');
  if (reason === null) return;
  try {
    await archiveNeed(detail.value.id, detail.value.rowVersion, reason);
    ElMessage.success('已归档');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '归档失败');
  }
}

async function onRestore() {
  if (!detail.value) return;
  const reason = await promptReason('恢复需求');
  if (reason === null) return;
  try {
    await restoreNeed(detail.value.id, detail.value.rowVersion, reason);
    ElMessage.success('已恢复');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '恢复失败');
  }
}
</script>

<template>
  <el-card v-loading="loading">
    <template #header>
      <div class="header-row">
        <span>采购需求详情</span>
        <el-button @click="router.back()">返回</el-button>
      </div>
    </template>
    <el-empty v-if="notFound" description="需求不存在或已归档" />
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
      <el-descriptions :column="2" border>
        <el-descriptions-item label="标题">{{ detail.title }}</el-descriptions-item>
        <el-descriptions-item label="状态">{{ STATUS_LABELS[detail.status] ?? detail.status }}</el-descriptions-item>
        <el-descriptions-item label="所属组织">{{ detail.organizationName }}</el-descriptions-item>
        <el-descriptions-item label="关联项目">{{ detail.projectName ?? '未知' }}</el-descriptions-item>
        <el-descriptions-item label="主要联系人">{{ detail.primaryContactName ?? '未知' }}</el-descriptions-item>
        <el-descriptions-item label="预算状态">{{ detail.budgetStatus }}</el-descriptions-item>
        <el-descriptions-item label="预算金额（元）">
          {{ detail.budgetCents === null ? '未知' : (detail.budgetCents / 100).toLocaleString() }}
        </el-descriptions-item>
        <el-descriptions-item label="预计经费到位">{{ detail.budgetExpectedDate ?? '未知' }}</el-descriptions-item>
        <el-descriptions-item label="预计采购日期">{{ detail.expectedPurchaseDate ?? '未知' }}</el-descriptions-item>
        <el-descriptions-item label="采购方式">{{ detail.procurementMethod }}</el-descriptions-item>
        <el-descriptions-item label="当前阻塞">{{ detail.currentBlocker ?? '无' }}</el-descriptions-item>
        <el-descriptions-item label="关联商机（进行中/全部）">
          {{ detail.openOpportunityCount }} / {{ detail.opportunityCount }}
        </el-descriptions-item>
        <el-descriptions-item label="跟进记录">{{ detail.activityCount }} 条</el-descriptions-item>
        <el-descriptions-item v-if="detail.status === 'fulfilled'" label="完结结果">
          {{ RESULT_LABELS[detail.fulfillmentResult ?? ''] ?? detail.fulfillmentResult }}
          （{{ detail.fulfilledDate ?? '未知' }}）
        </el-descriptions-item>
      </el-descriptions>
      <div class="sections">
        <section>
          <h4>研究目的</h4>
          <p>{{ detail.researchPurpose || '未知' }}</p>
        </section>
        <section>
          <h4>技术要求</h4>
          <p>{{ detail.technicalRequirements || '未知' }}</p>
        </section>
      </div>
      <div v-if="canEdit && !detail.archivedAt" class="actions">
        <el-button
          v-if="['identified', 'validating', 'active'].includes(detail.status)"
          type="success"
          @click="onFulfill"
        >
          标记完结
        </el-button>
        <el-button v-if="detail.status === 'fulfilled'" @click="onReopen">重新打开</el-button>
        <el-button v-if="detail.status !== 'cancelled'" type="warning" plain @click="onCancel">取消需求</el-button>
        <el-button type="danger" plain @click="onArchive">归档</el-button>
      </div>
      <div v-else-if="canEdit && detail.archivedAt" class="actions">
        <el-button @click="onRestore">恢复</el-button>
      </div>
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
.sections {
  margin-top: 12px;
}
.actions {
  margin-top: 12px;
}
</style>
