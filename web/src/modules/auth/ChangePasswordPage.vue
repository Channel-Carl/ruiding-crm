<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { changePassword } from '../../api/auth';
import { formatApiError } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';

const router = useRouter();
const auth = useAuthStore();
const currentPassword = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const errorMessage = ref('');
const loading = ref(false);

async function onSubmit() {
  errorMessage.value = '';
  if (newPassword.value !== confirmPassword.value) {
    errorMessage.value = '两次输入的新密码不一致';
    return;
  }
  loading.value = true;
  try {
    await changePassword(currentPassword.value, newPassword.value);
    await auth.refreshAccount();
    await router.replace('/');
  } catch (error) {
    errorMessage.value = formatApiError(error, '修改密码失败');
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="auth-shell">
    <section class="auth-panel">
      <p class="auth-panel-mark">瑞顶</p>
      <p class="auth-panel-line">请先改掉临时密码，再进入作战台</p>
    </section>
    <el-card class="auth-card">
      <template #header>修改临时密码</template>
      <el-form label-position="top" @submit.prevent="onSubmit">
        <el-form-item label="当前密码">
          <el-input
            v-model="currentPassword"
            type="password"
            show-password
            data-testid="change-current"
          />
        </el-form-item>
        <el-form-item label="新密码">
          <el-input v-model="newPassword" type="password" show-password data-testid="change-new" />
          <p class="password-hint">至少 12 位，不要用纯数字或过于常见的口令</p>
        </el-form-item>
        <el-form-item label="确认新密码">
          <el-input
            v-model="confirmPassword"
            type="password"
            show-password
            data-testid="change-confirm"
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
          data-testid="change-submit"
          >保存</el-button
        >
      </el-form>
    </el-card>
  </div>
</template>
