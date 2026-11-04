import { beijingCalendarDate } from '../lib/beijing-time';

export const CONTRACT_STATUSES = [
  'draft',
  'signed',
  'performing',
  'completed',
  'cancelled',
] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export const CONTRACT_INVOICE_TYPES = ['special', 'ordinary'] as const;
export type ContractInvoiceType = (typeof CONTRACT_INVOICE_TYPES)[number];

export const CONTRACT_PARTY_ROLES = [
  'seller',
  'buyer',
  'payer',
  'invoice_party',
  'end_user',
  'receiver',
] as const;
export type ContractPartyRole = (typeof CONTRACT_PARTY_ROLES)[number];

/** Seller is retained only for reading legacy snapshots; new contracts store customer-side roles. */
export const EDITABLE_CONTRACT_PARTY_ROLES = [
  'buyer',
  'payer',
  'invoice_party',
  'end_user',
  'receiver',
] as const;

export const WARRANTY_START_RULES = ['delivery', 'installation', 'acceptance', 'specified'] as const;
export type WarrantyStartRule = (typeof WARRANTY_START_RULES)[number];

export const PAYMENT_METHODS = ['bank_transfer', 'cash', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Installment status is computed at query time; it is never stored. */
export const INSTALLMENT_VIEW_STATUSES = [
  'upcoming',
  'due',
  'partial',
  'paid',
  'overdue',
] as const;
export type InstallmentViewStatus = (typeof INSTALLMENT_VIEW_STATUSES)[number];

/** Product-bearing contracts need an end user at signing so asset placeholders can be created. */
export const REQUIRED_SIGN_PARTY_ROLES: readonly ContractPartyRole[] = ['end_user'];

/**
 * Shanghai business date key for the counter, derived from a UTC timestamp.
 * `2026-08-31T17:30Z` is already September 1st in Shanghai.
 */
export function shanghaiBusinessDate(nowIso: string): string {
  return beijingCalendarDate(nowIso);
}

/** YYMMDD portion of a business date string (YYYY-MM-DD). */
export function contractDateCode(businessDate: string): string {
  return businessDate.replaceAll('-', '').slice(2);
}

export function buildContractNo(businessDate: string, seq: number): string {
  return `RD${contractDateCode(businessDate)}${String(seq).padStart(3, '0')}`;
}

export function buildServiceCaseNo(businessDate: string, seq: number): string {
  return `SV${contractDateCode(businessDate)}${String(seq).padStart(3, '0')}`;
}
