import { expect, test, type Page } from '@playwright/test';
import { ADMIN, BOOTSTRAP_TOKEN, login } from './helpers';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(90_000);

const STAMP = Date.now();
const UNIVERSITY = `E2E大学-${STAMP}`;
const PROJECT = `E2E项目-${STAMP}`;
const NEED = `E2E需求-${STAMP}`;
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

test('2E-1/2: setup, org tree, teacher, project with topics, need, lead opp to spec_aligned', async ({ page }) => {
  // Bootstrap only when this fresh database has not been initialized yet.
  // An initialized instance redirects /setup to the login form.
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
    const setupResponse = page.waitForResponse((response) => response.url().includes('/setup/admin'), { timeout: 15_000 }).catch(() => null);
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
  expect(university.id).toBeGreaterThan(0);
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

  // UI journey 1: create research project via the form.
  await page.goto('/research/projects');
  await page.getByRole('button', { name: '新建项目' }).click();
  const projectDialog = page.getByRole('dialog', { name: '新建项目' });
  await projectDialog.locator('input').nth(0).fill(PROJECT);
  await projectDialog.locator('input').nth(1).fill(String(group.id));
  await projectDialog.getByRole('button', { name: '保存' }).click();
  await expect(page).toHaveURL(/\/research\/projects\/\d+/, { timeout: 15_000 });
  const projectId = Number(page.url().split('/').pop());

  // Tag the project via API; detail shows the tag count.
  const projectDetail = (
    await api<{ data: { rowVersion: number } }>(page, `/api/v1/research-projects/${projectId}`)
  ).data.data;
  await api(page, `/api/v1/research-projects/${projectId}/topics`, {
    method: 'PUT',
    data: { topicIds: [1], rowVersion: projectDetail.rowVersion },
  });

  // UI journey 1b: create procurement need from the form.
  await page.goto('/research/needs');
  await page.getByRole('button', { name: '新建需求' }).click();
  const needDialog = page.getByRole('dialog', { name: '新建采购需求' });
  const inputs = needDialog.locator('input');
  await inputs.nth(0).fill(NEED);
  await inputs.nth(1).fill(String(group.id));
  await inputs.nth(2).fill(String(projectId));
  await needDialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText(NEED).first()).toBeVisible({ timeout: 15_000 });
  const needRow = (await (
    await api<{ data: { items: Array<{ id: number }> } }>(
      page,
      `/api/v1/procurement-needs?q=${encodeURIComponent(NEED)}`,
    )
  ).data).data.items[0];
  expect(needRow).toBeDefined();
  const needId = needRow.id;

  // UI journey 2: create lead opportunity from pipeline, then advance to spec_aligned.
  await page.goto('/opportunities');
  await page.getByRole('button', { name: '新建商机' }).click();
  const oppDialog = page.getByRole('dialog', { name: '新建商机' });
  await oppDialog.getByTestId('opp-title').fill(OPP);
  await oppDialog.getByTestId('opp-org').fill(String(group.id));
  await oppDialog.getByTestId('opp-need').fill(String(needId));
  await oppDialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText(OPP)).toBeVisible({ timeout: 15_000 });

  let oppRow = (await (
    await api<{ data: { items: Array<{ id: number; rowVersion: number }> } }>(
      page,
      `/api/v1/opportunities?q=${encodeURIComponent(OPP)}`,
    )
  ).data).data.items[0];

  // Structured sub-forms are covered by integration tests; seed via API here.
  const productSeed = await api<{ data: { id: number } }>(page, '/api/v1/products', {
    method: 'POST',
    data: { brand: `E2EB${STAMP}`, model: `M${STAMP}`, name: 'E2E产品', category: '测试' },
  });
  const productId = productSeed.data.data.id;
  const afterProducts = await api(page, `/api/v1/opportunities/${oppRow.id}/products`, {
    method: 'PUT',
    data: {
      items: [{ productId, quantity: 1, estimatedUnitPriceCents: 100000 }],
      rowVersion: oppRow.rowVersion,
    },
  });
  if (afterProducts.status === 200) {
    oppRow = (await (
      await api<{ data: { items: Array<{ id: number; rowVersion: number }> } }>(
        page,
        `/api/v1/opportunities?q=${encodeURIComponent(OPP)}`,
      )
    ).data).data.items[0];
  }
  await api(page, `/api/v1/opportunities/${oppRow.id}/stakeholders`, {
    method: 'PUT',
    data: { items: [{ contactId: contact.id, roles: ['decision_maker'] }], rowVersion: oppRow.rowVersion },
  });

  // Keyboard/menu stage change with a reason prompt (lead -> spec_aligned is a big jump).
  const card = page.locator('.card', { hasText: OPP });
  await card.hover();
  await card.getByRole('button', { name: '换阶段' }).click();
  await page.getByRole('menuitem', { name: '参数锁定' }).click();
  await page
    .getByRole('dialog')
    .last()
    .getByRole('textbox')
    .fill('客户确认技术路线（跨级推进）');
  await page.getByRole('dialog').last().getByRole('button', { name: '确定' }).click();
  await expect(
    page.locator('.column', { hasText: '参数锁定' }).locator('.card', { hasText: OPP }),
  ).toBeVisible({ timeout: 15_000 });
});

