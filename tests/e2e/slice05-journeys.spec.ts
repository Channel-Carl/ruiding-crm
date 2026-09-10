import { expect, test } from '@playwright/test';
import { ADMIN, ensureBootstrap, login } from './helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(120_000);

test('5F-10a: home dashboard widgets render and drill-down opens opportunities', async ({
  page,
}) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);

  const widget = page.getByRole('button', { name: /活跃商机金额/ });
  await expect(widget).toBeVisible({ timeout: 15_000 });
  await widget.click();
  await expect(page).toHaveURL(/\/opportunities/);
  await expect(page.getByRole('heading', { name: '销售机会' })).toBeVisible();
});

test('5F-10c: home follow-up and project panels are visible', async ({ page }) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);

  await expect(page.getByRole('heading', { name: '商机转化' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: '近期项目动态' })).toBeVisible();
});
