<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import {
  createAccount,
  deleteAccount,
  listAccounts,
  patchAccount,
  putAccountPermissions,
  resetAccountPassword,
  type AccountPublic,
} from '../../api/auth';
import { PERMISSION_MODULE_LABELS, labelOf, supportsModuleArchive } from '@ruiding/shared';
import {
  contentEmptyDescription,
  formatApiError,
  parseContentLoadFailure,
} from '../../lib/api-error';
import MotionReveal from '../../components/MotionReveal.vue';
import { useAuthStore } from '../../stores/auth';
import ModuleNavTabs from '../../components/ModuleNavTabs.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: accColsAll,
  displayColumns: accColsDisplay,
  savePersonalConfig: saveAccPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetAccDefault,
  saveAsSystemDefault: saveAccSystem,
  isSavingSystem: isAccSavingSystem,
} = useListColumns('account-list', getListDefaultColumns('account-list'));

import { SYSTEM_TABS } from './system-tabs';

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
    errorMessage.value = formatApiError(error, '更新失败');
  }
}

async function toggleAdmin(row: AccountPublic) {
  try {
    await patchAccount(row.id, { isAdmin: !row.isAdmin, rowVersion: row.rowVersion });
    await load();
  } catch (error) {
    errorMessage.value = formatApiError(error, '更新失败');
  }
}

async function onDelete(row: AccountPublic) {
  try {
    await ElMessageBox.confirm(
      `删除账号 ${row.displayName || row.username} 后将撤销其所有会话并清空权限，历史业务数据中的归属人记录仍会保留。确认删除？`,
      '删除账号确认',
      { type: 'warning', confirmButtonText: '确认删除', confirmButtonClass: 'el-button--danger' },
    );
    await deleteAccount(row.id, row.rowVersion);
    ElMessage.success('账号已删除');
    await load();
  } catch (error) {
    if (error !== 'cancel') {
      errorMessage.value = formatApiError(error, '删除失败');
    }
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
    errorMessage.value = formatApiError(error, '重置失败');
  }
}

function openPermissions(row: AccountPublic) {
  const cloned = structuredClone(row);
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

function onModuleViewChange(permission: AccountPublic['permissions'][number], enabled: boolean) {
  if (!permissionTarget.value || enabled) return;
  permission.canEdit = false;
  permission.canArchive = false;
  if (permission.module !== 'contract') return;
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
    errorMessage.value = formatApiError(error, '权限保存失败');
  }
}

</script>

