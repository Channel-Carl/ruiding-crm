<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query';
import { getHealth } from '../../api/health';

const { data, isPending, isError, error, refetch } = useQuery({
  queryKey: ['health'],
  queryFn: getHealth,
});
</script>

<template>
  <div class="shell">
    <el-container>
      <el-header class="header">瑞顶科研仪器 CRM</el-header>
      <el-main>
        <el-card>
          <template #header>系统底座</template>
          <p>登录后可维护账号、产品型号、研究方向和客户机构地图。联系人将在后续切片启用。</p>
          <el-descriptions v-if="data" :column="1" border>
            <el-descriptions-item label="状态">{{ data.status }}</el-descriptions-item>
            <el-descriptions-item label="版本">{{ data.version }}</el-descriptions-item>
            <el-descriptions-item label="环境">{{ data.environment }}</el-descriptions-item>
            <el-descriptions-item label="数据库">{{ data.database }}</el-descriptions-item>
          </el-descriptions>
          <el-skeleton v-else-if="isPending" :rows="3" animated />
          <el-alert
            v-else-if="isError"
            type="error"
            :closable="false"
            show-icon
            :title="error instanceof Error ? error.message : '无法读取系统状态'"
          />
          <div class="actions">
            <el-button type="primary" :loading="isPending" @click="refetch()">重新检查</el-button>
          </div>
        </el-card>
      </el-main>
    </el-container>
  </div>
</template>

<style scoped>
.header {
  display: flex;
  align-items: center;
  font-weight: 600;
  background: #143c5a;
  color: #fff;
}

.shell {
  min-height: 100vh;
}

.actions {
  margin-top: 16px;
}
</style>
