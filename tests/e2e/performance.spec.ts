import { expect, test, type Page } from '@playwright/test';
import type { ContributionRow, ProfitContribution } from '@ruiding/shared';
import { createScreenshotTopologyGraph } from '../fixtures/global-relations-graph';

const groups: ContributionRow[] = Array.from({ length: 25 }, (_, index) => ({
  key: `brand:${index + 1}`,
  label: `性能品牌${index + 1}`,
  brand: `性能品牌${index + 1}`,
  productId: null,
  salesCents: 10000,
  quantity: 1,
  contractCount: 1,
  procurementCostCents: 5000,
  marginCents: 5000,
  marginRatePct: 50,
  contributionCents: 5000,
  pendingContractCount: 0,
  estimatedContractCount: 0,
  inventoryQuantity: 0,
  inventoryValueCents: 0,
  knownInventoryValueCents: 0,
  pendingInventoryQuantity: 0,
  oldestInboundDate: null,
  repairCaseCount: 0,
  repairAssetCount: 0,
  repeatRepairAssetCount: 0,
  afterSalesCostCents: 0,
  monthly: [],
}));
const contribution: ProfitContribution = {
  visibility: { inventory: true, repairs: true },
  dimension: 'brand',
  startMonth: '2026-01',
  endMonth: '2026-12',
  includeAfterSales: false,
  inventoryAsOf: '2026-10-22',
  summary: {
    salesCents: 250000,
    knownMarginCents: 125000,
    marginCents: 125000,
    contributionCents: 125000,
    contractCount: 25,
    pendingContractCount: 0,
    emptyContractCount: 0,
    inventoryValueCents: 0,
    knownInventoryValueCents: 0,
    pendingInventoryQuantity: 0,
    repairCaseCount: 0,
    repairAssetCount: 0,
    repeatRepairAssetCount: 0,
    monthly: [],
  },
  groups,
  items: groups.slice(0, 20),
  total: 25,
  page: 1,
  pageSize: 20,
};

async function fixtures(page: Page) {
  const reads: URL[] = [];
  const chunks: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/assets/')) chunks.push(request.url());
  });
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    reads.push(url);
    const path = url.pathname;
    let data: unknown;
    if (path === '/api/v1/auth/me') {
      data = {
        id: 1,
        username: 'performance-test',
        displayName: '性能验证',
        isAdmin: true,
        isActive: true,
        mustChangePassword: false,
        permissions: [],
        contractFieldPermissions: {},
      };
    } else if (path === '/api/v1/setup/status') data = { needsSetup: false };
    else if (path === '/api/v1/notifications/unread-count') data = { count: 0 };
    else if (path === '/api/v1/contracts/receivables/summary') {
      data = {
        asOf: '2026-10-22',
        contractCount: 40,
        paidContractCount: 0,
        partialContractCount: 0,
        outstandingContractCount: 40,
        contractTotalCents: 400000,
        receivedTotalCents: 0,
        outstandingTotalCents: 400000,
        months: [],
        collectionPeriods: [],
      };
    } else if (path === '/api/v1/contracts/receivables') {
      const pageNumber = Number(url.searchParams.get('page') ?? 1);
      data = {
        page: pageNumber,
        pageSize: 20,
        total: 40,
        items: Array.from({ length: 20 }, (_, index) => {
          const id = (pageNumber - 1) * 20 + index + 1;
          return {
            id,
            contractNo: `RD261022${String(id).padStart(3, '0')}`,
            title: `性能合同${id}`,
            status: 'performing',
            amountCents: 10000,
            actualAmountCents: 10000,
            receivedTotalCents: 0,
            outstandingCents: 10000,
            buyerName: '虚构买方',
            signDate: '2026-10-22',
          };
        }),
      };
    } else if (path === '/api/v1/profit-contribution') data = contribution;
    else if (path === '/api/v1/profit-contribution/details') {
      const pageNumber = Number(url.searchParams.get('page') ?? 1);
      data = {
        page: pageNumber,
        pageSize: 20,
        total: 25,
        items: Array.from({ length: pageNumber === 1 ? 20 : 5 }, (_, index) => ({
          contractId: index + 1,
          contractNo: `性能明细${pageNumber}-${index + 1}`,
          itemId: index + 1,
          productId: null,
          label: '虚构产品',
          quantity: 1,
          salesCents: 10000,
          productCostCents: 5000,
          costOwner: true,
          problems: [],
        })),
      };
    } else if (path === '/api/v1/relations') data = createScreenshotTopologyGraph();
    else if (path === '/api/v1/organization-units/search') {
      const q = url.searchParams.get('q') ?? '';
      data = {
        items: [{ id: 1, name: `结果-${q}`, path: [`结果-${q}`] }],
        page: { nextCursor: null, limit: 25 },
      };
    } else if (
      path === '/api/v1/organization-units/roots' ||
      path === '/api/v1/research-topics/tree'
    )
      data = [];
    else {
      await route.fulfill({
        status: 404,
        json: {
          error: { code: 'NOT_FOUND', message: `未定义测试接口 ${path}` },
          requestId: 'performance-test',
        },
      });
      return;
    }
    await route.fulfill({ json: { data, requestId: 'performance-test' } });
  });
  return {
    reads,
    chunks,
    count: (path: string) => reads.filter((url) => url.pathname === path).length,
  };
}

