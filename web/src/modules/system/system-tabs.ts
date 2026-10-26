export interface SystemTabItem {
  label: string;
  path: string;
  adminOnly?: boolean;
}

export const SYSTEM_TABS: SystemTabItem[] = [
  { label: '账号管理', path: '/system/accounts', adminOnly: true },
  { label: 'UI设置', path: '/system/ui', adminOnly: false },
  { label: '更新日志', path: '/system/releases' },
  { label: '意见反馈', path: '/system/feedback' },
  { label: '数据导出', path: '/system/data-export', adminOnly: false },
  { label: '操作记录', path: '/system/audit', adminOnly: true },
  { label: '归档中心', path: '/system/archive', adminOnly: true },
];

export function getSystemTabs(isAdmin: boolean): { label: string; path: string }[] {
  return SYSTEM_TABS.filter((tab) => !tab.adminOnly || isAdmin);
}
