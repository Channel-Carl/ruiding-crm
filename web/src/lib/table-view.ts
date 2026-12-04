import type { InjectionKey, Ref } from 'vue';
import { formatBeijingDateTime } from '@ruiding/shared';

export type TableValue = string | number | boolean | null | undefined | readonly TableValue[];
export type Row = Record<string, any>;
export type ValueOf = (row: any) => TableValue;
export type SortOrder = 'asc' | 'desc';
export type ColumnType = 'text' | 'number' | 'date';
export type ColumnFilter = { keys: ReadonlySet<string> };
export type ColumnValues = { read: ValueOf; sortValue?: ValueOf; filterValue?: ValueOf; type?: ColumnType; minWidth: number };

export const TABLE_FETCH_SIZE = 100;

export function tablePage<T extends Row>(
  result: { items: T[] } & ({ total: number; pageSize?: number } | { page: { total?: number; pageSize?: number } }),
  pageSize = TABLE_FETCH_SIZE,
) {
  const pagination = 'total' in result ? result : result.page;
  if (pagination.total === undefined) throw new Error('列表未返回总记录数');
  return { items: result.items, total: pagination.total, pageSize: pagination.pageSize ?? pageSize };
}

export function inYuan(cents: number | null | undefined) {
  return cents == null ? null : cents / 100;
}

export const tableViewKey: InjectionKey<{
  widths: Readonly<Ref<Record<string, number>>>;
  filters: Record<string, ColumnFilter>;
  sort: Ref<{ key: string; order: SortOrder } | null>;
  register: (key: string, column: ColumnValues) => void;
  unregister: (key: string) => void;
  setFilter: (key: string, value?: ColumnFilter) => void;
  setSort: (key: string, order?: SortOrder) => void;
  setOpenColumn: (key: string, open: boolean) => void;
  options: (key: string) => { type: ColumnType; entries: { key: string; label: string }[] };
}> = Symbol('tableView');

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function searchable(value: TableValue): string {
  return Array.isArray(value) ? value.map(searchable).filter(Boolean).join(' · ') : String(value ?? '').trim();
}

const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase();

export function compareTableValues(a: TableValue, b: TableValue, order: SortOrder, type?: ColumnType) {
  if (type === 'date') {
    return compareTableValues(dateTimestamp(a), dateTimestamp(b), order);
  }
  if (a == null || a === '') return b == null || b === '' ? 0 : 1;
  if (b == null || b === '') return -1;
  const result = typeof a === 'number' && typeof b === 'number'
    ? a - b
    : collator.compare(searchable(a), searchable(b));
  return order === 'asc' ? result : -result;
}

export function matchesTableValue(value: TableValue, search: string) {
  return normalize(searchable(value)).includes(normalize(search));
}

export function columnOptions(values: readonly TableValue[], typedValues = values, declaredType?: ColumnType) {
  const unique = new Map(values.map((value, index) => [searchable(value), typedValues[index]]));
  const known = typedValues.filter((value) => searchable(value));
  const type = declaredType ?? (known.length && known.every((value) => typeof value === 'number') ? 'number' : 'text');
  const entries = [...unique].sort(([a, rawA], [b, rawB]) =>
    compareTableValues(type === 'text' ? a : rawA, type === 'text' ? b : rawB, 'asc', type),
  );
  return { type, entries: entries.map(([key]) => ({ key, label: key || '（空白）' })) };
}

function dateTimestamp(value: TableValue) {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(' ', 'T');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00+08:00`
    : /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}+08:00`;
  const stamp = Date.parse(date);
  return Number.isFinite(stamp) ? stamp : null;
}

export function dateFilterDay(value: TableValue): string {
  if (typeof value !== 'string') return '';
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return formatBeijingDateTime(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}(?=$|[T ])/.exec(value)?.[0] ?? '';
}

export function matchesColumnFilter(display: TableValue, _raw: TableValue, filter: ColumnFilter) {
  return filter.keys.has(searchable(display));
}
