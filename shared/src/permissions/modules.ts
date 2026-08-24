import { PERMISSION_MODULES, type PermissionModule } from '../enums/modules';

export interface ModulePermission {
  module: PermissionModule;
  canView: boolean;
  canEdit: boolean;
  canArchive: boolean;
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
