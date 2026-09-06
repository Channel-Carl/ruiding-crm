<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  createAccount,
  deleteAccount,
  listAccounts,
  patchAccount,
  putAccountPermissions,
  resetAccountPassword,
  type AccountPublic,
} from '../../api/auth';
import { PERMISSION_MODULE_LABELS, labelOf } from '@ruiding/shared';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import MotionReveal from '../../components/MotionReveal.vue';
import { useAuthStore } from '../../stores/auth';

const auth = useAuthStore();

const accounts = ref<AccountPublic[]>([]);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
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

function openCreate() {
  createForm.value = { username: '', displayName: '', temporaryPassword: '', isAdmin: false };
  errorMessage.value = '';
  createVisible.value = true;
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    accounts.value = await listAccounts();
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载账号');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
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
    errorMessage.value =
      formatApiError(error, '更新失败');
  }
}

async function toggleAdmin(row: AccountPublic) {
  try {
    await patchAccount(row.id, { isAdmin: !row.isAdmin, rowVersion: row.rowVersion });
    await load();
  } catch (error) {
    errorMessage.value =
      formatApiError(error, '更新失败');
  }
}

async function onDelete(row: AccountPublic) {
  try {
    await ElMessageBox.confirm(`确定删除账号“${row.displayName}”吗？`, '删除账号', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    });
  } catch {
    return;
  }
  try {
    await deleteAccount(row.id, row.rowVersion);
    ElMessage.success('账号已删除');
    await load();
  } catch (error) {
    errorMessage.value =
      formatApiError(error, '删除失败');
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
    errorMessage.value =
      formatApiError(error, '重置失败');
  }
}

function openPermissions(row: AccountPublic) {
  const cloned = JSON.parse(JSON.stringify(row)) as AccountPublic;
  if (!cloned.contractFieldPermissions) {
    const contractView = cloned.permissions.some(
      (item) => item.module === 'contract' && item.canView,
    );
    cloned.contractFieldPermissions = {
      canViewAmount: contractView,
      canViewActualAmount: contractView,
      canViewBuyer: contractView,
      canViewPaymentStatus: contractView,
    };
  }
  permissionTarget.value = cloned;
}

function onContractViewChange(enabled: boolean) {
  if (!permissionTarget.value || enabled) return;
  const contractPermission = permissionTarget.value.permissions.find(
    (item) => item.module === 'contract',
  );
  if (contractPermission) {
    contractPermission.canEdit = false;
    contractPermission.canArchive = false;
  }
  permissionTarget.value.contractFieldPermissions = {
    canViewAmount: false,
    canViewActualAmount: false,
    canViewBuyer: false,
    canViewPaymentStatus: false,
  };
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
      permissionTarget.value.contractFieldPermissions,
    );
    permissionTarget.value = null;
    await load();
  } catch (error) {
    errorMessage.value =
      formatApiError(error, '权限保存失败');
  }
}
</script>

