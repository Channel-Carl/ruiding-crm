import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { ADMIN, ensureBootstrap, login } from './helpers';
import type { BusinessParameterSnapshot } from '../../shared/src/schemas/business-parameters';

test.setTimeout(180_000);
const PATH = '/api/v1/system/business-parameters';
async function api(page: Page, path: string, method = 'GET', data?: unknown) {
  return page.evaluate(
    async ({ path, method, data }) => {
      const response = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, method, data },
  );
}
async function configure(page: Page, group: string, changes: Record<string, unknown>) {
  const current = await api(page, PATH);
  expect(current.status).toBe(200);
  const snapshot = current.body.data as BusinessParameterSnapshot;
  const result = await api(page, PATH, 'PUT', {
    group,
    changes,
    expectedTokens: Object.fromEntries(
      Object.keys(changes).map((key) => [key, snapshot.tokens[key]]),
    ),
    reason: '隔离E2E配置',
    requestId: randomUUID(),
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}
async function chooseGroup(page: Page, label: string) {
  await page.getByRole('combobox', { name: '参数分组' }).focus();
  await page.getByRole('combobox', { name: '参数分组' }).press('Enter');
  await page.getByRole('option', { name: label, exact: true }).click();
}
async function saveGroup(page: Page) {
  await page.getByRole('textbox', { name: '修改原因' }).fill('E2E验证保存与并发');
  await page.getByRole('button', { name: /保存本组 \d+ 项修改/ }).click();
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
}
test('真实业务参数：保存刷新、CAS、字段要求、RFM覆盖、风险与金额展示', async ({ page }) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  await page.goto('/system/business-parameters');
  await expect(page.getByRole('heading', { name: '业务参数', exact: true })).toBeVisible();
  await expect(page.locator('[id="notification.task_due_days"]')).toBeVisible();
  await page.locator('[id="notification.task_due_days"]').fill('3');
  await saveGroup(page);
  await expect(page.getByText('参数已保存', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('[id="notification.task_due_days"]')).toHaveValue('3');
  // Real validation rejection cannot mutate the saved value.
  const invalid = await api(page, PATH, 'PUT', {
    group: 'notification',
    changes: { 'notification.task_due_days': -1 },
    expectedTokens: {
      'notification.task_due_days': (await api(page, PATH)).body.data.tokens[
        'notification.task_due_days'
      ],
    },
    reason: 'invalid',
    requestId: randomUUID(),
  });
  expect(invalid.status).toBe(422);
  expect((await api(page, PATH)).body.data.values['notification.task_due_days']).toBe(3);
  const second = await page.context().newPage();
  await second.goto('/system/business-parameters');
  await expect(second.locator('[id="notification.task_due_days"]')).toHaveValue('3');
  await page.locator('[id="notification.task_due_days"]').fill('4');
  await saveGroup(page);
  await expect(page.getByText('参数已保存', { exact: true })).toBeVisible();
  await second.locator('[id="notification.task_due_days"]').fill('5');
  await saveGroup(second);
  await expect(second.locator('.el-alert--error')).toContainText(/冲突|刷新|变更|修改/);
  expect((await api(page, PATH)).body.data.values['notification.task_due_days']).toBe(4);
  await second.close();
  await configure(page, 'field', { 'field.contact.create.contactMethods': 'required' });
  await page.goto('/contacts');
  await page.getByTestId('contact-create').click();
  await page.getByTestId('contact-name').fill(`参数必填-${Date.now()}`);
  const rejected = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/contacts') && r.request().method() === 'POST',
  );
  await page.getByTestId('contact-save').click();
  expect((await rejected).status()).toBe(422);
  await expect(page.locator('.el-message--error')).toContainText(/电话|邮箱|微信|必填/);
  await configure(page, 'field', { 'field.contact.create.contactMethods': 'warning' });
  const accepted = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/contacts') && r.request().method() === 'POST',
  );
  await page.getByTestId('contact-save').click();
  expect((await accepted).status()).toBe(201);
  await expect(page.locator('.el-message--warning')).toContainText(/电话|邮箱|微信/);
  await configure(page, 'analysis', { 'analysis.rfm_recent_days': 97 });
  await page.goto('/customer-rfm');
  await page.getByRole('button', { name: '阈值设置' }).click();
  await expect(page.getByRole('spinbutton', { name: '近期成交天数' })).toHaveValue('97');
  await page.getByRole('spinbutton', { name: '近期成交天数' }).fill('61');
  await page.getByRole('button', { name: '应用并保存' }).click();
  await configure(page, 'analysis', { 'analysis.rfm_recent_days': 103 });
  await page.reload();
  await page.getByRole('button', { name: '阈值设置' }).click();
  await expect(page.getByRole('spinbutton', { name: '近期成交天数' })).toHaveValue('61');
  await expect(page.getByText('个人覆盖', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '清除个人覆盖，跟随平台' }).click();
  await expect(page.getByRole('spinbutton', { name: '近期成交天数' })).toHaveValue('103');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await configure(page, 'display', { 'display.amount_unit': 'wan', 'display.decimals': 1 });
  await page.reload();
  await expect(page.locator('.customer-rfm-page').or(page.locator('.rfm-page'))).toContainText(
    '万元',
  );
  await page.screenshot({
    path: 'test-results/business-parameters-rfm-desktop.png',
    fullPage: true,
  });
  await page.goto('/business-risks?kind=contact_stale');
  await expect(page.getByRole('heading', { name: '业务风险', exact: true })).toBeVisible();
  await expect(page.getByText('此项阈值尚未配置，当前不启用风险判断')).toBeVisible();
  await configure(page, 'customer', { 'customer.inactive_days': 30 });
  await page.reload();
  await expect(page.locator('.el-table')).toContainText(/参数必填/);
  await expect(page.locator('.el-table')).toContainText(/从未|无法判断|未联系/);
  await page.goto('/system/business-parameters');
  await chooseGroup(page, '统计与显示');
  await page.screenshot({
    path: 'test-results/business-parameters-settings-desktop.png',
    fullPage: true,
  });
});
