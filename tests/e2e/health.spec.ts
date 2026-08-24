import { test, expect } from '@playwright/test';

test('health endpoint and SPA fallback are available', async ({ page, request }) => {
  const health = await request.get('/api/v1/health');
  expect(health.ok()).toBeTruthy();
  const body = (await health.json()) as { data: { database: string } };
  expect(body.data.database).toBe('reachable');

  const unknownApi = await request.get('/api/v1/missing-route');
  expect(unknownApi.status()).toBe(404);
  const apiBody = (await unknownApi.json()) as { error: { code: string } };
  expect(apiBody.error.code).toBe('NOT_FOUND');

  const spa = await page.goto('/unknown-frontend-route');
  expect(spa?.ok()).toBeTruthy();
  await expect(page.getByText('瑞顶科研仪器 CRM')).toBeVisible();
});
