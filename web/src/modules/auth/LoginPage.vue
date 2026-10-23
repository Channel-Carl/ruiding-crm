<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getSetupStatus } from '../../api/auth';
import { formatApiError } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import { prefetchRoute, prefetchWhenIdle } from '../../lib/prefetch';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();
const username = ref('');
const password = ref('');
const errorMessage = ref('');
const loading = ref(false);
let cancelPrefetch: (() => void) | undefined;
function warmDestination() {
  const destination = typeof route.query.redirect === 'string' ? route.query.redirect : '/';
  // Code only: protected data is fetched after login and permission checks.
  cancelPrefetch = prefetchWhenIdle(() => prefetchRoute(router, destination));
}
onUnmounted(() => cancelPrefetch?.());

onMounted(async () => {
  const status = await getSetupStatus();
  if (status.needsSetup) {
    await router.replace('/setup');
    return;
  }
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
    errorMessage.value = formatApiError(error, '登录失败');
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="auth-shell auth-shell--login">
    <section class="login-story" aria-label="瑞顶科研仪器 CRM">
      <div class="login-story__brand">
        <img src="/brand/reading-enviro-logo.png" alt="瑞顶环境 READING ENVIRO" />
      </div>
      <div class="login-story__copy">
        <h1>让每一次跟进，<br />都有下一步。</h1>
        <p>一条销售机会，串起从初次接触到合同、设备与售后服务的完整链路。</p>
      </div>
      <div class="login-story__flow" aria-label="业务闭环">
        <span>客户</span><i aria-hidden="true" /><span>商机</span><i aria-hidden="true" />
        <span>合同</span><i aria-hidden="true" /><span>设备</span><i aria-hidden="true" /><span
          >售后</span
        >
      </div>
    </section>
    <main class="login-entry" @focusin.once="warmDestination">
      <section class="auth-panel">
        <p class="auth-panel-mark">欢迎回来</p>
        <p class="auth-panel-line">登录瑞顶科研仪器销售作战台</p>
      </section>
      <el-card class="auth-card">
        <template #header>账号登录</template>
        <p class="brand">仅对瑞顶团队开放</p>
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
          <el-alert
            v-if="errorMessage"
            :title="errorMessage"
            type="error"
            :closable="false"
            show-icon
          />
          <el-button
            type="primary"
            native-type="submit"
            :loading="loading"
            data-testid="login-submit"
          >
            登录
          </el-button>
        </el-form>
      </el-card>
    </main>
  </div>
</template>

<style scoped>
.auth-shell--login {
  display: grid;
  width: 100%;
  min-height: 100dvh;
  grid-template-columns: minmax(420px, 0.88fr) minmax(520px, 1.12fr);
  gap: 0;
  padding: 0;
  background: var(--rd-paper-raised);
}

.login-story {
  --login-brand-blue: #0c3f80;
  --login-brand-green: #4f842d;
  display: flex;
  min-height: 100dvh;
  box-sizing: border-box;
  flex-direction: column;
  justify-content: space-between;
  padding: clamp(34px, 5vw, 72px);
  overflow: hidden;
  background: linear-gradient(145deg, #edf8fc 0%, #edf8fc 38%, #eef8f1 72%, #e5f1df 100%);
  color: var(--login-brand-blue);
}

.login-story__brand {
  width: min(150px, 100%);
}

.login-story__brand img {
  display: block;
  width: 100%;
  height: auto;
  object-fit: contain;
}

.login-story__copy {
  max-width: 560px;
  padding-block: 56px;
}

.login-story__copy h1 {
  margin: 0;
  font-size: clamp(42px, 5vw, 72px);
  font-weight: 750;
  letter-spacing: -0.04em;
  line-height: 1.06;
  text-wrap: balance;
}

.login-story__copy p {
  max-width: 32em;
  margin: 24px 0 0;
  color: #49687b;
  font-size: 15px;
  line-height: 1.8;
}

.login-story__flow {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #355d4a;
  font-size: 12px;
  font-weight: 600;
}

.login-story__flow i {
  width: min(42px, 4vw);
  height: 1px;
  background: color-mix(in srgb, var(--login-brand-green) 45%, transparent);
}

.login-entry {
  display: flex;
  width: min(440px, calc(100% - 48px));
  align-self: center;
  justify-self: center;
  flex-direction: column;
  gap: 18px;
}

.login-entry .auth-panel,
.login-entry .auth-card {
  width: 100%;
}

.login-entry .auth-panel-mark {
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.035em;
}

.login-entry .auth-card {
  border: 0;
  box-shadow: 0 16px 42px rgb(23 32 51 / 0.1);
}

.login-entry .auth-card :deep(.el-card__header) {
  padding: 22px 24px 16px;
}

.login-entry .auth-card :deep(.el-card__body) {
  padding: 20px 24px 24px;
}

@media (max-width: 900px) {
  .auth-shell--login {
    grid-template-columns: 1fr;
    background: linear-gradient(145deg, #edf8fc 0%, #edf8fc 38%, #eef8f1 72%, #e5f1df 100%);
  }

  .login-story {
    min-height: 190px;
    padding: 18px 20px 14px;
    background: transparent;
  }

  .login-story__brand {
    width: min(126px, 100%);
  }

  .login-story__copy {
    padding: 14px 0 4px;
  }

  .login-story__copy h1 {
    font-size: clamp(28px, 8vw, 36px);
  }

  .login-story__copy p,
  .login-story__flow {
    display: none;
  }

  .login-entry {
    width: min(440px, calc(100% - 32px));
    gap: 12px;
    padding: 16px 0 22px;
  }

  .login-entry .auth-panel-mark {
    font-size: 25px;
  }

  .login-entry .auth-panel-line {
    font-size: 12px;
  }

  .login-entry .auth-card :deep(.el-card__header) {
    padding: 15px 18px 12px;
    font-size: 19px;
  }

  .login-entry .auth-card :deep(.el-card__body) {
    padding: 14px 18px 18px;
  }

  .login-entry .auth-card :deep(.brand) {
    margin-bottom: 10px;
  }

  .login-entry .auth-card :deep(.el-form-item) {
    margin-bottom: 10px;
  }

  .login-entry .auth-card :deep(.el-input) {
    --el-input-height: 36px;
  }

  .login-entry .auth-card :deep(.el-button--primary) {
    min-height: 36px;
  }
}
</style>
