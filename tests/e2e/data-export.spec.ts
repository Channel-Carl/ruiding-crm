import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import {
  DATA_EXPORT_GROUPS,
  dataExportDateRangeSchema,
  type DataExportResult,
} from '@ruiding/shared';

for (const masked of [true, false]) {
  for (const dated of [false, true]) {
    const range = dated
      ? dataExportDateRangeSchema.parse({ startDate: '2025-01-01', endDate: '2025-12-31' })
      : null;
    test(`large ${masked ? 'masked' : 'original'} ${dated ? 'dated' : 'all-time'} export downloads with the deployed security policy`, async ({
      page,
    }, testInfo) => {
      const workers: string[] = [];
      const errors: string[] = [];
      page.on('worker', (worker) => workers.push(worker.url()));
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error' && /Content Security Policy/.test(message.text()))
          errors.push(message.text());
      });
      const data: DataExportResult = {
        batchId: 'synthetic-large-export',
        generatedAt: '2026-10-26T12:00:00.000Z',
        groups: ['catalog'],
        masked,
        dateRange: range,
        totalRows: 1000,
        sheets: [
          {
            name: '产品',
            columns: Array.from({ length: 15 }, (_, column) => `字段${column + 1}`),
            // Enough XML to exercise fflate's asynchronous Worker compression path.
            rows: Array.from({ length: 1000 }, (_, row) => [
              row + 1,
              ...Array.from(
                { length: 14 },
                (_, column) => `${masked ? '客户001' : '虚构测试机构'}-产品${row}-规格${column}`,
              ),
            ]),
          },
        ],
        identitySheets: masked
          ? [
              {
                name: '客户身份对照',
                columns: ['代号', '名称'],
                rows: [['客户001', '虚构测试机构']],
              },
            ]
          : [],
      };
      await page.route('**/api/v1/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        let response: unknown;
        if (path === '/api/v1/auth/me')
          response = {
            id: 1,
            username: 'synthetic-export',
            displayName: '导出验证',
            isAdmin: false,
            isActive: true,
            mustChangePassword: false,
            permissions: [],
            contractFieldPermissions: {},
          };
        else if (path === '/api/v1/setup/status') response = { needsSetup: false };
        else if (path === '/api/v1/notifications/unread-count') response = { count: 0 };
        else if (path === '/api/v1/system/releases/pending')
          response = { items: [], total: 0, page: 1, pageSize: 20 };
        else if (path === '/api/v1/system/data-export/options')
          response = {
            groups: DATA_EXPORT_GROUPS.map((group) => ({
              ...group,
              allowed: group.key === 'catalog',
            })),
          };
        else if (path === '/api/v1/system/data-export/generate') {
          expect(route.request().postDataJSON()).toEqual({
            groups: ['catalog'],
            masked,
            ...(range ? { dateRange: range } : {}),
          });
          response = data;
        } else {
          await route.fulfill({
            status: 404,
            json: {
              error: { code: 'NOT_FOUND', message: `未定义测试接口 ${path}` },
              requestId: 'export-test',
            },
          });
          return;
        }
        await route.fulfill({ json: { data: response, requestId: 'export-test' } });
      });

      const document = await page.goto('/system/data-export');
      const policy = document!.headers()['content-security-policy'];
      expect(policy).toContain("script-src 'self';");
      expect(policy).toContain("worker-src 'self' blob:;");
      const masking = page.getByRole('checkbox', { name: '是否脱敏后导出', exact: true });
      await expect(masking).toBeChecked();
      if (!masked) {
        await page.getByText('是否脱敏后导出', { exact: true }).click();
        await expect(masking).not.toBeChecked();
      }
      if (range) {
        await page.getByLabel('开始日期', { exact: true }).fill(range.startDate);
        await expect(
          page.getByRole('button', { name: '生成导出文件', exact: true }),
        ).toBeDisabled();
        await expect(page.getByRole('alert')).toContainText('请填写完整');
        await page.getByLabel('结束日期', { exact: true }).fill('2024-12-31');
        await expect(
          page.getByRole('button', { name: '生成导出文件', exact: true }),
        ).toBeDisabled();
        await page.getByLabel('结束日期', { exact: true }).fill(range.endDate);
        await expect(page.getByRole('button', { name: '生成导出文件', exact: true })).toBeEnabled();
      }
      await page.getByRole('button', { name: '生成导出文件', exact: true }).click();
      const downloads = masked ? ['下载业务数据', '下载身份对照表'] : ['下载原始业务数据'];
      for (const name of downloads) {
        const button = page.getByRole('button', { name, exact: true });
        await expect(button).toBeVisible({ timeout: 15_000 });
        const pending = page.waitForEvent('download');
        await button.click();
        const download = await pending;
        const path = testInfo.outputPath(download.suggestedFilename());
        await download.saveAs(path);
        const bytes = await readFile(path);
        expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
        expect(bytes.readUInt32LE(bytes.length - 22)).toBe(0x06054b50);
        expect(bytes.readUInt16LE(bytes.length - 12)).toBeGreaterThan(5);
      }
      if (!masked)
        await expect(page.getByRole('button', { name: '下载身份对照表', exact: true })).toHaveCount(
          0,
        );
      expect(workers.some((url) => url.startsWith('blob:'))).toBe(true);
      expect(errors).toEqual([]);
      if (range) {
        await expect(
          page.getByText('日期范围：2025-01-01 至 2025-12-31（含起止当天）', { exact: true }),
        ).toBeVisible();
        await page.getByRole('button', { name: '全部时间', exact: true }).click();
        await expect(page.getByLabel('开始日期', { exact: true })).toHaveValue('');
        await expect(page.getByLabel('结束日期', { exact: true })).toHaveValue('');
        for (const name of downloads)
          await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(page.getByLabel('开始日期', { exact: true })).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
        ).toBe(true);
      }
    });
  }
}
