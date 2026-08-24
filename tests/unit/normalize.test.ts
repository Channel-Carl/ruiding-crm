import { describe, expect, it } from 'vitest';
import {
  normalizeEmail,
  normalizeName,
  normalizePhone,
  normalizeProductPart,
  normalizeUsername,
} from '@ruiding/shared';

describe('normalization helpers', () => {
  it('normalizes usernames with NFKC, trim and lowercase', () => {
    expect(normalizeUsername('  Admin ')).toBe('admin');
    expect(normalizeUsername('ＳＡＬＥＳ.LI')).toBe('sales.li');
  });

  it('strips punctuation and whitespace from names', () => {
    expect(normalizeName('虚构北方 生态大学')).toBe('虚构北方生态大学');
    expect(normalizeName('Eco-Flux')).toBe('ecoflux');
  });

  it('keeps a leading plus and digits for phones', () => {
    expect(normalizePhone('+86 138-0000-1111')).toBe('+8613800001111');
    expect(normalizePhone('(138) 0000 1111')).toBe('13800001111');
  });

  it('lowercases emails after trimming', () => {
    expect(normalizeEmail('  Zhang.Demo@Example.TEST ')).toBe('zhang.demo@example.test');
  });

  it('normalizes product brand and model parts the same way as names', () => {
    expect(normalizeProductPart('EF-100')).toBe('ef100');
  });
});