test('login renders without auth/me or private page downloads', async ({ page }) => {
  const { count, chunks } = await fixtures(page);
  await page.goto('/login');
  await expect(page.getByTestId('login-username')).toBeVisible();
  expect(count('/api/v1/auth/me')).toBe(0);
  expect(
    chunks.some((url) => /\/(AppLayout|GlobalRelationsDialog|FoundationHomePage)-/.test(url)),
  ).toBe(false);
});

test('receivable pagination reuses summary and loads relations only when opened', async ({
  page,
}) => {
  const { count, chunks } = await fixtures(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/payments');
  await expect(page.getByText('性能合同1', { exact: true })).toBeVisible();
  expect(count('/api/v1/contracts/receivables/summary')).toBe(1);
  expect(chunks.some((url) => /\/GlobalRelationsDialog-/.test(url))).toBe(false);
  await page.locator('.ledger-footer .btn-next').click();
  await expect(page.getByText('性能合同21', { exact: true })).toBeVisible();
  expect(count('/api/v1/contracts/receivables/summary')).toBe(1);
  expect(count('/api/v1/contracts/receivables')).toBe(2);
  await page.locator('.ledger-footer .btn-prev').click();
  await expect(page.getByText('性能合同1', { exact: true })).toBeVisible();
  expect(count('/api/v1/contracts/receivables')).toBe(2);
  await page.getByRole('button', { name: '全局联查', exact: true }).first().click();
  await expect(page.locator('.relations-dialog')).toBeVisible();
  expect(chunks.some((url) => /\/GlobalRelationsDialog-/.test(url))).toBe(true);
  expect(errors).toEqual([]);
});

test('contribution local pagination does not refetch; drawer pagination remains independent', async ({
  page,
}) => {
  const { count, reads } = await fixtures(page);
  await page.goto('/profit-contribution');
  await expect(page.locator('.group-link-btn').filter({ hasText: /^性能品牌1$/ })).toBeVisible();
  await page.locator('.table-pagination .btn-next').click();
  await expect(page.locator('.group-link-btn').filter({ hasText: /^性能品牌21$/ })).toBeVisible();
  expect(count('/api/v1/profit-contribution')).toBe(1);
  await page
    .locator('.group-link-btn')
    .filter({ hasText: /^性能品牌21$/ })
    .click();
  await expect(page.getByText('性能明细1-1', { exact: true })).toBeVisible();
  await page.locator('.el-drawer .btn-next').click();
  await expect(page.getByText('性能明细2-1', { exact: true })).toBeVisible();
  expect(
    reads
      .filter((url) => url.pathname.endsWith('/details'))
      .map((url) => url.searchParams.get('page')),
  ).toEqual(['1', '2']);
  expect(count('/api/v1/profit-contribution')).toBe(1);
});

test('customer map searches initial URL terms and debounces typing', async ({ page }) => {
  const { count } = await fixtures(page);
  await page.goto('/customer-map?q=initial');
  await expect(page.getByRole('button', { name: '结果-initial', exact: true })).toBeVisible();
  const search = page.getByPlaceholder('搜索机构、课题组或联系人所在机构');
  await search.fill('');
  await search.pressSequentially('abc', { delay: 60 });
  await expect(page.getByRole('button', { name: '结果-abc', exact: true })).toBeVisible();
  expect(count('/api/v1/organization-units/search')).toBe(2);
});

const performanceContract = {
  id: 1,
  contractNo: 'RD-PERF-1',
  title: '性能详情合同',
  status: 'performing',
  signDate: '2026-10-01',
  effectiveDate: '2026-10-01',
  amountCents: 100000,
  actualAmountCents: 100000,
  ownerAccountId: 1,
  paymentTerms: null,
  deliveryRequirement: null,
  acceptanceRequirement: null,
  completionNote: null,
  cancelledReason: null,
  rowVersion: 1,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  archivedAt: null,
  opportunityIds: [] as number[],
  parties: [],
  items: [],
  installmentCount: 0,
  derived: {
    itemTotalCents: 0,
    plannedTotalCents: 0,
    receivedTotalCents: 0,
    outstandingCents: 100000,
    amountDifferenceCents: null,
    planDifferenceCents: null,
    missingRoles: [],
  },
  warnings: [],
  shipments: [],
};

type ContractApiOptions = {
  detail?: typeof performanceContract;
  paymentDelayMs?: number;
  paymentFailure?: string;
  serviceFailure?: string;
  patchResponse?: typeof performanceContract;
};

async function contractApi(page: Page, options: ContractApiOptions = {}) {
  const calls = {
    detail: 0,
    patch: 0,
    patchVersions: [] as number[],
    opportunityWrites: [] as number[][],
  };
  let detail = { ...(options.detail ?? performanceContract) };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const json = (data: unknown) =>
      route.fulfill({ json: { data, requestId: 'performance-test' } });
    const fail = (message: string, status = 500) =>
      route.fulfill({
        status,
        json: { error: { code: 'INTERNAL_ERROR', message }, requestId: 'performance-test' },
      });

    if (path === '/api/v1/auth/me') {
      return json({
        id: 1,
        username: 'performance-test',
        displayName: '性能验证',
        isAdmin: true,
        isActive: true,
        mustChangePassword: false,
        permissions: [],
        contractFieldPermissions: {},
      });
    }
    if (path === '/api/v1/setup/status') return json({ needsSetup: false });
    if (path === '/api/v1/notifications/unread-count') return json({ count: 0 });
    if (path === '/api/v1/system/feedback/stats') return json({ pendingCount: 0 });
    if (path.startsWith('/api/v1/system/releases')) {
      return json({ items: [], total: 0, page: 1, pageSize: 20 });
    }
    const contractMatch = path.match(/^\/api\/v1\/contracts\/(\d+)$/);
    if (contractMatch && method === 'GET') {
      calls.detail += 1;
      return json({ ...detail, id: Number(contractMatch[1]) });
    }
    if (contractMatch && method === 'PATCH') {
      calls.patch += 1;
      const input = request.postDataJSON();
      calls.patchVersions.push(input.rowVersion);
      detail = { ...detail, ...input, rowVersion: input.rowVersion + 1, ...options.patchResponse };
      return json({ ...detail, id: Number(contractMatch[1]) });
    }
    if (
      method === 'PUT' &&
      path.match(/^\/api\/v1\/contracts\/\d+\/(parties|opportunities|items)$/)
    ) {
      const input = request.postDataJSON();
      if ('opportunityIds' in input) calls.opportunityWrites.push(input.opportunityIds);
      detail = { ...detail, ...input, rowVersion: input.rowVersion + 1 };
      return json(detail);
    }
    if (path === '/api/v1/opportunities') return json({ items: [{ id: 99, title: '新销售机会' }] });
    if (path.match(/^\/api\/v1\/contracts\/\d+\/payment-feed$/)) {
      if (options.paymentFailure) {
        if (options.paymentDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, options.paymentDelayMs));
        }
        return fail(options.paymentFailure);
      }
      return json({ installments: [], receipts: [] });
    }
    if (path.match(/^\/api\/v1\/contracts\/\d+\/margin$/)) {
      return json({
        actualAmountCents: detail.actualAmountCents,
        knownCostCents: 0,
        procurementCostCents: null,
        marginCents: null,
        marginRatePct: null,
        status: 'pending',
        fullyShipped: false,
        recognitionMonth: '2026-10',
        problems: [],
      });
    }
    if (path === '/api/v1/service-cases') {
      return options.serviceFailure ? fail(options.serviceFailure) : json({ items: [], total: 0 });
    }
    if (path === '/api/v1/assets') return json({ items: [], total: 0, totalUnits: 0 });
    if (path === '/api/v1/deliveries/options') return json([]);
    if (path === '/api/v1/timeline')
      return json({ items: [], page: { nextCursor: null, limit: 20 } });
    if (path === '/api/v1/contracts') return json({ items: [], total: 0, page: 1, pageSize: 20 });
    if (path === '/api/v1/contracts/stats') return json({});
    if (path === '/api/v1/contacts')
      return json({ items: [], page: { total: 0, nextCursor: null } });
    if (path === '/api/v1/tasks') return json({ items: [], total: 0, page: 1, pageSize: 20 });
    if (path === '/api/v1/contracts/receivables/summary') {
      return json({
        asOf: '2026-10-22',
        contractCount: 40,
        paidContractCount: 0,
        partialContractCount: 0,
        outstandingContractCount: 40,
        contractTotalCents: 400000,
        receivedTotalCents: 0,
        outstandingTotalCents: 400000,
        months: [],
        collectionPeriods: [],
      });
    }
    if (path === '/api/v1/contracts/receivables') {
      const pageNumber = Number(url.searchParams.get('page') ?? 1);
      return json({
        page: pageNumber,
        pageSize: 20,
        total: 40,
        items: Array.from({ length: 20 }, (_, index) => {
          const id = (pageNumber - 1) * 20 + index + 1;
          return {
            id,
            contractNo: `RD261022${String(id).padStart(3, '0')}`,
            title: `性能合同${id}`,
            status: 'performing',
            amountCents: 10000,
            actualAmountCents: 10000,
            receivedTotalCents: 0,
            outstandingCents: 10000,
            buyerName: '虚构买方',
            signDate: '2026-10-22',
          };
        }),
      });
    }
    return fail(`未定义测试接口 ${method} ${path}`, 404);
  });
  return calls;
}

