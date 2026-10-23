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