<template>
  <div class="accounts-page">
    <ModuleNavTabs :tabs="SYSTEM_TABS" />
    <header class="page-head">
      <div>
        <h1>账号管理</h1>
        <p class="hint">统一管理团队成员账号、密码与模块级访问权限</p>
      </div>
      <div style="display: flex; gap: 8px;">
        <ListColumnSettingPopover
          :all-columns="accColsAll"
          :is-saving-system="isAccSavingSystem"
          @save-personal="saveAccPersonal"
          @reset-default="resetAccDefault"
          @save-system="saveAccSystem"
        />
        <el-button type="primary" data-testid="account-create" @click="openCreate">
          <el-icon class="btn-icon"><Plus /></el-icon>新建账号
        </el-button>
      </div>
    </header>

    <el-card class="list-card">
      <el-alert
        v-if="errorMessage"
        :title="errorMessage"
        type="error"
        :closable="false"
        show-icon
      />

      <MotionReveal :content-key="loading ? 'loading' : String(accounts.length)">
        <el-skeleton v-if="loading" :rows="4" animated />
        <el-empty
          v-else-if="accounts.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '暂无账号')"
        />
        <ListTable
          table-id="accounts"
          :save-width="saveDraggedWidth" v-else :data="accounts" class="accounts-table">
          <template v-for="col in accColsDisplay" :key="col.key">
            <ListTableColumn
              v-if="col.key === 'username'"
              prop="username"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 140"
              :resize-min-width="col.minWidth"
            />
            <ListTableColumn
              v-else-if="col.key === 'displayName'"
              prop="displayName"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 140"
              :resize-min-width="col.minWidth"
            />
            <ListTableColumn
              field="role"
              :value="(row) => row.isAdmin ? '管理员' : '普通成员'"
              v-else-if="col.key === 'role'"
              :label="col.title"
              :width="col.width || 110"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag v-if="row.isAdmin" type="primary" size="small" effect="light">管理员</el-tag>
                <span v-else class="text-muted">普通成员</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="status"
              :value="(row) => row.isActive ? '有效' : '停用'"
              v-else-if="col.key === 'status'"
              :label="col.title"
              :width="col.width || 90"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag :type="row.isActive ? 'success' : 'info'" size="small" effect="light">
                  {{ row.isActive ? '有效' : '停用' }}
                </el-tag>
              </template>
            </ListTableColumn>
          </template>
          <el-table-column label="操作" width="340" align="right">
            <template #default="{ row }">
              <div class="account-actions">
                <el-button link type="primary" @click="toggleActive(row)">{{
                  row.isActive ? '停用' : '启用'
                }}</el-button>
                <el-button link type="primary" @click="toggleAdmin(row)">{{
                  row.isAdmin ? '取消管理员' : '设为管理员'
                }}</el-button>
                <el-button link type="primary" @click="onReset(row)">重置密码</el-button>
                <el-button link type="primary" @click="openPermissions(row)">权限</el-button>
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
        </ListTable>
      </MotionReveal>
    </el-card>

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
              @change="onModuleViewChange(row, Boolean($event))"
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
              :disabled="!supportsModuleArchive(row.module) || !row.canEdit || !row.canView"
              :data-testid="`perm-${row.module}-archive`"
          /></template>
        </el-table-column>
      </el-table>
      <p class="permission-note">
        月度利润：查看同时开放月度利润和品牌与单品贡献，可读取完整经营金额；编辑可录入和确认月费用，无归档操作。库存与售后统计仍需对应模块查看权限。
      </p>
      <p class="permission-note">
        RFM 和销售成交分析跟随合同查看及合同金额权限，买方视角另需甲方查看权限；采购成本分析跟随采购查看权限。
      </p>

      <section
        v-if="permissionTarget?.contractFieldPermissions"
        class="contract-field-permissions"
        data-testid="contract-field-permissions"
      >
        <h3>合同字段细粒度开关</h3>
        <p>控制该账号在有合同查看权限时，是否进一步允许查看敏感金额、甲方和回款状态。</p>
        <div class="field-switches">
          <label
            >合同金额
            <el-switch
              v-model="permissionTarget.contractFieldPermissions.canViewAmount"
              :disabled="
                !permissionTarget.permissions.find((item) => item.module === 'contract')?.canView
              "
              data-testid="perm-contract-field-amount"
            />
          </label>
          <label
            >实际合同额
            <el-switch
              v-model="permissionTarget.contractFieldPermissions.canViewActualAmount"
              :disabled="
                !permissionTarget.permissions.find((item) => item.module === 'contract')?.canView
              "
              data-testid="perm-contract-field-actual-amount"
            />
          </label>
          <label
            >合同甲方
            <el-switch
              v-model="permissionTarget.contractFieldPermissions.canViewBuyer"
              :disabled="
                !permissionTarget.permissions.find((item) => item.module === 'contract')?.canView
              "
              data-testid="perm-contract-field-buyer"
            />
          </label>
          <label
            >回款状态
            <el-switch
              v-model="permissionTarget.contractFieldPermissions.canViewPaymentStatus"
              :disabled="
                !permissionTarget.permissions.find((item) => item.module === 'contract')?.canView
              "
              data-testid="perm-contract-field-payment-status"
            />
          </label>
        </div>
      </section>

      <template #footer>
        <el-button @click="permissionTarget = null">取消</el-button>
        <el-button type="primary" data-testid="perm-save" @click="savePermissions">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.accounts-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  flex-wrap: wrap;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.page-head h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.03em;
}

.hint {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.btn-icon {
  margin-right: 4px;
}

.list-card {
  --el-card-border-color: var(--rd-line);
  --el-card-border-radius: var(--rd-radius-lg);
  --el-card-padding: 16px 20px;
}

.accounts-table {
  width: 100%;
}

.text-muted {
  color: var(--rd-muted);
  font-size: 13px;
}

.account-actions {
  display: inline-flex;
  gap: 6px;
  align-items: center;
}

.contract-field-permissions {
  margin-top: 18px;
  padding: 16px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-surface-subtle);
}

.contract-field-permissions h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.contract-field-permissions p {
  margin: 6px 0 14px;
  color: var(--rd-muted);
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
  font-size: 13px;
  color: var(--rd-ink-soft);
}
@media (max-width: 640px) {
  .field-switches { grid-template-columns: 1fr; }
}
</style>
