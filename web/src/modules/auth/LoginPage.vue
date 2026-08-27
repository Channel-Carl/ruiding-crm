<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getSetupStatus } from '../../api/auth';
import { ApiClientError } from '../../api/client';
import { canIdlePrefetch, prefetchChinaMap, prefetchRoute, prefetchWhenIdle } from '../../lib/prefetch';
import { useAuthStore } from '../../stores/auth';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();
const username = ref('');
const password = ref('');
const errorMessage = ref('');
const loading = ref(false);

onMounted(async () => {
  const status = await getSetupStatus();
  if (status.needsSetup) {
    await router.replace('/setup');
    return;
  }
  prefetchWhenIdle(() => {
    if (!canIdlePrefetch()) {
      return;
    }
    prefetchRoute(router, '/');
    prefetchChinaMap();
  });
});

async function onSubmit() {
  errorMessage.value = '';
  loading.value = true;
  try {
    const account = await auth.login(username.value, password.value);
    if (account.mustChangePassword) {
      await router.replace('/change-password');
      return;
    }
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/';
    await router.replace(redirect);
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '登录失败';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="auth-shell">
    <section class="auth-panel">
      <p class="auth-panel-mark">瑞顶</p>
      <p class="auth-panel-line">科研仪器销售作战台</p>
    </section>
    <el-card class="auth-card">
      <template #header>登录</template>
      <p class="brand">瑞顶科研仪器 CRM</p>
      <el-form label-position="top" @submit.prevent="onSubmit">
        <el-form-item label="用户名">
          <el-input v-model="username" data-testid="login-username" autocomplete="username" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input
            v-model="password"
            type="password"
            show-password
            data-testid="login-password"
            autocomplete="current-password"
          />
        </el-form-item>
        <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
        <el-button type="primary" native-type="submit" :loading="loading" data-testid="login-submit">
          登录
        </el-button>
      </el-form>
    </el-card>
  </div>
</template>
