import { normalizeProductPart } from '@ruiding/shared';

export function normalizeBrand(value: string): string {
  return normalizeProductPart(value);
}

export function normalizeModel(value: string): string {
  return normalizeProductPart(value);
}

export function normalizeSerial(value: string): string {
  return value.normalize('NFKC').trim().toUpperCase();
}
