<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { getSetupStatus, setupAdmin } from '../../api/auth';
import { ApiClientError } from '../../api/client';

const router = useRouter();
const bootstrapToken = ref('');
const username = ref('');
const displayName = ref('');
const password = ref('');
const confirmPassword = ref('');
const errorMessage = ref('');
const loading = ref(false);

onMounted(async () => {
  const status = await getSetupStatus();
  if (!status.needsSetup) {
    await router.replace('/login');
  }
});

async function onSubmit() {
  errorMessage.value = '';
  if (password.value !== confirmPassword.value) {
    errorMessage.value = '两次输入的密码不一致';
    return;
  }
  loading.value = true;
  try {
    await setupAdmin({
      bootstrapToken: bootstrapToken.value,
      username: username.value,
      displayName: displayName.value,
      password: password.value,
    });
    await router.replace('/login');
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '初始化失败';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="auth-shell">
    <section class="auth-panel">
      <p class="auth-panel-mark">瑞顶</p>
      <p class="auth-panel-line">首次开通内部作战台</p>
    </section>
    <el-card class="auth-card">
    <template #header>初始化管理员</template>
    <p class="brand">瑞顶科研仪器 CRM</p>
    <el-form label-position="top" @submit.prevent="onSubmit">
      <el-form-item label="开通口令">
        <el-input v-model="bootstrapToken" type="password" show-password data-testid="setup-token" />
      </el-form-item>
      <el-form-item label="用户名">
        <el-input v-model="username" data-testid="setup-username" autocomplete="username" />
      </el-form-item>
      <el-form-item label="姓名">
        <el-input v-model="displayName" data-testid="setup-display-name" />
      </el-form-item>
      <el-form-item label="密码">
        <el-input v-model="password" type="password" show-password data-testid="setup-password" autocomplete="new-password" />
      </el-form-item>
      <el-form-item label="确认密码">
        <el-input v-model="confirmPassword" type="password" show-password data-testid="setup-confirm" autocomplete="new-password" />
      </el-form-item>
      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
      <el-button type="primary" native-type="submit" :loading="loading" data-testid="setup-submit">创建管理员</el-button>
    </el-form>
    </el-card>
  </div>
</template>