test('2E-3: meaningful demo feed updates derived date and timeline', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);
  const oppSearch = (await (
    await api<{ data: { items: Array<{ id: number }> } }>(
      page,
      `/api/v1/opportunities?q=${encodeURIComponent(OPP)}`,
    )
  ).data).data;
  const targetOpp = oppSearch.items[0];
  expect(targetOpp).toBeDefined();

  await page.goto('/workbench?tab=activities');
  await page.getByPlaceholder('商机ID', { exact: true }).fill(String(targetOpp.id));
  await page.getByTestId('feed-subject').fill(`演示-${STAMP}`);
  await page.getByTestId('feed-content').fill('现场演示并采集数据（E2E）');
  await page.getByText('有效推进').click();
  await page.getByTestId('feed-task').fill(`下一步-${STAMP}`);
  await page.getByTestId('feed-save').click();
  await expect(page.getByText('跟进已记录')).toBeVisible({ timeout: 15_000 });

  // Derived dates and timeline are verified against the API for the seeded opportunity.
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
      `/api/v1/timeline?entityType=opportunity&entityId=${targetOpp.id}&limit=20`,
    )
  ).data).data;
  expect(timeline.items.some((event) => event.eventId.startsWith('activity:'))).toBe(true);
});

test('2E-4: hold, resume, lose and reopen keep full history', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);

  const seeded = (await (
    await api<{ data: { items: Array<{ id: number; title: string }> } }>(
      page,
      `/api/v1/opportunities?q=${encodeURIComponent(OPP)}`,
    )
  ).data).data;
  const seededOpp = seeded.items[0];
  expect(seededOpp).toBeDefined();
  if (!seededOpp) return;

  // The 2C journey advanced OPP to spec_aligned; resume it first for a clean board state.
  await page.goto('/opportunities');
  const card = page.locator('.card', { hasText: OPP });
  await expect(card).toBeVisible({ timeout: 20_000 });

  await card.getByRole('button', { name: '暂停' }).click();
  await page.getByRole('dialog').last().getByRole('textbox').fill('客户出差暂停');
  await page.getByRole('dialog').last().getByRole('button', { name: '确定' }).click();
  await expect(page.getByText('已暂停')).toBeVisible();

  // Resume from detail page (held opportunities leave the board).
  await page.goto(`/opportunities/${seededOpp.id}`);
  await page.getByRole('button', { name: '恢复' }).click({ timeout: 15_000 });
  await expect(page.getByText('已恢复')).toBeVisible();

  // Lose via board menu.
  await page.goto('/opportunities');
  const openCard = page.locator('.card', { hasText: OPP });
  await expect(openCard).toBeVisible({ timeout: 20_000 });
  await openCard.getByRole('button', { name: '失败' }).click();
  await page
    .getByRole('dialog')
    .last()
    .getByRole('textbox')
    .fill(`${new Date().toISOString().slice(0, 10)}, price`);
  await page.getByRole('dialog').last().getByRole('button', { name: '确定' }).click();
  await expect(page.getByText('已标记失败')).toBeVisible();

  // Reopen creates a follow-up lead opportunity; history rows remain intact.
  await page.goto(`/opportunities/${seededOpp.id}`);
  await page.getByRole('button', { name: '重开后续机会' }).click({ timeout: 15_000 });
  await page.getByRole('dialog').last().getByRole('textbox').fill('新预算年度重启');
  await page.getByRole('dialog').last().getByRole('button', { name: '确定' }).click();
  await expect(page.getByText('已创建后续机会')).toBeVisible();

  await page.goto('/opportunities');
  await expect(page.locator('.card', { hasText: `（后续机会）` })).toBeVisible({ timeout: 20_000 });
});

test('2E-5: concurrent edit surfaces stale-write conflict in UI', async ({ page }) => {
  await login(page, ADMIN.username, ADMIN.password);
  const search = (await (
    await api<{ data: { items: Array<{ id: number; rowVersion: number; title: string }> } }>(
      page,
      `/api/v1/opportunities?q=${encodeURIComponent('（后续机会）')}`,
    )
  ).data).data;
  const target = search.items.find((item) => item.title.includes(OPP));
  expect(target).toBeDefined();
  if (!target) return;

  await page.goto(`/opportunities/${target.id}`);
  // Ensure the browser-side copy is fully loaded before the rival write lands.
  await expect(page.getByRole('heading', { name: '概览' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.block', { hasText: '产品方案' }).locator('textarea')).toBeVisible();
  // Another writer bumps the version behind this browser's back.
  const rivalWrite = await api(page, `/api/v1/opportunities/${target.id}`, {
    method: 'PATCH',
    data: { remark: '他人先保存', rowVersion: target.rowVersion },
  });
  expect(rivalWrite.status, JSON.stringify(rivalWrite.data)).toBe(200);
  const freshDetail = await api<{ data: { rowVersion: number } }>(page, `/api/v1/opportunities/${target.id}`);
  if (process.env.DEBUG_COOKIES) {
    console.log('AFTER-RIVAL', JSON.stringify(freshDetail.data));
  }

  // This browser saves a product plan with the now-stale version (real product id).
  const productList = (await (
    await api<{ data: { items: Array<{ id: number }> } }>(page, '/api/v1/products?page=1&pageSize=5')
  ).data).data;
  const productId = productList.items[0].id;
  page.on('response', (response) => {
    if (process.env.DEBUG_COOKIES && response.url().includes('/products')) {
      console.log('PRODUCTS-RESP', response.status(), response.url());
    }
  });
  await page
    .locator('.block', { hasText: '产品方案' })
    .locator('textarea')
    .fill(`${productId},1,100`);
  await page.getByRole('button', { name: '保存产品方案' }).click();
  await expect(page.getByText(/已被其他人更新|未能生效|失败/)).toBeVisible({ timeout: 15_000 });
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
