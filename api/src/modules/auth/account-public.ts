import { PERMISSION_MODULES, type PermissionModule } from '@ruiding/shared';
import type { AccountRow, PermissionRow } from '../../db/repositories/account.repository';

export function toPublicAccount(account: AccountRow, permissions: PermissionRow[]) {
  const byModule = new Map(permissions.map((row) => [row.module, row]));
  const contractPermission = byModule.get('contract');
  return {
    id: account.id,
    username: account.username,
    displayName: account.display_name,
    isAdmin: account.is_admin === 1,
    isActive: account.is_active === 1,
    mustChangePassword: account.must_change_password === 1,
    lastLoginAt: account.last_login_at,
    rowVersion: account.row_version,
    createdAt: account.created_at,
    updatedAt: account.updated_at,
    permissions: PERMISSION_MODULES.map((moduleName) => {
      const row = byModule.get(moduleName);
      return {
        module: moduleName as PermissionModule,
        canView: row?.can_view === 1,
        canEdit: row?.can_edit === 1,
        canArchive: row?.can_archive === 1,
      };
    }),
    contractFieldPermissions: {
      canViewAmount: contractPermission?.can_view_contract_amount === 1,
      canViewActualAmount: contractPermission?.can_view_actual_contract_amount === 1,
      canViewBuyer: contractPermission?.can_view_contract_buyer === 1,
      canViewPaymentStatus: contractPermission?.can_view_payment_status === 1,
    },
  };
}
