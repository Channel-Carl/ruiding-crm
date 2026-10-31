import { expect, test } from '@playwright/test';
import { ADMIN, ensureBootstrap, login, logout } from './helpers';
test.use({ actionTimeout: 10_000 });

test('release acknowledgment, private feedback, administrator handling and saved reply', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await ensureBootstrap(page);
  const base = 'http://127.0.0.1:8788';
  const rootLogin = await page.request.post(`${base}/api/v1/auth/login`, {
    headers: { Origin: base },
    data: { username: ADMIN.username, password: ADMIN.password },
  });
  expect(rootLogin.status()).toBe(200);
  const rootCookie = rootLogin.headers()['set-cookie'].split(';')[0];
  const testAdmin = { username: `feedback.admin.${Date.now()}`, password: 'FeedbackAdmin123!' };
  const newAdmin = await page.request.post(`${base}/api/v1/system/accounts`, {
    headers: { Origin: base, Cookie: rootCookie },
    data: {
      username: testAdmin.username,
      displayName: '反馈测试管理员',
      temporaryPassword: testAdmin.password,
      isAdmin: true,
    },
  });
  expect(newAdmin.status()).toBe(201);
  const tempLogin = await page.request.post(`${base}/api/v1/auth/login`, {
    headers: { Origin: base },
    data: testAdmin,
  });
  const tempCookie = tempLogin.headers()['set-cookie'].split(';')[0];
  const changed = await page.request.post(`${base}/api/v1/auth/change-password`, {
    headers: { Origin: base, Cookie: tempCookie },
    data: { currentPassword: testAdmin.password, newPassword: 'FeedbackAdminChanged123!' },
  });
  expect(changed.status()).toBe(200);
  testAdmin.password = 'FeedbackAdminChanged123!';
  await login(page, testAdmin.username, testAdmin.password);
  const popup = page.getByRole('dialog', { name: '系统更新', exact: true });
  await expect(popup).toBeVisible();
  const handling = popup.locator('summary').filter({ hasText: '管理员可以处理反馈' });
  await expect(handling).toBeVisible();
  await expect(popup.getByText('意见反馈中可查看全部提交', { exact: false })).not.toBeVisible();
  await handling.click();
  await expect(popup.getByText('意见反馈中可查看全部提交', { exact: false })).toBeVisible();
  await handling.press('Enter');
  await expect(popup.getByText('意见反馈中可查看全部提交', { exact: false })).not.toBeVisible();
  // A failed read write leaves the dialog visible and allows retry.
  await page.route('**/api/v1/system/releases/read', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'INTERNAL_ERROR', message: 'test-save-failure' },
        requestId: 'req_test',
      }),
    }),
  );
  await popup.getByRole('button', { name: '我知道了' }).click();
  await expect(popup.getByText('test-save-failure')).toBeVisible();
  await page.unroute('**/api/v1/system/releases/read');
  await popup.getByRole('button', { name: '我知道了' }).click();
  await expect(popup).not.toBeVisible();
  await page.reload();
  await expect(page.getByRole('dialog', { name: '系统更新', exact: true })).not.toBeVisible();
  await page.goto('/system/feedback');
  const title = `私有反馈-${Date.now()}`;
  await page.getByRole('button', { name: '提意见 / 报问题', exact: true }).click();
  const create = page.getByRole('dialog', { name: '提意见 / 报问题', exact: true });
  await create
    .locator('.el-form-item')
    .filter({ hasText: '标题' })
    .getByRole('textbox')
    .fill(title);
  await create
    .locator('.el-form-item')
    .filter({ hasText: '详细说明' })
    .getByRole('textbox')
    .fill('本地测试私有正文 PRIVATE_UI_SENTINEL');
  await create.getByRole('button', { name: '提交反馈', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '反馈详情', exact: true });
  await expect(drawer.getByText('本地测试私有正文 PRIVATE_UI_SENTINEL')).toBeVisible();
  await drawer.locator('.el-select__wrapper').click();
  await page.getByRole('option', { name: '已完成', exact: true }).click();
  await drawer
    .locator('.el-form-item')
    .filter({ hasText: '答复或原因' })
    .getByRole('textbox')
    .fill('已在本地测试确认');
  await drawer.getByRole('button', { name: '保存处理结果' }).click();
  await expect(drawer.getByText('已在本地测试确认', { exact: true })).toBeVisible();
  await drawer.locator('.el-drawer__close-btn').click();

  // A second browser using the same account keeps the read fact and can see its own reply.
  const second = await browser.newContext();
  const other = await second.newPage();
  await login(other, testAdmin.username, testAdmin.password);
  await other.waitForURL('http://127.0.0.1:8788/');
  await other.goto('/system/releases');
  await expect(other.getByRole('heading', { name: '更新日志', exact: true })).toBeVisible();
  await expect(other.getByRole('dialog', { name: '系统更新', exact: true })).not.toBeVisible();
  await second.close();
  const apiLogin = await page.request.post(`${base}/api/v1/auth/login`, {
    headers: { Origin: base },
    data: { username: testAdmin.username, password: testAdmin.password },
  });
  expect(apiLogin.status()).toBe(200);
  const cookie = apiLogin.headers()['set-cookie'].split(';')[0];
  const username = `feedback.reader.${Date.now()}`;
  const temp = 'FeedbackTemp123!';
  const created = await page.request.post(`${base}/api/v1/system/accounts`, {
    headers: { Origin: base, Cookie: cookie },
    data: { username, displayName: '反馈测试员工', temporaryPassword: temp, isAdmin: false },
  });
  expect(created.status()).toBe(201);
  await logout(page);
  await expect(page.getByText('PRIVATE_UI_SENTINEL')).not.toBeVisible();
  await login(page, username, temp);
  await page.getByTestId('change-current').fill(temp);
  await page.getByTestId('change-new').fill('FeedbackChanged123!');
  await page.getByTestId('change-confirm').fill('FeedbackChanged123!');
  await page.getByTestId('change-submit').click();
  await expect(popup).toBeVisible();
  await expect(popup.getByText('管理员可以处理反馈', { exact: true })).not.toBeVisible();
  await expect(popup.getByText('意见反馈中可查看全部提交', { exact: false })).not.toBeVisible();
  await popup.getByRole('button', { name: '我知道了' }).click();
  await page.goto('/system/feedback');
  await expect(page.getByRole('heading', { name: '我的反馈', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: title, exact: true })).not.toBeVisible();
  await page.getByRole('button', { name: '提意见 / 报问题', exact: true }).click();
  await create
    .locator('.el-form-item')
    .filter({ hasText: '标题' })
    .getByRole('textbox')
    .fill('普通员工提交');
  await create
    .locator('.el-form-item')
    .filter({ hasText: '详细说明' })
    .getByRole('textbox')
    .fill('普通账号不能看到其他人的反馈');
  await create.getByText('附带最近操作记录', { exact: true }).click();
  await expect(create.getByRole('checkbox', { name: '附带最近操作记录' })).not.toBeChecked();
  await create.getByRole('button', { name: '提交反馈', exact: true }).click();
  await expect(drawer.getByRole('heading', { name: '普通员工提交', exact: true })).toBeVisible();
  await expect(drawer.getByRole('button', { name: '保存处理结果' })).not.toBeVisible();
  await drawer.getByText('最近操作记录（辅助排错）').click();
  await expect(drawer.getByText('提交时未附带操作记录')).toBeVisible();
});
