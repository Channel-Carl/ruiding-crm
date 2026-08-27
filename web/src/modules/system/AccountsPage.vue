<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  createAccount,
  listAccounts,
  patchAccount,
  putAccountPermissions,
  resetAccountPassword,
  type AccountPublic,
} from '../../api/auth';
import { PERMISSION_MODULE_LABELS, labelOf } from '@ruiding/shared';
import { ApiClientError } from '../../api/client';

const FIELD_LABELS: Record<string, string> = {
  username: '用户名',
  displayName: '姓名',
  temporaryPassword: '临时密码',
};

const accounts = ref<AccountPublic[]>([]);
const loading = ref(false);
const errorMessage = ref('');
const createVisible = ref(false);
const permissionTarget = ref<AccountPublic | null>(null);
const permissionOpen = computed({
  get: () => permissionTarget.value !== null,
  set: (value: boolean) => {
    if (!value) {
      permissionTarget.value = null;
    }
  },
});

const createForm = ref({
  username: '',
  displayName: '',
  temporaryPassword: '',
  isAdmin: false,
});

onMounted(() => {
  void load();
});

function formatApiError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiClientError)) {
    return fallback;
  }
  const { message, fields } = error.envelope.error;
  if (!fields) {
    return message;
  }
  const parts = Object.entries(fields).map(([key, detail]) => `${FIELD_LABELS[key] ?? key}：${detail}`);
  return parts.length > 0 ? `${message}（${parts.join('；')}）` : message;
}

function openCreate() {
  createForm.value = { username: '', displayName: '', temporaryPassword: '', isAdmin: false };
  errorMessage.value = '';
  createVisible.value = true;
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    accounts.value = await listAccounts();
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '无法加载账号';
  } finally {
    loading.value = false;
  }
}

async function onCreate() {
  try {
    const created = await createAccount({
      username: createForm.value.username.trim() || undefined,
      displayName: createForm.value.displayName.trim() || undefined,
      temporaryPassword: createForm.value.temporaryPassword.trim() || undefined,
      isAdmin: createForm.value.isAdmin,
    });
    createVisible.value = false;
    if (created.generatedTemporaryPassword) {
      ElMessage.success({
        message: `账号已创建。系统生成的临时密码：${created.generatedTemporaryPassword}（请转告对方并提醒首次登录后修改）`,
        duration: 12000,
        showClose: true,
      });
    } else {
      ElMessage.success('账号已创建');
    }
    await load();
  } catch (error) {
    errorMessage.value = formatApiError(error, '创建失败');
  }
}

async function toggleActive(row: AccountPublic) {
  try {
    await patchAccount(row.id, { isActive: !row.isActive, rowVersion: row.rowVersion });
    await load();
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '更新失败';
  }
}

async function toggleAdmin(row: AccountPublic) {
  try {
    await patchAccount(row.id, { isAdmin: !row.isAdmin, rowVersion: row.rowVersion });
    await load();
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '更新失败';
  }
}

async function onReset(row: AccountPublic) {
  const temporaryPassword = globalThis.prompt('请输入临时密码（12-128 位）', '');
  if (!temporaryPassword) {
    return;
  }
  try {
    await resetAccountPassword(row.id, temporaryPassword, row.rowVersion);
    await load();
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '重置失败';
  }
}

function openPermissions(row: AccountPublic) {
  permissionTarget.value = JSON.parse(JSON.stringify(row)) as AccountPublic;
}

async function savePermissions() {
  if (!permissionTarget.value) {
    return;
  }
  try {
    await putAccountPermissions(
      permissionTarget.value.id,
      permissionTarget.value.rowVersion,
      permissionTarget.value.permissions,
    );
    permissionTarget.value = null;
    await load();
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '权限保存失败';
  }
}
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>账号管理</span>
        <el-button type="primary" data-testid="account-create" @click="openCreate">新建账号</el-button>
      </div>
    </template>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="4" animated />
    <el-empty v-else-if="accounts.length === 0" description="暂无账号" />
    <el-table v-else :data="accounts">
      <el-table-column prop="username" label="用户名" />
      <el-table-column prop="displayName" label="姓名" />
      <el-table-column label="管理员">
        <template #default="{ row }">{{ row.isAdmin ? '是' : '否' }}</template>
      </el-table-column>
      <el-table-column label="状态">
        <template #default="{ row }">{{ row.isActive ? '有效' : '停用' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="360">
        <template #default="{ row }">
          <el-button @click="toggleActive(row)">{{ row.isActive ? '停用' : '启用' }}</el-button>
          <el-button @click="toggleAdmin(row)">{{ row.isAdmin ? '取消管理员' : '设为管理员' }}</el-button>
          <el-button @click="onReset(row)">重置密码</el-button>
          <el-button @click="openPermissions(row)">权限</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="createVisible" title="新建账号">
      <el-form label-position="top">
        <el-form-item label="用户名">
          <el-input v-model="createForm.username" placeholder="留空则自动生成" data-testid="account-username" />
        </el-form-item>
        <el-form-item label="姓名">
          <el-input v-model="createForm.displayName" placeholder="留空则使用用户名" data-testid="account-display-name" />
        </el-form-item>
        <el-form-item label="临时密码">
          <el-input
            v-model="createForm.temporaryPassword"
            type="password"
            show-password
            placeholder="至少 12 位；留空则系统自动生成"
            data-testid="account-temp-password"
          />
        </el-form-item>
        <el-form-item label="管理员"><el-switch v-model="createForm.isAdmin" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createVisible = false">取消</el-button>
        <el-button type="primary" data-testid="account-save" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="permissionOpen" title="权限设置">
      <el-table v-if="permissionTarget" :data="permissionTarget.permissions">
        <el-table-column label="功能">
          <template #default="{ row }">{{ labelOf(PERMISSION_MODULE_LABELS, row.module) }}</template>
        </el-table-column>
        <el-table-column label="查看">
          <template #default="{ row }"><el-switch v-model="row.canView" :data-testid="`perm-${row.module}-view`" /></template>
        </el-table-column>
        <el-table-column label="编辑">
          <template #default="{ row }"><el-switch v-model="row.canEdit" :disabled="!row.canView" :data-testid="`perm-${row.module}-edit`" /></template>
        </el-table-column>
        <el-table-column label="归档">
          <template #default="{ row }"><el-switch v-model="row.canArchive" :disabled="!row.canView" :data-testid="`perm-${row.module}-archive`" /></template>
        </el-table-column>
      </el-table>
      <template #footer>
        <el-button @click="permissionTarget = null">取消</el-button>
        <el-button type="primary" data-testid="permission-save" @click="savePermissions">保存权限</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
</style>
