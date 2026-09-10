import { expect, type Page } from '@playwright/test';

export const BOOTSTRAP_TOKEN = process.env.E2E_BOOTSTRAP_TOKEN || 'e2e-bootstrap-token';
export const ADMIN = {
  username: 'e2e.admin',
  password: 'LocalDevPassw0rd!',
  displayName: 'E2E管理员',
};
export const EDITOR = {
  username: 'e2e.editor',
  tempPassword: 'TempPassword12',
  password: 'ChangedPass1234',
  displayName: 'E2E编辑',
};
export const VIEWER = {
  username: 'e2e.viewer',
  tempPassword: 'TempPassword12',
  password: 'ChangedPass1234',
  displayName: 'E2E只读',
};

export async function fillTestId(page: Page, testId: string, value: string) {
  await page.getByTestId(testId).fill(value);
}

export async function login(page: Page, username: string, password: string) {
  await page.goto('/login');
  const usernameInput = page.getByTestId('login-username');
  await usernameInput.waitFor({ state: 'visible', timeout: 15_000 });
  await page.getByTestId('login-username').fill(username);
  await page.getByTestId('login-password').fill(password);
  await page.getByRole('button', { name: '登录' }).click();
}

/**
 * Bootstraps the admin account when running a spec file standalone against a
 * fresh database. No-op when the instance is already initialized.
 */
export async function ensureBootstrap(page: Page): Promise<void> {
  await page.goto('/setup');
  const sawLogin = await page
    .getByTestId('login-username')
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (sawLogin) return;
  await page.getByTestId('setup-token').fill(BOOTSTRAP_TOKEN);
  await page.getByTestId('setup-username').fill(ADMIN.username);
  await page.getByTestId('setup-display-name').fill(ADMIN.displayName);
  await page.getByTestId('setup-password').fill(ADMIN.password);
  await page.getByTestId('setup-confirm').fill(ADMIN.password);
  await page.getByTestId('setup-submit').click();
}

export async function logout(page: Page) {
  await page.locator('.user-trigger').click();
  await page.getByRole('menuitem', { name: '退出登录' }).click();
  await expect(page.getByRole('button', { name: '登录' })).toBeVisible();
}

export async function confirmDialog(page: Page) {
  const dialog = page.locator('.el-message-box:visible').last();
  await dialog.getByRole('button', { name: /确定|确认|保存|OK/ }).click();
}

export async function fillPrompt(page: Page, value: string) {
  const dialog = page.locator('.el-message-box:visible').last();
  await dialog.getByRole('textbox').fill(value);
  await dialog.getByRole('button', { name: /确定|确认|OK/ }).click();
}

export async function openOrgBySearch(page: Page, name: string) {
  await page.getByPlaceholder('搜索机构、课题组或联系人所在机构').fill(name);
  const hit = page.getByRole('button', { name: new RegExp(name) });
  await expect(hit).toBeVisible();
  await hit.click();
}
