import { expect, test, type Page } from '@playwright/test';
import { ADMIN, BOOTSTRAP_TOKEN, login } from './helpers';

test.describe.configure({ mode: 'serial' });
// 6E: the follow-up journey must work on a real phone-sized viewport.
test.use({ viewport: { width: 375, height: 812 } });
test.setTimeout(90_000);

const STAMP = Date.now();
const BASE = 'http://127.0.0.1:8788';
const OPP_TITLE = `窄屏商机-${STAMP}`;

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
  expect(match).not.toBeNull();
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

async function bootstrap(page: Page): Promise<void> {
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

test('6E narrow screen: opportunity tracking and global search stay usable at 375px', async ({ page }) => {
  await bootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);

  // Seed one organization and one opportunity through the API.
  const org = (
    await api<{ data: { id: number }; error?: { message: string } }>(page, '/api/v1/organization-units', {
      method: 'POST',
      data: { type: 'university', name: `窄屏大学-${STAMP}` },
    })
  ).data.data;
  const created = await api<{ data: { id: number }; error?: { message: string } }>(page, '/api/v1/opportunities', {
    method: 'POST',
    data: {
      organizationUnitId: org.id,
      title: OPP_TITLE,
      source: 'outbound',
      amountCents: 100000,
    },
  });
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  const oppId = created.data.data.id;

  // Open the opportunity detail; the follow-up form must be visible without clipping.
  await page.goto(`/opportunities/${oppId}`);
  await expect(page.getByRole('heading', { name: '跟踪记录' })).toBeVisible({ timeout: 15_000 });
  const textarea = page.locator('.track-form textarea');
  await expect(textarea).toBeVisible();
  const saveButton = page.getByRole('button', { name: '添加跟踪记录' });
  await expect(saveButton).toBeVisible();

  // Fill the tracking note with a next-follow-up datetime and save.
  await textarea.fill(`375px 跟进-${STAMP}`);
  const picker = page.locator('.track-form .el-date-editor input');
  if (await picker.isVisible()) {
    await picker.click();
    await picker.fill(`2030-01-01 09:00`);
    await page.keyboard.press('Enter');
  }
  await saveButton.click();
  await expect(page.getByText('已记录')).toBeVisible({ timeout: 15_000 });

  // Global search stays usable: query the opportunity title and jump to the first hit.
  const searchBox = page.getByTestId('global-search');
  await expect(searchBox).toBeVisible();
  await searchBox.fill(OPP_TITLE);
  const hit = page.locator('.search-hit').filter({ hasText: OPP_TITLE }).first();
  await expect(hit).toBeVisible({ timeout: 15_000 });
  await hit.click();
  await expect(page).toHaveURL(new RegExp(`/opportunities/${oppId}`), { timeout: 15_000 });
});
