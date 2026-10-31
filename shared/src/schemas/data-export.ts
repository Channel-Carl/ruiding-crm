import { z } from 'zod';
import { businessDateSchema } from './common';

export const dataExportDateRangeSchema = z
  .object({ startDate: businessDateSchema, endDate: businessDateSchema })
  .strict()
  .refine((value) => value.startDate <= value.endDate, {
    path: ['endDate'],
    message: '结束日期不能早于开始日期',
  });
export type DataExportDateRange = z.infer<typeof dataExportDateRangeSchema>;

export const DATA_EXPORT_DATE_RULES =
  '合同按签约日期，回款按到款/应收日期，发货按发货日期，设备按交付日期，采购按采购/收货日期，跟进按发生日期，待办按到期日期，售后按报修/处理日期，商机按创建日期，库存按入库/发生日期筛选；合同明细跟随合同，范围内签约合同的关联业务保留跨期记录。客户、联系人、供应商、产品等基础资料保留，经营费用保留范围涉及月份的整月数据。';

export const DATA_EXPORT_GROUPS = [
  { key: 'customers', label: '客户与联系人' },
  { key: 'opportunities', label: '销售机会' },
  { key: 'work', label: '跟进与待办（仅日期、状态及关联）' },
  { key: 'contracts', label: '合同' },
  { key: 'payments', label: '回款' },
  { key: 'assets', label: '设备与维护' },
  { key: 'service', label: '售后' },
  { key: 'procurement', label: '供应商与采购' },
  { key: 'inventory', label: '库存' },
  { key: 'delivery', label: '交付' },
  { key: 'expenses', label: '经营费用' },
  { key: 'catalog', label: '产品、研究方向与人员' },
] as const;

export type DataExportGroup = (typeof DATA_EXPORT_GROUPS)[number]['key'];
export const dataExportRequestSchema = z
  .object({
    groups: z
      .array(z.enum(DATA_EXPORT_GROUPS.map((group) => group.key)))
      .min(1)
      .max(DATA_EXPORT_GROUPS.length),
    masked: z.boolean().default(true),
    dateRange: dataExportDateRangeSchema.optional(),
  })
  .strict()
  .refine((value) => new Set(value.groups).size === value.groups.length, '请勿重复选择导出范围');
export type DataExportRequest = z.infer<typeof dataExportRequestSchema>;
export type ExportCell = string | number | null;
export interface DataExportSheet {
  name: string;
  columns: string[];
  rows: ExportCell[][];
}
export interface DataExportOptions {
  groups: Array<{ key: DataExportGroup; label: string; allowed: boolean }>;
}
export interface DataExportResult {
  batchId: string;
  generatedAt: string;
  groups: DataExportGroup[];
  masked: boolean;
  dateRange: DataExportDateRange | null;
  sheets: DataExportSheet[];
  identitySheets: DataExportSheet[];
  totalRows: number;
}