test('contract detail keeps main content while payment and service reads fail', async ({
  page,
}) => {
  await contractApi(page, {
    paymentDelayMs: 1200,
    paymentFailure: '到款加载失败测试',
    serviceFailure: '售后加载失败测试',
  });
  await page.goto('/contracts/1');
  await expect(page.getByRole('heading', { name: /RD-PERF-1/ })).toBeVisible();
  await expect(page.getByText('到款加载失败测试')).not.toBeVisible();
  await expect(page.getByText('到款加载失败测试')).toBeVisible({ timeout: 5000 });
  await expect(page.getByText('售后加载失败测试')).toBeVisible();
  await expect(page.getByText('暂无到款记录')).not.toBeVisible();
  await expect(page.getByText('暂无售后记录，可从本合同直接发起服务')).not.toBeVisible();
});

test('contract save applies the authoritative response without re-reading the detail', async ({
  page,
}) => {
  const updated = { ...performanceContract, actualAmountCents: 120000, rowVersion: 2 };
  const calls = await contractApi(page, { patchResponse: updated });
  await page.goto('/contracts/1');
  await expect(page.getByRole('heading', { name: /RD-PERF-1/ })).toBeVisible();
  const amountInput = page
    .locator('.el-form-item')
    .filter({ hasText: '实际合同额' })
    .locator('input')
    .first();
  await amountInput.fill('1200');
  await page.getByRole('button', { name: '保存实际合同额' }).click();
  await expect(page.getByText('实际合同额已保存')).toBeVisible();
  expect(calls.patch).toBe(1);
  expect(calls.detail).toBe(1);
});

