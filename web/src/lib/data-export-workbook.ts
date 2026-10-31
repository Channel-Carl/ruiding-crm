import {
  DATA_EXPORT_GROUPS,
  DATA_EXPORT_DATE_RULES,
  type DataExportResult,
  type DataExportSheet,
  type ExportCell,
} from '@ruiding/shared';
import type { Cell, Sheet } from 'write-excel-file/universal';

export function workbookSheets(result: DataExportResult, identity: boolean): Sheet<Blob>[] {
  const source = identity ? result.identitySheets : result.sheets;
  const rows: ExportCell[][] = [
    ['导出批次', result.batchId],
    ['生成时间（UTC）', result.generatedAt],
    [
      '日期范围（北京时间，含起止当天）',
      result.dateRange
        ? `${result.dateRange.startDate} 至 ${result.dateRange.endDate}`
        : '全部时间',
    ],
    ...(result.dateRange ? [['时间筛选规则', DATA_EXPORT_DATE_RULES]] : []),
    [
      '业务范围',
      DATA_EXPORT_GROUPS.filter((group) => result.groups.includes(group.key))
        .map((group) => group.label)
        .join('、'),
    ],
    [
      '记录范围',
      '包含所选范围及日期条件内的归档、取消、冲销、作废历史；以各表状态区分，不是当前页。',
    ],
    ['金额', '金额列按表头币种以元表示；采购原币与人民币成本不可直接混加。'],
  ];
  if (result.masked) {
    rows.push(
      ['代号', '客户、联系人按记录身份统一编号；所有工作表使用相同代号，重名记录保持分开。'],
      [
        '隐私处理',
        '不含联系方式、详细地址、备注、跟进正文、附件、登录凭据和操作日志；保留合同单号，标题及其他业务单号用记录编号代替。',
      ],
      [
        '文件用途',
        identity
          ? '包含真实客户身份，仅供内部保管。请勿随业务文件一起对外分享。'
          : '用于业务分析。真实身份另见同批次身份对照表。',
      ],
    );
  } else {
    rows.push(
      ['数据处理', '未脱敏原始数据导出，包含真实机构名称、联系人、联系方式、单号与业务文本。'],
      ['文件用途', '用于内部数据留存与分析，包含真实客户与业务信息，请妥善保管，勿随意对外分享。'],
    );
  }
  rows.push(
    ['权限', '仅包含生成时有查看权限的业务范围与字段；无权限字段不生成列。'],
    ['业务总行数', result.totalRows],
    ...source.map((sheet) => [sheet.name, sheet.rows.length]),
  );

  const notes: DataExportSheet = {
    name: '导出说明',
    columns: ['项目', '内容'],
    rows,
  };
  return [notes, ...source].map((sheet) => ({
    sheet: sheet.name,
    columns: sheet.columns.map((label) => ({ width: label === '内容' ? 90 : 22 })),
    data: [
      sheet.columns.map(
        (value) => ({ value, fontWeight: 'bold', backgroundColor: '#EAF2FF' }) as Cell,
      ),
      ...sheet.rows.map((row) =>
        row.map((value, index): Cell => {
          if (value === null) return null;
          if (typeof value === 'number')
            return {
              value,
              type: Number,
              format: sheet.columns[index]?.includes('元') ? '#,##0.00' : '0',
            };
          if (value.length > 32767)
            throw new Error('存在超出 Excel 单元格长度的内容，本次文件未生成。');
          // Explicit String prevents formulas/hyperlinks from untrusted names.
          return { value, type: String };
        }),
      ),
    ],
  }));
}

export async function createExportWorkbooks(result: DataExportResult) {
  const { default: writeExcelFile } = await import('write-excel-file/universal');
  const business = await writeExcelFile(workbookSheets(result, false)).toBlob();
  const identities =
    result.identitySheets.length > 0
      ? await writeExcelFile(workbookSheets(result, true)).toBlob()
      : null;
  return { business, identities };
}

export function downloadExportFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
