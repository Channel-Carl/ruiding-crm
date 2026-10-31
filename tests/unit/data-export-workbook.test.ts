import { describe, expect, it } from 'vitest';
import type { DataExportResult } from '@ruiding/shared';
import { dataExportDateRangeSchema } from '@ruiding/shared';
import { workbookSheets, createExportWorkbooks } from '../../web/src/lib/data-export-workbook';
import { getSystemTabs } from '../../web/src/modules/system/system-tabs';

const result: DataExportResult = {
  batchId: 'test-export',
  generatedAt: '2026-10-24T08:00:00Z',
  groups: ['contracts'],
  masked: true,
  dateRange: null,
  totalRows: 1,
  sheets: [
    {
      name: '合同',
      columns: ['合同编号', '金额（元）', '产品名称'],
      rows: [[1, 1234.56, '=HYPERLINK("https://example.com")']],
    },
  ],
  identitySheets: [
    { name: '客户身份对照', columns: ['代号', '真实名称'], rows: [['客户001', '隐私机构']] },
  ],
};

describe('export workbook', () => {
  it('separates real identities and emits untrusted names as text rather than formulas', () => {
    const sheets = workbookSheets(result, false);
    expect(JSON.stringify(sheets[0])).toContain('保留合同单号');
    expect(JSON.stringify(sheets)).not.toContain('隐私机构');
    expect(sheets[1]!.data![1]![2]).toMatchObject({ type: String });
    expect(sheets[1]!.data![1]![1]).toMatchObject({
      type: Number,
      value: 1234.56,
      format: '#,##0.00',
    });
    expect(JSON.stringify(workbookSheets(result, true))).toContain('隐私机构');
  });
  it('generates two real XLSX archives with the same batch description', async () => {
    const files = await createExportWorkbooks(result);
    for (const file of [files.business, files.identities!]) {
      expect(file.size).toBeGreaterThan(500);
      expect(new Uint8Array(await file.arrayBuffer()).slice(0, 2)).toEqual(
        new Uint8Array([0x50, 0x4b]),
      );
    }
  });
  it('supports unmasked export without generating an identities file', async () => {
    const unmaskedResult: DataExportResult = {
      ...result,
      masked: false,
      identitySheets: [],
    };
    const sheets = workbookSheets(unmaskedResult, false);
    expect(JSON.stringify(sheets)).toContain('未脱敏原始数据导出');
    const files = await createExportWorkbooks(unmaskedResult);
    expect(files.business).toBeDefined();
    expect(files.identities).toBeNull();
  });
  it('makes the data export tab available to ordinary accounts alongside UI settings', () => {
    expect(getSystemTabs(false).map((tab) => tab.path)).toEqual([
      '/system/ui',
      '/system/releases',
      '/system/feedback',
      '/system/data-export',
    ]);
    expect(getSystemTabs(true).some((tab) => tab.path === '/system/data-export')).toBe(true);
  });
  it('records the chosen date range and cross-period contract rule in both files', () => {
    const dated = {
      ...result,
      dateRange: dataExportDateRangeSchema.parse({
        startDate: '2025-01-01',
        endDate: '2025-12-31',
      }),
    };
    for (const identity of [false, true]) {
      const notes = JSON.stringify(workbookSheets(dated, identity)[0]);
      expect(notes).toContain('2025-01-01 至 2025-12-31');
      expect(notes).toContain('范围内签约合同的关联业务保留跨期记录');
    }
  });
});
