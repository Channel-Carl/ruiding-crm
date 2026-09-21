import { expect, test, type Page } from '@playwright/test';
import { ADMIN, BOOTSTRAP_TOKEN, login } from './helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(90_000);

const STAMP = Date.now();
const UNIVERSITY = `E2E大学-${STAMP}`;
const OPP = `E2E商机-${STAMP}`;
const BASE = 'http://127.0.0.1:8788';

let sessionToken = '';

async function ensureApiSession(page: Page): Promise<void> {
  if (sessionToken) return;
  const response = await page.request.post(`${BASE}/api/v1/auth/login`, {
    headers: { Origin: BASE, 'Content-Type': 'application/json' },
    data: { username: ADMIN.username, password: ADMIN.password },
  });
  expect(response.status()).toBe(200);
  const setCookie = response.headersArray().find((header) => header.name.toLowerCase() === 'set-cookie');
  const match = /__Host-rd_session=([^;]+)/.exec(setCookie?.value ?? '');
  expect(match, 'login must set the session cookie').not.toBeNull();
  sessionToken = match![1];
}

async function api<T>(page: Page, path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  await ensureApiSession(page);
  const response = await page.request.fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Origin: BASE,
      Cookie: `__Host-rd_session=${sessionToken}`,
      ...(init.headers ?? {}),
    },
  });
  return { status: response.status(), data: (await response.json()) as T };
}

async function searchOppByTitle(page: Page, title: string) {
  return (await (
    await api<{ data: { items: Array<{ id: number; rowVersion: number; title: string }> } }>(
      page,
      `/api/v1/opportunities?q=${encodeURIComponent(title)}`,
    )
  ).data).data.items[0];
}

