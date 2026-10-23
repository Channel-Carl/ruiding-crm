export interface SystemTabItem {
  label: string;
  path: string;
  adminOnly?: boolean;
}

export const SYSTEM_TABS: SystemTabItem[] = [
  { label: 'UI设置', path: '/system/ui', adminOnly: false },
  { label: '账号管理', path: '/system/accounts', adminOnly: true },
  { label: '业务参数', path: '/system/business-parameters', adminOnly: true },
  { label: '操作记录', path: '/system/audit', adminOnly: true },
  { label: '归档中心', path: '/system/archive', adminOnly: true },
];

export function getSystemTabs(isAdmin: boolean): { label: string; path: string }[] {
  return SYSTEM_TABS.filter((tab) => !tab.adminOnly || isAdmin);
}
