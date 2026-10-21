import { expect, test, type Page } from '@playwright/test';
import {
  ADMIN,
  BOOTSTRAP_TOKEN,
  EDITOR,
  VIEWER,
  confirmDialog,
  fillTestId,
  login,
  logout,
  openOrgBySearch,
} from './helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(60_000);

async function createOrg(page: Page, name: string, type: string) {
  const typeLabels: Record<string, string> = {
    university: '大学',
    college: '学院',
    research_group: '课题组',
  };
  await page.getByTestId('org-create').click();
  const dialog = page.getByRole('dialog', { name: '新建机构' });
  await dialog.getByTestId('org-name').fill(name);
  await dialog.getByTestId('org-type').click({ force: true });
  await page.getByRole('option', { name: typeLabels[type] ?? type, exact: true }).click();
  await dialog.getByTestId('org-save').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(name).first()).toBeVisible();
}

test('F01-1: empty setup, login, create account and grant permissions', async ({ page }) => {
  await page.goto('/setup');
  await fillTestId(page, 'setup-token', BOOTSTRAP_TOKEN);
  await fillTestId(page, 'setup-username', ADMIN.username);
  await fillTestId(page, 'setup-display-name', ADMIN.displayName);
  await fillTestId(page, 'setup-password', ADMIN.password);
  await fillTestId(page, 'setup-confirm', ADMIN.password);
  await page.getByTestId('setup-submit').click();
  await expect(page.getByRole('button', { name: '登录' })).toBeVisible();

  await login(page, ADMIN.username, ADMIN.password);
  await expect(page.getByRole('button', { name: `${ADMIN.displayName} 管理员` })).toBeVisible();

  await page.getByRole('menuitem', { name: '账号管理' }).click();
  await page.getByRole('button', { name: '新建账号' }).click();
  await fillTestId(page, 'account-username', EDITOR.username);
  await fillTestId(page, 'account-display-name', EDITOR.displayName);
  await fillTestId(page, 'account-temp-password', EDITOR.tempPassword);
  await page.getByTestId('account-save').click();
  await expect(page.getByText(EDITOR.username)).toBeVisible();

  await page
    .getByRole('row', { name: new RegExp(EDITOR.username) })
    .getByRole('button', { name: '权限' })
    .click();
  await page.getByTestId('perm-customer_map-view').click({ force: true });
  await page.getByTestId('perm-customer_map-edit').click({ force: true });
  await page.getByTestId('perm-dashboard-view').click({ force: true });
  await page.getByTestId('permission-save').click();
  await expect(page.getByRole('dialog', { name: '权限设置' })).toBeHidden();
});

test('F01-2: first login forces password change then customer map is reachable', async ({
  page,
}) => {
  await login(page, EDITOR.username, EDITOR.tempPassword);
  await expect(page.getByText('修改临时密码')).toBeVisible();
  await fillTestId(page, 'change-current', EDITOR.tempPassword);
  await fillTestId(page, 'change-new', EDITOR.password);
  await fillTestId(page, 'change-confirm', EDITOR.password);
  await page.getByTestId('change-submit').click();
  await page.getByRole('menuitem', { name: '客户地图' }).click();
  await expect(page.getByTestId('org-create')).toBeVisible();
});

test('F01-3: create university, college, group and a research topic', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);
  await page.getByRole('menuitem', { name: '产品型号' }).click();
  await page.getByRole('button', { name: '研究方向' }).click();
  await page.getByTestId('topic-create').click();
  const topic = page.getByRole('dialog', { name: '新建研究方向' });
  await topic.getByTestId('topic-name').fill('E2E通量观测');
  await topic.getByTestId('topic-save').click();
  await expect(topic).toBeHidden();
  await expect(page.getByText('E2E通量观测').first()).toBeVisible();

  await page.getByRole('menuitem', { name: '客户地图' }).click();
  await createOrg(page, 'E2E生态大学', 'university');
  await page.getByText('E2E生态大学').first().click();
  await createOrg(page, 'E2E环境学院', 'college');
  await page.getByText('E2E环境学院').first().click();
  await createOrg(page, 'E2E课题组', 'research_group');
  await page.getByTestId('org-open-360').click();
  await expect(page.getByTestId('org-detail-type')).toHaveText('课题组');
  await page.getByTestId('org-topics-manage').click();
  await page.getByTestId('org-topics').click();
  await page.getByRole('option', { name: /E2E通量观测/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('org-topics')).toContainText('E2E通量观测');
});

