import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { ADMIN, ensureBootstrap, login } from './helpers';
import { PERMISSION_MODULES } from '../../shared/src/enums/modules';
import { beijingToday } from '../../shared/src/lib/beijing-time';
import type { CustomerRfmReport } from '../../shared/src/schemas/customer-rfm';
import {
  businessParameterDefinitions,
  type BusinessParameterGroup,
  type BusinessParameterSnapshot,
  type BusinessParameterValue,
} from '../../shared/src/schemas/business-parameters';

const SETTINGS = '/api/v1/system/business-parameters';
test.setTimeout(120_000);

// All fixtures and assertions use the real local API/D1. Each test owns its
// records and restores the parameter values that it changes.
async function api<T>(page: Page, path: string, method = 'GET', data?: unknown) {
  return page.evaluate(
    async ({ path, method, data }) => {
      const response = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: response.status, body: (await response.json()) as { data: T } };
    },
    { path, method, data },
  );
}

async function snapshot(page: Page) {
  const response = await api<BusinessParameterSnapshot>(page, SETTINGS);
  expect(response.status).toBe(200);
  return response.body.data;
}

async function configure(
  page: Page,
  group: BusinessParameterGroup,
  changes: Record<string, BusinessParameterValue>,
) {
  const current = await snapshot(page);
  const result = await api(page, SETTINGS, 'PUT', {
    group,
    changes,
    expectedTokens: Object.fromEntries(
      Object.keys(changes).map((key) => [key, current.tokens[key]]),
    ),
    reason: '桌面验收隔离参数',
    requestId: randomUUID(),
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

async function adminLogin(page: Page) {
  await ensureBootstrap(page);
  await login(page, ADMIN.username, ADMIN.password);
  await expect(page.locator('.user-trigger')).toBeVisible();
}

test('参数恢复初始值、搜索空态、键盘保存及未保存离开提示', async ({ page }) => {
  await adminLogin(page);
  const initial = await snapshot(page);
  const groupValues = Object.fromEntries(
    businessParameterDefinitions
      .filter((d) => d.group === 'notification')
      .map((d) => [d.key, initial.values[d.key]!]),
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await configure(page, 'notification', { 'notification.task_due_days': 9 });
    await page.goto('/system/business-parameters');
    const input = page.locator('[id="notification.task_due_days"]');
    await expect(input).toHaveValue('9');
    await page
      .getByRole('textbox', { name: '搜索参数', exact: true })
      .fill('不存在的参数-acceptance');
    await expect(page.getByText('当前分组没有匹配参数')).toBeVisible();
    await page.getByRole('textbox', { name: '搜索参数', exact: true }).fill('');
    await page.getByRole('button', { name: '恢复本组平台初始值' }).click();
    const defaultDays = businessParameterDefinitions.find(
      (d) => d.key === 'notification.task_due_days',
    )!.defaultValue;
    await expect(input).toHaveValue(String(defaultDays));
    // Reset is a draft action until the user saves it.
    expect((await snapshot(page)).values['notification.task_due_days']).toBe(9);
    await page.getByRole('textbox', { name: '修改原因' }).fill('验收：恢复本组平台初始值');
    await page.getByRole('button', { name: /保存本组 \d+ 项修改/ }).focus();
    await page.keyboard.press('Enter');
    const confirmation = page.locator('.el-message-box:visible');
    await expect(confirmation).toContainText('不改写历史单据');
    await confirmation.getByRole('button', { name: '保存修改', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('参数已保存', { exact: true })).toBeVisible();
    await page.reload();
    await expect(input).toHaveValue(String(defaultDays));
    const reset = await snapshot(page);
    for (const definition of businessParameterDefinitions.filter(
      (d) => d.group === 'notification',
    )) {
      expect(reset.values[definition.key]).toEqual(definition.defaultValue);
    }
    await input.fill('11');
    await page.getByRole('button', { name: '查看修改记录' }).click();
    await expect(page.locator('.el-message-box:visible')).toContainText('尚未保存');
    await page.getByRole('button', { name: '继续编辑', exact: true }).click();
    await expect(input).toHaveValue('11');
    await page.getByRole('button', { name: '查看修改记录' }).click();
    await page.getByRole('button', { name: '放弃修改并离开' }).click();
    await expect(page).toHaveURL(/\/system\/audit/);
    expect((await snapshot(page)).values['notification.task_due_days']).toEqual(defaultDays);
    expect(errors).toEqual([]);
  } finally {
    await configure(page, 'notification', groupValues);
  }
});

test('普通账号可用授权业务、不可管理参数，撤权后的下一业务请求被拒绝', async ({
  page,
  browser,
}) => {
  await adminLogin(page);
  const username = `parameter.viewer.${Date.now()}`;
  const temporaryPassword = 'TempPassword12';
  const create = await api<{ id: number }>(page, '/api/v1/system/accounts', 'POST', {
    username,
    displayName: '参数验收普通账号',
    temporaryPassword,
  });
  expect(create.status).toBe(201);
  const accounts = await api<Array<{ id: number; username: string; rowVersion: number }>>(
    page,
    '/api/v1/system/accounts',
  );
  const account = accounts.body.data.find((item) => item.username === username)!;
  expect(account).toBeDefined();
  const grant = await api(page, `/api/v1/system/accounts/${account.id}/permissions`, 'PUT', {
    rowVersion: account.rowVersion,
    permissions: PERMISSION_MODULES.map((module) => ({
      module,
      canView: module === 'customer_map',
      canEdit: false,
      canArchive: false,
    })),
  });
  expect(grant.status).toBe(200);
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:8788' });
  try {
    const viewer = await context.newPage();
    await login(viewer, username, temporaryPassword);
    await expect(viewer.getByText('修改临时密码')).toBeVisible();
    await viewer.getByTestId('change-current').fill(temporaryPassword);
    await viewer.getByTestId('change-new').fill('AcceptancePass123!');
    await viewer.getByTestId('change-confirm').fill('AcceptancePass123!');
    await viewer.getByTestId('change-submit').click();
    await viewer.goto('/contacts');
    await expect(viewer.getByRole('heading', { name: '联系人', exact: true })).toBeVisible();
    expect((await api(viewer, '/api/v1/contacts')).status).toBe(200);
    expect((await api(viewer, SETTINGS)).status).toBe(403);
    expect((await api(viewer, SETTINGS, 'PUT', {})).status).toBe(403);
    await viewer.goto('/system/business-parameters');
    await expect(viewer).not.toHaveURL(/\/system\/business-parameters/);
    await expect(viewer.getByRole('heading', { name: '业务参数', exact: true })).toHaveCount(0);
    const effective = await api<{ values: Record<string, unknown> }>(
      viewer,
      '/api/v1/business-parameters/effective',
    );
    expect(effective.status).toBe(200);
    const latest = await api<Array<{ id: number; rowVersion: number }>>(
      page,
      '/api/v1/system/accounts',
    );
    const revoke = await api(page, `/api/v1/system/accounts/${account.id}/permissions`, 'PUT', {
      rowVersion: latest.body.data.find((item) => item.id === account.id)!.rowVersion,
      permissions: PERMISSION_MODULES.map((module) => ({
        module,
        canView: false,
        canEdit: false,
        canArchive: false,
      })),
    });
    expect(revoke.status).toBe(200);
    expect((await api(viewer, '/api/v1/contacts')).status).toBe(403);
  } finally {
    await context.close();
  }
});

test('RFM真实签约数据按平台观察期、客户视角及金额单位保持卡片图表明细一致', async ({ page }) => {
  await adminLogin(page);
  const initial = await snapshot(page);
  const suffix = randomUUID();
  const today = beijingToday();
  const amountCents = 1_234_567;
  const orgs: Array<{ id: number; name: string }> = [];
  for (const role of ['最终用户', '买方']) {
    const name = `${role}验收-${suffix}`;
    const response = await api<{ id: number }>(page, '/api/v1/organization-units', 'POST', {
      type: 'university',
      name,
    });
    expect(response.status).toBe(201);
    orgs.push({ id: response.body.data.id, name });
  }
  const product = await api<{ id: number }>(page, '/api/v1/products', 'POST', {
    brand: `RFM验收-${suffix}`,
    model: 'RFM',
    name: '分析测试产品',
    category: '测试',
    inventoryMode: 'serial',
  });
  expect(product.status).toBe(201);
  const contract = await api<{ id: number }>(page, '/api/v1/contracts', 'POST', {
    title: `RFM验收-${suffix}`,
    amountCents,
    opportunityIds: [],
  });
  expect(contract.status).toBe(201);
  const contractPath = `/api/v1/contracts/${contract.body.data.id}`;
  const version = async () =>
    (await api<{ rowVersion: number }>(page, contractPath)).body.data.rowVersion;
  expect(
    (
      await api(page, `${contractPath}/parties`, 'PUT', {
        rowVersion: await version(),
        parties: orgs.map((org, index) => ({
          organizationUnitId: org.id,
          nameSnapshot: org.name,
          role: index === 0 ? 'end_user' : 'buyer',
        })),
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await api(page, `${contractPath}/items`, 'PUT', {
        rowVersion: await version(),
        items: [
          {
            seqNo: 1,
            productId: product.body.data.id,
            brandSnapshot: 'RFM',
            modelSnapshot: 'RFM',
            description: '分析验收',
            quantity: 1,
            unitPriceCents: amountCents,
          },
        ],
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await api(page, `${contractPath}/payment-installments`, 'PUT', {
        rowVersion: await version(),
        items: [{ seqNo: 1, name: '全款', dueDate: today, amountCents }],
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await api(page, `${contractPath}/sign`, 'POST', {
        rowVersion: await version(),
        signDate: today,
        markLinkedOpportunitiesWon: false,
      })
    ).status,
  ).toBe(200);
  try {
    await configure(page, 'display', { 'display.amount_unit': 'wan', 'display.decimals': 1 });
    await configure(page, 'analysis', {
      'analysis.rfm_party_role': 'end_user',
      'analysis.rfm_period_months': 1,
    });
    await page.goto('/customer-rfm');
    await page.getByRole('textbox', { name: '搜索客户', exact: true }).fill(suffix);
    const waitForReport = (partyRole: 'end_user' | 'buyer') =>
      page.waitForResponse(
        (response) => {
          const url = new URL(response.url());
          return (
            url.pathname === '/api/v1/customer-rfm' &&
            url.searchParams.get('q') === suffix &&
            url.searchParams.get('partyRole') === partyRole &&
            response.status() === 200
          );
        },
        { timeout: 15_000 },
      );
    const first = waitForReport('end_user');
    await page.getByRole('textbox', { name: '搜索客户', exact: true }).press('Enter');
    const firstReport = (await (await first).json()).data as CustomerRfmReport;
    expect(firstReport.endDate).toBe(today);
    const expectedStart = new Date(`${today}T00:00:00Z`);
    expectedStart.setUTCMonth(expectedStart.getUTCMonth() - 1);
    expectedStart.setUTCDate(expectedStart.getUTCDate() + 1);
    expect(firstReport.startDate).toBe(expectedStart.toISOString().slice(0, 10));
    expect(firstReport.summary.monetaryCents).toBe(amountCents);
    const verify = async (name: string, report: CustomerRfmReport) => {
      expect(report.summary.customerCount).toBe(1);
      expect(report.summary.contractCount).toBe(1);
      expect(report.items[0]!.name).toBe(name);
      await expect(page.locator('.metric-value').nth(0)).toContainText('1');
      await expect(page.locator('.metric-value.amount')).toContainText(/1\.2\s*万元/);
      await expect(page.locator('.stat-mini-val.amount')).toContainText(/1\.2\s*万元/);
      await expect(page.locator('.rfm-table')).toContainText(name);
      await expect(page.locator('.rfm-table')).toContainText(/1\.2\s*万元/);
      await expect(page.locator('.bubble-dot')).toHaveCount(1);
      await expect(page.locator('.bubble-dot title')).toContainText(name);
      await expect(page.locator('.bubble-dot title')).toContainText(/1\.2\s*万元/);
    };
    await verify(orgs[0]!.name, firstReport);
    const buyerResponse = waitForReport('buyer');
    await page
      .getByRole('radiogroup', { name: '客户归属视角' })
      .getByText('买方', { exact: true })
      .click();
    await expect(page.getByRole('radio', { name: '买方', exact: true })).toBeChecked();
    const buyerReport = (await (await buyerResponse).json()).data as CustomerRfmReport;
    expect(buyerReport.summary.monetaryCents).toBe(amountCents);
    await verify(orgs[1]!.name, buyerReport);
    // The SVG bubble is also a keyboard entry into the real customer details.
    const details = page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/v1/customer-rfm/details' && r.status() === 200,
    );
    await page.locator('.bubble-dot').focus();
    await page.keyboard.press('Enter');
    const detail = await details;
    expect(new URL(detail.url()).searchParams.get('customerId')).toBe(String(orgs[1]!.id));
    await expect(page.getByRole('dialog')).toContainText(orgs[1]!.name);
  } finally {
    await configure(page, 'display', {
      'display.amount_unit': initial.values['display.amount_unit']!,
      'display.decimals': initial.values['display.decimals']!,
    });
    await configure(page, 'analysis', {
      'analysis.rfm_party_role': initial.values['analysis.rfm_party_role']!,
      'analysis.rfm_period_months': initial.values['analysis.rfm_period_months']!,
    });
  }
});

test('采购平台币种只带入新单，已有草稿和明细币种保持不变', async ({ page }) => {
  await adminLogin(page);
  const original = (await snapshot(page)).values['procurement.default_currency']!;
  const suffix = randomUUID();
  try {
    const supplier = await api<{ id: number }>(page, '/api/v1/suppliers', 'POST', {
      name: `币种验收-${suffix}`,
    });
    expect(supplier.status).toBe(201);
    const product = await api<{ id: number }>(page, '/api/v1/products', 'POST', {
      brand: `参数验收-${suffix}`,
      model: '采购币种',
      name: '采购币种验收产品',
      category: '测试',
      inventoryMode: 'serial',
    });
    expect(product.status).toBe(201);
    const purchase = await api<{ id: number }>(page, '/api/v1/purchase-orders', 'POST', {
      supplierId: supplier.body.data.id,
      currency: 'CNY',
      fxRate: 100_000_000,
      expectedDeliveryDate: '2026-12-31',
      remark: '币种历史保护验收',
      items: [
        {
          productId: product.body.data.id,
          orderedQuantity: 1,
          unitPriceCents: 123456,
          currency: 'CNY',
          fxRate: 100_000_000,
        },
      ],
    });
    expect(purchase.status, JSON.stringify(purchase.body)).toBe(201);
    const before = await api(page, `/api/v1/purchase-orders/${purchase.body.data.id}`);
    await configure(page, 'delivery', { 'procurement.default_currency': 'USD' });
    await page.goto('/purchase-orders');
    await page.getByRole('button', { name: '新建采购单', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: '新建采购单', exact: true });
    await expect(
      createDialog.locator('.el-form-item').filter({ hasText: '采购币种' }),
    ).toContainText('USD');
    await expect(createDialog.getByPlaceholder('USD 单价（必填）')).toBeVisible();
    await expect(
      createDialog.getByText('选填；进口设备可留空，等设备到货后再修改核算'),
    ).toBeVisible();
    await createDialog.getByRole('button', { name: '取消', exact: true }).click();
    const after = await api(page, `/api/v1/purchase-orders/${purchase.body.data.id}`);
    expect(after.body.data).toEqual(before.body.data);
    const row = page.locator('.el-table__body tr').filter({ hasText: '币种历史保护验收' });
    await row.getByRole('button', { name: '修改', exact: true }).click();
    const edit = page.getByRole('dialog', { name: /修改采购单/ });
    await expect(edit.locator('.el-form-item').filter({ hasText: '采购币种' })).toContainText(
      'CNY',
    );
  } finally {
    await configure(page, 'delivery', { 'procurement.default_currency': original });
  }
});
