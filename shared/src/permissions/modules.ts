import { PERMISSION_MODULES, type PermissionModule } from '../enums/modules';

export interface ModulePermission {
  module: PermissionModule;
  canView: boolean;
  canEdit: boolean;
  canArchive: boolean;
}

/** Monthly reports and expenses have no archive operation. */
export function supportsModuleArchive(module: PermissionModule): boolean {
  return module !== 'monthly_profit';
}

export function isPermissionModule(value: string): value is PermissionModule {
  return (PERMISSION_MODULES as readonly string[]).includes(value);
}

export function assertViewImpliedByWrite(permission: ModulePermission): boolean {
  if (permission.canEdit || permission.canArchive) {
    return permission.canView;
  }
  return true;
}