test('F01-4: create contact from organization retains its primary affiliation', async ({
  page,
}) => {
  await login(page, ADMIN.username, ADMIN.password);
  await page.getByRole('menuitem', { name: '客户地图' }).click();
  await openOrgBySearch(page, 'E2E课题组');
  await page.getByTestId('org-open-360').click();
  await page.getByTestId('org-create-contact').click();
  const dialog = page.getByRole('dialog', { name: '新建联系人' });
  await dialog.getByTestId('contact-name').fill('E2E老师');
  await dialog.getByTestId('contact-save').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('contact-table').getByText('E2E老师')).toBeVisible();
  await expect(page.getByTestId('contact-detail')).toBeVisible();
  await expect(page.getByTestId('contact-detail').getByText('主要')).toBeVisible();
  await expect(page.getByTestId('contact-detail').getByText('E2E课题组')).toBeVisible();
});

test('F01-5: view-only account can see but not create organizations', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);
  await page.getByRole('menuitem', { name: '账号管理' }).click();
  await page.getByTestId('account-create').click();
  await fillTestId(page, 'account-username', VIEWER.username);
  await fillTestId(page, 'account-display-name', VIEWER.displayName);
  await fillTestId(page, 'account-temp-password', VIEWER.tempPassword);
  await page.getByTestId('account-save').click();
  await expect(page.getByText(VIEWER.username)).toBeVisible();
  await page
    .getByRole('row', { name: new RegExp(VIEWER.username) })
    .getByRole('button', { name: '权限' })
    .click();
  await page.getByTestId('perm-customer_map-view').click({ force: true });
  await page.getByTestId('permission-save').click();
  await expect(page.getByRole('dialog', { name: '权限设置' })).toBeHidden();
  await logout(page);

  await login(page, VIEWER.username, VIEWER.tempPassword);
  await fillTestId(page, 'change-current', VIEWER.tempPassword);
  await fillTestId(page, 'change-new', VIEWER.password);
  await fillTestId(page, 'change-confirm', VIEWER.password);
  await page.getByTestId('change-submit').click();
  await page.getByRole('menuitem', { name: '客户地图' }).click();
  await expect(page.getByText('E2E生态大学').first()).toBeVisible();
  await expect(page.getByTestId('org-create')).toHaveCount(0);
});

test('F01-6: two browser contexts produce a stale write', async ({ browser }) => {
  const first = await browser.newContext();
  const second = await browser.newContext();
  const pageA = await first.newPage();
  const pageB = await second.newPage();
  await login(pageA, ADMIN.username, ADMIN.password);
  await login(pageB, ADMIN.username, ADMIN.password);
  await pageA.getByRole('menuitem', { name: '客户地图' }).click();
  await createOrg(pageA, 'E2E锁冲突机构', 'university');
  await pageA.getByText('E2E锁冲突机构').first().click();
  await pageB.getByRole('menuitem', { name: '客户地图' }).click();
  await pageB.getByText('E2E锁冲突机构').first().click();
  await pageA.getByTestId('org-open-360').click();
  await pageB.getByTestId('org-open-360').click();
  await pageA.getByRole('button', { name: '更多操作' }).click();
  await expect(pageA.getByRole('menuitem', { name: '归档机构' })).toBeVisible();
  await pageB.getByRole('button', { name: '更多操作' }).click();
  await expect(pageB.getByRole('menuitem', { name: '归档机构' })).toBeVisible();
  await pageA.getByRole('menuitem', { name: '归档机构' }).click();
  await pageA.getByRole('button', { name: '更多操作' }).click();
  await expect(pageA.getByRole('menuitem', { name: '恢复机构' })).toBeVisible();
  await pageB.getByRole('menuitem', { name: '归档机构' }).click();
  await expect(pageB.getByText('数据已被其他人更新')).toBeVisible();
  await first.close();
  await second.close();
});

test('F01-7: admin previews and merges duplicate organizations', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);
  await page.getByRole('menuitem', { name: '客户地图' }).click();
  await createOrg(page, 'E2E合并来源', 'university');
  await page.getByTestId('org-open-360').click();
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('menuitem', { name: '合并机构' }).click();
  const mergeDialog = page.getByRole('dialog', { name: '合并机构' });
  await mergeDialog.getByPlaceholder('搜索要并入的机构').fill('E2E生态大学');
  await mergeDialog.getByRole('button', { name: '确定' }).click();
  await confirmDialog(page);
  await expect(
    page
      .getByRole('heading', { name: 'E2E生态大学' })
      .or(page.locator('.el-card__header').filter({ hasText: 'E2E生态大学' })),
  ).toBeVisible();
});

test('F01-8: admin can read matching audit logs', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);
  await page.getByRole('menuitem', { name: '系统设置' }).click();
  await page.getByRole('button', { name: '操作记录' }).click();
  await page.getByTestId('audit-action').fill('organization.merge');
  await expect(page.getByTestId('audit-table').getByText('合并机构')).toBeVisible();
});