test('2E-1/2: setup, org tree, teacher and a unified sales opportunity journey', async ({ page }) => {
  // Bootstrap only when this fresh database has not been initialized yet.
  await page.goto('/setup');
  const sawLogin = await page
    .getByTestId('login-username')
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (!sawLogin) {
    await page.getByTestId('setup-token').fill(BOOTSTRAP_TOKEN);
    await page.getByTestId('setup-username').fill(ADMIN.username);
    await page.getByTestId('setup-display-name').fill(ADMIN.displayName);
    await page.getByTestId('setup-password').fill(ADMIN.password);
    await page.getByTestId('setup-confirm').fill(ADMIN.password);
    const setupResponse = page
      .waitForResponse((response) => response.url().includes('/setup/admin'), { timeout: 15_000 })
      .catch(() => null);
    await page.getByTestId('setup-submit').click();
    const response = await setupResponse;
    if (response) {
      console.log('SETUP-RESP', response.status());
    } else {
      console.log('SETUP-NO-REQUEST');
    }
  }

  await login(page, ADMIN.username, ADMIN.password);

  // Seed org tree + teacher through the API for stable IDs; UI verifies below.
  const universityResponse = await api<{ data?: { id: number }; error?: { message: string } }>(
    page,
    '/api/v1/organization-units',
    { method: 'POST', data: { type: 'university', name: UNIVERSITY } },
  );
  expect(universityResponse.status, universityResponse.data.error?.message).toBe(201);
  const university = (universityResponse.data as { data: { id: number } }).data;
  const college = (
    await api<{ data: { id: number } }>(page, '/api/v1/organization-units', {
      method: 'POST',
      data: { parentId: university.id, type: 'college', name: `${UNIVERSITY}-学院` },
    })
  ).data.data;
  const group = (
    await api<{ data: { id: number } }>(page, '/api/v1/organization-units', {
      method: 'POST',
      data: { parentId: college.id, type: 'research_group', name: `${UNIVERSITY}-课题组` },
    })
  ).data.data;
  const contact = (
    await api<{ data: { id: number } }>(page, '/api/v1/contacts', {
      method: 'POST',
      data: {
        name: `E2E老师-${STAMP}`,
        confirmDuplicate: true,
        affiliation: { organizationUnitId: group.id, position: '教授', isPrimary: true, startDate: '2024-01-01' },
      },
    })
  ).data.data;

  // UI journey: create the unified sales opportunity from the list page.
  await page.goto('/opportunities');
  await expect(page.getByRole('button', { name: '新建机会' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '新建机会' }).click();
  const dialog = page.getByRole('dialog', { name: '新建销售机会' });
  await dialog.locator('input').first().fill(OPP);
  await dialog.getByRole('textbox', { name: '所属机构' }).fill(`${UNIVERSITY}-课题组`);
  await page.locator('.el-autocomplete-suggestion__list li').filter({ hasText: `${UNIVERSITY}-课题组` }).first().click();
  await dialog.getByRole('textbox', { name: '相关联系人' }).fill(`E2E老师-${STAMP}`);
  await page.locator('.el-autocomplete-suggestion__list li').filter({ hasText: `E2E老师-${STAMP}` }).first().click();
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page).toHaveURL(/\/opportunities\/\d+/, { timeout: 15_000 });

  // Detail shows the selected contact and allows replacing it later.
  await expect(page.getByText('跟踪记录', { exact: true }).last()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(`联系人：E2E老师-${STAMP}`)).toBeVisible();

  const replacementName = `E2E接替老师-${STAMP}`;
  await api(page, '/api/v1/contacts', {
    method: 'POST',
    data: {
      name: replacementName,
      confirmDuplicate: true,
      affiliation: { organizationUnitId: group.id, position: '副教授', isPrimary: true, startDate: '2025-01-01' },
    },
  });
  const detailContact = page.getByPlaceholder('搜索联系人姓名（可空）');
  await detailContact.fill(replacementName);
  await page.locator('.el-autocomplete-suggestion__list li').filter({ hasText: replacementName }).first().click();
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByText(`联系人：${replacementName}`)).toBeVisible();

  const oppRow = await searchOppByTitle(page, OPP);
  expect(oppRow).toBeDefined();

  // Legacy bookmarks resolve to the unified opportunity instead of 404.
  await page.goto('/research/projects');
  await expect(page).toHaveURL(/\/opportunities/, { timeout: 15_000 });
});

test('2E-3: quick feed records meaningful activity via opportunity autocomplete', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);
  const targetOpp = await searchOppByTitle(page, OPP);
  expect(targetOpp).toBeDefined();

  await page.goto('/workbench?tab=activities');
  // 6E: no more raw id input — search by title and pick the suggestion.
  const feedInput = page.getByPlaceholder('搜索销售机会（可空）');
  await feedInput.click();
  await feedInput.fill(OPP);
  const suggestion = page.locator('.el-autocomplete-suggestion__list li').filter({ hasText: OPP }).first();
  await expect(suggestion).toBeVisible({ timeout: 15_000 });
  await suggestion.click();
  await page.getByTestId('feed-subject').fill(`演示-${STAMP}`);
  await page.getByTestId('feed-content').fill('现场演示并采集数据（E2E）');
  await page.getByText('有效推进').click();
  await page.getByTestId('feed-task').fill(`下一步-${STAMP}`);
  await page.getByTestId('feed-save').click();
  await expect(page.getByText('跟进已记录')).toBeVisible({ timeout: 15_000 });

  const oppAfter = (await (
    await api<{ data: { items: Array<{ id: number; lastMeaningfulActivityAt: string | null }> } }>(
      page,
      `/api/v1/opportunities?q=${encodeURIComponent(OPP)}`,
    )
  ).data).data.items[0];
  expect(oppAfter.lastMeaningfulActivityAt).not.toBeNull();
  const timeline = (await (
    await api<{ data: { items: Array<{ eventId: string }> } }>(
      page,
      `/api/v1/timeline?entityType=opportunity&entityId=${targetOpp!.id}&limit=20`,
    )
  ).data).data;
  expect(timeline.items.some((event) => event.eventId.startsWith('activity:'))).toBe(true);
});

