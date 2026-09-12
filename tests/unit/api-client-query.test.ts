import { describe, expect, it } from 'vitest';
import { buildQuery } from '../../web/src/api/client';

describe('buildQuery', () => {
  it('omits null, undefined and empty values', () => {
    expect(buildQuery({ a: 'x', b: null, c: undefined, d: '' })).toBe('?a=x');
  });

  it('keeps falsy but meaningful values', () => {
    expect(buildQuery({ page: 0, flag: false })).toBe('?page=0&flag=false');
  });

  it('never serialises the literal "null"', () => {
    expect(buildQuery({ q: null })).toBe('');
  });

  it('returns an empty string when nothing survives', () => {
    expect(buildQuery({})).toBe('');
    expect(buildQuery({ a: null, b: undefined })).toBe('');
  });
});