test('returning from a contract keeps the list query and scroll position', async ({ page }) => {
  await contractApi(page);
  await page.goto('/payments?q=性能');
  await expect(page.getByText('性能合同1', { exact: true })).toBeVisible();
  const stage = page.locator('.stage-main');
  await stage.evaluate((element) => {
    element.scrollTop = 600;
  });
  await page.locator('.receivables-table tbody tr').nth(10).click();
  await expect(page.getByRole('heading', { name: /RD-PERF-1/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByText('性能合同1', { exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('q')).toBe('性能');
  await expect.poll(() => stage.evaluate((element) => element.scrollTop)).toBeGreaterThan(300);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function actualAmountInput(page: Page) {
  return page.locator('.el-form-item').filter({ hasText: '实际合同额' }).locator('input').first();
}

test('draft saves retain their opportunity before its name arrives and after a name-read failure', async ({
  page,
}) => {
  const calls = await contractApi(page, {
    detail: { ...performanceContract, status: 'draft', opportunityIds: [42] },
  });
  const opportunityRead = deferred();
  await page.route('**/api/v1/opportunities/42', async (route) => {
    await opportunityRead.promise;
    await route.fulfill({
      status: 500,
      json: {
        error: { code: 'INTERNAL_ERROR', message: '商机名称读取失败测试' },
        requestId: 'performance-test',
      },
    });
  });
  try {
    await page.goto('/contracts/1');
    await expect(page.getByRole('heading', { name: /RD-PERF-1/ })).toBeVisible();
    await page.getByRole('button', { name: '保存基本信息与产品' }).click();
    await expect.poll(() => calls.opportunityWrites).toEqual([[42]]);
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    const failedRead = page.waitForResponse('**/api/v1/opportunities/42');
    opportunityRead.resolve();
    await failedRead;
    await page.getByRole('button', { name: '保存基本信息与产品' }).click();
    await expect.poll(() => calls.opportunityWrites).toEqual([[42], [42]]);
  } finally {
    opportunityRead.resolve();
  }
});

for (const replacement of [
  { label: '新销售机会', id: 99 },
  { label: '', id: null },
]) {
  test(`a late opportunity name cannot undo an explicit ${replacement.id ? 'replacement' : 'clear'}`, async ({
    page,
  }) => {
    const calls = await contractApi(page, {
      detail: { ...performanceContract, status: 'draft', opportunityIds: [42] },
    });
    const opportunityRead = deferred();
    await page.route('**/api/v1/opportunities/42', async (route) => {
      await opportunityRead.promise;
      await route.fulfill({
        json: { data: { id: 42, title: '旧销售机会' }, requestId: 'performance-test' },
      });
    });
    try {
      await page.goto('/contracts/1');
      const opportunityInput = page.getByPlaceholder('搜索销售机会主题（可空）');
      await opportunityInput.fill('新销售机会');
      if (replacement.id) {
        await page
          .locator('.el-autocomplete-suggestion li')
          .filter({ hasText: '新销售机会' })
          .click();
      } else {
        await opportunityInput.fill('');
      }
      const oldNameReturned = page.waitForResponse('**/api/v1/opportunities/42');
      opportunityRead.resolve();
      await oldNameReturned;
      await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
      );
      await expect(opportunityInput).toHaveValue(replacement.label);
      await page.getByRole('button', { name: '保存基本信息与产品' }).click();
      await expect
        .poll(() => calls.opportunityWrites)
        .toEqual([replacement.id ? [replacement.id] : []]);
    } finally {
      opportunityRead.resolve();
    }
  });
}

test('a stale cached-detail read cannot replace a saved amount or its next write version', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-10-26T01:00:00Z') });
  const calls = await contractApi(page);
  const staleRead = deferred();
  const staleReadStarted = deferred();
  const staleReadDelivered = deferred();
  let detailReads = 0;
  await page.route('**/api/v1/contracts/1', async (route) => {
    if (route.request().method() !== 'GET' || ++detailReads !== 2) return route.fallback();
    staleReadStarted.resolve();
    await staleRead.promise;
    try {
      await route.fulfill({ json: { data: performanceContract, requestId: 'performance-test' } });
    } finally {
      staleReadDelivered.resolve();
    }
  });
  try {
    await page.goto('/contracts/1');
    await expect(page.getByRole('heading', { name: /RD-PERF-1/ })).toBeVisible();
    await page.getByRole('menuitem', { name: '应收货款', exact: true }).click();
    await expect(page.getByText('性能合同1', { exact: true })).toBeVisible();
    await page.clock.setSystemTime(new Date('2026-10-26T01:00:31Z'));
    await page.locator('.receivables-table tbody tr').first().click();
    await staleReadStarted.promise;
    const amount = actualAmountInput(page);
    await expect(amount).toHaveValue('1000');
    await amount.fill('1200');
    await page.getByRole('button', { name: '保存实际合同额' }).click();
    await expect(page.getByText('实际合同额已保存')).toBeVisible();
    staleRead.resolve();
    await staleReadDelivered.promise;
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    await expect(amount).toHaveValue('1200');
    await amount.fill('1300');
    await page.getByRole('button', { name: '保存实际合同额' }).click();
    await expect.poll(() => calls.patchVersions).toEqual([1, 2]);
    await expect(amount).toHaveValue('1300');
  } finally {
    staleRead.resolve();
  }
});

test('a background detail read after a receipt cannot replace a later saved amount', async ({
  page,
}) => {
  const calls = await contractApi(page);
  const staleRead = deferred();
  const staleReadStarted = deferred();
  const staleReadDelivered = deferred();
  let detailReads = 0;
  await page.route('**/api/v1/contracts/1', async (route) => {
    if (route.request().method() !== 'GET' || ++detailReads !== 2) return route.fallback();
    staleReadStarted.resolve();
    await staleRead.promise;
    try {
      await route.fulfill({ json: { data: performanceContract, requestId: 'performance-test' } });
    } finally {
      staleReadDelivered.resolve();
    }
  });
  await page.route('**/api/v1/contracts/1/payment-feed', (route) =>
    route.fulfill({
      json: {
        data: {
          installments: [
            { id: 1, seqNo: 1, name: '全额', outstandingCents: 100000, cancelledAt: null },
          ],
          receipts: [],
        },
        requestId: 'performance-test',
      },
    }),
  );
  await page.route('**/api/v1/payment-installments/1/receipts', (route) =>
    route.fulfill({ json: { data: { id: 1 }, requestId: 'performance-test' } }),
  );
  try {
    await page.goto('/contracts/1');
    await page.getByRole('button', { name: '登记到款', exact: true }).click();
    const receiptDialog = page.getByRole('dialog', { name: '登记到款', exact: true });
    await receiptDialog
      .locator('.el-form-item')
      .filter({ hasText: '金额（元）' })
      .locator('input')
      .fill('100');
    await receiptDialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('到款已登记')).toBeVisible();
    await staleReadStarted.promise;
    const amount = actualAmountInput(page);
    await amount.fill('1200');
    await page.getByRole('button', { name: '保存实际合同额' }).click();
    await expect(page.getByText('实际合同额已保存')).toBeVisible();
    staleRead.resolve();
    await staleReadDelivered.promise;
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    await expect(amount).toHaveValue('1200');
    await amount.fill('1300');
    await page.getByRole('button', { name: '保存实际合同额' }).click();
    await expect.poll(() => calls.patchVersions).toEqual([1, 2]);
  } finally {
    staleRead.resolve();
  }
});

test('saving an actual amount refreshes visible margin without waiting for the margin response', async ({
  page,
}) => {
  await contractApi(page);
  const marginRead = deferred();
  let marginReads = 0;
  await page.route('**/api/v1/contracts/1/margin', async (route) => {
    marginReads += 1;
    const updated = marginReads > 1;
    if (updated) await marginRead.promise;
    await route.fulfill({
      json: {
        data: {
          actualAmountCents: updated ? 120000 : 100000,
          knownCostCents: 0,
          procurementCostCents: null,
          marginCents: null,
          marginRatePct: null,
          status: 'pending',
          fullyShipped: false,
          recognitionMonth: '2026-10',
          problems: [],
        },
        requestId: 'performance-test',
      },
    });
  });
  try {
    await page.goto('/contracts/1');
    const margin = page.getByRole('region', { name: '合同毛利', exact: true });
    await expect(margin).toContainText('1,000.00');
    await actualAmountInput(page).fill('1200');
    await page.getByRole('button', { name: '保存实际合同额' }).click();
    await expect(page.getByText('实际合同额已保存')).toBeVisible();
    await expect.poll(() => marginReads).toBe(2);
    await expect(margin).not.toContainText('1,000.00');
    marginRead.resolve();
    await expect(margin).toContainText('1,200.00');
  } finally {
    marginRead.resolve();
  }
});