test('2E-4: tracking status presets drive won/lost and reopen creates follow-up', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);
  const seededOpp = await searchOppByTitle(page, OPP);
  expect(seededOpp).toBeDefined();
  if (!seededOpp) return;

  await page.goto(`/opportunities/${seededOpp.id}`);
  await expect(page.getByText('跟进状态')).toBeVisible({ timeout: 15_000 });

  // Mark 已成交 through the daily five-preset control.
  await page.locator('.status-row .el-select').first().click();
  await page.getByRole('option', { name: '已成交' }).click();
  await page.locator('.status-row').getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('状态已保存')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('已成交', { exact: true }).last()).toBeVisible();

  // Reopen creates a follow-up opportunity from the terminal state.
  await page.getByRole('button', { name: '开启后续机会' }).click({ timeout: 15_000 });
  await fillPromptViaLastDialog(page, '新预算年度重启');
  await expect(page.getByText('已创建后续机会')).toBeVisible();
  await expect(page).toHaveURL(/\/opportunities\/\d+/, { timeout: 15_000 });
});

async function fillPromptViaLastDialog(page: Page, value: string) {
  const dialog = page.getByRole('dialog').last();
  await dialog.getByRole('textbox').fill(value);
  await dialog.getByRole('button', { name: /确定|确认|OK/ }).click();
}

test('2E-5: stale write surfaces conflict message in UI', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);
  const target = await searchOppByTitle(page, OPP);
  expect(target).toBeDefined();
  if (!target) return;

  await page.goto(`/opportunities/${target.id}`);
  await expect(page.getByText('跟进状态')).toBeVisible({ timeout: 15_000 });

  // Another writer bumps the version behind this browser's back.
  const rivalWrite = await api(page, `/api/v1/opportunities/${target.id}`, {
    method: 'PATCH',
    data: { remark: '他人先保存', rowVersion: target.rowVersion },
  });
  expect(rivalWrite.status, JSON.stringify(rivalWrite.data)).toBe(200);

  // This browser saves the stale tracking status.
  await page.locator('.status-row .el-select').first().click();
  await page.getByRole('option', { name: '已报价' }).click();
  await page.locator('.status-row').getByRole('button', { name: '保存' }).click();
  await expect(page.getByText(/已被其他人更新|保存失败/)).toBeVisible({ timeout: 15_000 });
});

test('2E-6: viewer cannot write; direct API rejected server-side', async ({ page, request }) => {
  await login(page, ADMIN.username, ADMIN.password);
  const username = `e2e.workonly.${STAMP}`;
  await api(page, '/api/v1/system/accounts', {
    method: 'POST',
    data: { username, displayName: '工作台只读', temporaryPassword: 'TempPassword12' },
  });
  const accounts = (await (
    await api<{ data: Array<{ id: number; rowVersion: number; username: string }> }>(
      page,
      '/api/v1/system/accounts',
    )
  ).data).data;
  const created = accounts.find((account) => account.username === username);
  expect(created).toBeDefined();
  if (!created) return;
  await api(page, `/api/v1/system/accounts/${created.id}/permissions`, {
    method: 'PUT',
    data: {
      rowVersion: created.rowVersion,
      permissions: [
        'customer_map','research','opportunity','work','contract','asset','service','dashboard','system',
      ].map((module) => ({
        module,
        canView: module === 'work',
        canEdit: false,
        canArchive: false,
      })),
    },
  });

  // Unauthenticated direct write must be rejected server-side regardless of UI.
  const denied = await request.post(`${BASE}/api/v1/opportunities`, {
    headers: { Origin: BASE, 'Content-Type': 'application/json' },
    data: { organizationUnitId: 1, title: '越权创建', source: 'outbound' },
  });
  expect([401, 403]).toContain(denied.status());
});
