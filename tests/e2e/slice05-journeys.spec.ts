import { expect, test } from '@playwright/test';
import { ADMIN, ensureBootstrap, login } from './helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(120_000);

test('5F-10a: home dashboard widgets render and drill-down opens opportunities', async ({ page }) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);

  await expect(page.getByText('经营看板')).toBeVisible({ timeout: 15_000 });
  const widget = page.locator('.widget-card').filter({ hasText: '活跃商机金额' }).first();
  await expect(widget).toBeVisible({ timeout: 15_000 });
  await widget.click();
  await expect(page).toHaveURL(/\/opportunities/);
  await expect(page.getByRole('main').getByText('商机 Pipeline')).toBeVisible();
});

test('5F-10b: data quality page smoke test', async ({ page }) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);

  await page.goto('/data-quality');
  await expect(page.getByRole('main').getByText('数据质量工作台')).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole('main').getByText('共').or(page.getByRole('main').getByText('当前没有数据质量问题')),
  ).toBeVisible({ timeout: 15_000 });
});

test('5F-10c: system health card visible on home', async ({ page }) => {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);

  await expect(page.getByText('系统状态')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('版本')).toBeVisible();
  await expect(page.getByText('数据库')).toBeVisible();
});