<template>
  <el-card class="accounts-page">
    <template #header>
      <div class="header-row">
        <span>账号管理</span>
        <el-button type="primary" data-testid="account-create" @click="openCreate"
          >新建账号</el-button
        >
      </div>
    </template>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <MotionReveal :content-key="loading ? 'loading' : String(accounts.length)">
      <el-skeleton v-if="loading" :rows="4" animated />
      <el-empty
        v-else-if="accounts.length === 0"
        :description="contentEmptyDescription(forbiddenEmpty, '暂无账号')"
      />
      <el-table v-else :data="accounts">
        <el-table-column prop="username" label="用户名" />
        <el-table-column prop="displayName" label="姓名" />
        <el-table-column label="管理员">
          <template #default="{ row }">{{ row.isAdmin ? '是' : '否' }}</template>
        </el-table-column>
        <el-table-column label="状态">
          <template #default="{ row }">{{ row.isActive ? '有效' : '停用' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="390">
          <template #default="{ row }">
            <div class="account-actions">
              <el-button link @click="toggleActive(row)">{{
                row.isActive ? '停用' : '启用'
              }}</el-button>
              <el-button link @click="toggleAdmin(row)">{{
                row.isAdmin ? '取消管理员' : '设为管理员'
              }}</el-button>
              <el-button link @click="onReset(row)">重置密码</el-button>
              <el-button link @click="openPermissions(row)">权限</el-button>
              <el-button
                v-if="row.id !== auth.account?.id"
                link
                type="danger"
                @click="onDelete(row)"
                >删除</el-button
              >
            </div>
          </template>
        </el-table-column>
      </el-table>
    </MotionReveal>

    <el-dialog v-model="createVisible" title="新建账号" width="520px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="用户名">
          <el-input
            v-model="createForm.username"
            placeholder="留空则自动生成"
            data-testid="account-username"
          />
        </el-form-item>
        <el-form-item label="姓名">
          <el-input
            v-model="createForm.displayName"
            placeholder="留空则使用用户名"
            data-testid="account-display-name"
          />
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

    <el-dialog v-model="permissionOpen" title="权限设置" width="680px" append-to-body>
      <el-table v-if="permissionTarget" :data="permissionTarget.permissions">
        <el-table-column label="功能">
          <template #default="{ row }">{{
            labelOf(PERMISSION_MODULE_LABELS, row.module)
          }}</template>
        </el-table-column>
        <el-table-column label="查看">
          <template #default="{ row }"
            ><el-switch
              v-model="row.canView"
              :data-testid="`perm-${row.module}-view`"
              @change="row.module === 'contract' && onContractViewChange(Boolean($event))"
          /></template>
        </el-table-column>
        <el-table-column label="编辑">
          <template #default="{ row }"
            ><el-switch
              v-model="row.canEdit"
              :disabled="!row.canView"
              :data-testid="`perm-${row.module}-edit`"
          /></template>
        </el-table-column>
        <el-table-column label="归档">
          <template #default="{ row }"
            ><el-switch
              v-model="row.canArchive"
              :disabled="!row.canView"
              :data-testid="`perm-${row.module}-archive`"
          /></template>
        </el-table-column>
      </el-table>
      <section v-if="permissionTarget" class="contract-field-permissions">
        <h3>合同字段权限</h3>
        <p>控制合同页面与接口中敏感字段的查看和编辑；编辑仍需同时具备“合同—编辑”。</p>
        <div class="field-switches">
          <label>
            <span>合同额</span>
            <el-switch
              v-model="permissionTarget.contractFieldPermissions.canViewAmount"
              :disabled="!permissionTarget.permissions.find((item) => item.module === 'contract')?.canView"
              data-testid="perm-contract-amount"
            />
          </label>
          <label>
            <span>实际合同额</span>
            <el-switch
              v-model="permissionTarget.contractFieldPermissions.canViewActualAmount"
              :disabled="!permissionTarget.permissions.find((item) => item.module === 'contract')?.canView"
              data-testid="perm-contract-actual-amount"
            />
          </label>
          <label>
            <span>合同甲方</span>
            <el-switch
              v-model="permissionTarget.contractFieldPermissions.canViewBuyer"
              :disabled="!permissionTarget.permissions.find((item) => item.module === 'contract')?.canView"
              data-testid="perm-contract-buyer"
            />
          </label>
          <label>
            <span>回款状态</span>
            <el-switch
              v-model="permissionTarget.contractFieldPermissions.canViewPaymentStatus"
              :disabled="!permissionTarget.permissions.find((item) => item.module === 'contract')?.canView"
              data-testid="perm-contract-payment-status"
            />
          </label>
        </div>
      </section>
      <template #footer>
        <el-button @click="permissionTarget = null">取消</el-button>
        <el-button type="primary" data-testid="permission-save" @click="savePermissions"
          >保存权限</el-button
        >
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

.account-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 12px;
}

.account-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.contract-field-permissions {
  margin-top: 18px;
  padding: 16px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-fill-color-lighter);
}

.contract-field-permissions h3 {
  margin: 0;
  font-size: 15px;
}

.contract-field-permissions p {
  margin: 6px 0 14px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.field-switches {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 24px;
}

.field-switches label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
</style>
