<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { ResearchProjectDetail } from '@ruiding/shared';
import { archiveProject, getProject, restoreProject } from '../../api/research';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = auth.canEdit('research');
const canArchive = auth.account?.isAdmin === true || auth.canEdit('research');

const detail = ref<ResearchProjectDetail | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const notFound = ref(false);

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  try {
    detail.value = await getProject(Number(route.params.id));
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) {
      notFound.value = true;
    } else {
      errorMessage.value =
        error instanceof ApiClientError ? error.envelope.error.message : '无法加载项目详情';
    }
  } finally {
    loading.value = false;
  }
}

onMounted(load);

async function onArchive() {
  if (!detail.value) return;
  const { value } = await ElMessageBox.prompt('归档前请确认项目下没有未归档采购需求。填写原因：', '归档项目', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    inputPattern: /.+/,
    inputErrorMessage: '必须填写原因',
  });
  try {
    await archiveProject(detail.value.id, detail.value.rowVersion, value);
    ElMessage.success('已归档');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '归档失败');
  }
}

async function onRestore() {
  if (!detail.value) return;
  const { value } = await ElMessageBox.prompt('恢复归档项目的原因为：', '恢复项目', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    inputPattern: /.+/,
    inputErrorMessage: '必须填写原因',
  });
  try {
    await restoreProject(detail.value.id, detail.value.rowVersion, value);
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
        <span>科研项目详情</span>
        <el-button @click="router.back()">返回</el-button>
      </div>
    </template>
    <el-empty v-if="notFound" description="项目不存在或已归档" />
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
        <el-descriptions-item label="名称">{{ detail.name }}</el-descriptions-item>
        <el-descriptions-item label="状态">{{ detail.status }}</el-descriptions-item>
        <el-descriptions-item label="所属组织">{{ detail.organizationName }}</el-descriptions-item>
        <el-descriptions-item label="负责人老师">{{ detail.leaderContactName ?? '未知' }}</el-descriptions-item>
        <el-descriptions-item label="经费来源">{{ detail.fundingSource ?? '未知' }}</el-descriptions-item>
        <el-descriptions-item label="项目编号">{{ detail.projectCode ?? '未知' }}</el-descriptions-item>
        <el-descriptions-item label="总预算（元）">
          {{ detail.budgetCents === null ? '未知' : (detail.budgetCents / 100).toLocaleString() }}
        </el-descriptions-item>
        <el-descriptions-item label="起止日期">
          {{ detail.startDate ?? '未知' }} ~ {{ detail.endDate ?? '未知' }}
        </el-descriptions-item>
        <el-descriptions-item label="研究方向标签">{{ detail.topicIds.length }} 个</el-descriptions-item>
        <el-descriptions-item label="关联需求（未归档）">{{ detail.needCount }}</el-descriptions-item>
      </el-descriptions>
      <p class="description">{{ detail.description || '暂无说明' }}</p>
      <div v-if="canArchive" class="actions">
        <el-button v-if="!detail.archivedAt && canEdit" type="danger" plain @click="onArchive">归档</el-button>
        <el-button v-if="detail.archivedAt && canEdit" @click="onRestore">恢复</el-button>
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
.description {
  color: #606266;
}
.actions {
  margin-top: 12px;
}
</style>
