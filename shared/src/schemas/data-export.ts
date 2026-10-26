import { z } from 'zod';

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
  sheets: DataExportSheet[];
  identitySheets: DataExportSheet[];
  totalRows: number;
}
