import { z } from 'zod';

export const SUPPORTED_LIST_IDS = [
  'contract-list',
  'payment-list',
  'opportunity-list',
  'contact-list',
  'asset-list',
  'service-list',
  'supplier-list',
  'purchase-order-list',
  'delivery-list',
  'inventory-list',
  'product-list',
  'account-list',
] as const;

export type SupportedListId = (typeof SUPPORTED_LIST_IDS)[number];

export const LIST_NAMES_MAP: Record<SupportedListId, string> = {
  'contract-list': '合同—合同列表',
  'payment-list': '应收货款—合同列表',
  'opportunity-list': '销售机会—商机列表',
  'contact-list': '联系人—联系人列表',
  'asset-list': '设备台账—设备列表',
  'service-list': '售后中心—工单列表',
  'supplier-list': '供应商—供应商列表',
  'purchase-order-list': '采购管理—采购单列表',
  'delivery-list': '交付履约—发货单列表',
  'inventory-list': '库存台账—实物库存',
  'product-list': '产品型号—产品列表',
  'account-list': '账号管理—账号列表',
};

export const userColumnConfigSchema = z.object({
  key: z.string().min(1).max(100),
  visible: z.boolean(),
  order: z.number().int().min(0),
  width: z.number().int().min(40).max(1200).optional(),
  alias: z.string().max(50).trim().optional(),
});

export type UserColumnConfig = z.infer<typeof userColumnConfigSchema>;

export const putListColumnSettingRequestSchema = z.object({
  version: z.number().int().min(0),
  columns: z.array(userColumnConfigSchema),
});

export type PutListColumnSettingRequest = z.infer<typeof putListColumnSettingRequestSchema>;

export const listColumnSettingDtoSchema = z.object({
  listId: z.string(),
  version: z.number().int(),
  columns: z.array(userColumnConfigSchema),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
});

export type ListColumnSettingDto = z.infer<typeof listColumnSettingDtoSchema>;

/** Metadata of a static column defined in code */
export interface ColumnMetaDef {
  key: string;
  label: string;
  defaultVisible?: boolean;
  defaultWidth?: number;
  minWidth?: number;
  fixed?: 'left' | 'right';
  align?: 'left' | 'center' | 'right';
  sortable?: boolean | string;
  requiredPermission?: string;
  /** Whether this column cannot be hidden (e.g. key identifier or primary name) */
  isLocked?: boolean;
}
