import { describe, expect, it } from 'vitest';
import { formatServiceCaseRegion } from '@ruiding/shared';

describe('formatServiceCaseRegion', () => {
  it('shows 线上 when remote', () => {
    expect(formatServiceCaseRegion({ isOnline: true, province: '北京' })).toBe('线上');
  });

  it('combines province, city and address', () => {
    expect(
      formatServiceCaseRegion({
        province: '北京',
        city: '海淀区',
        address: '中关村大街 1 号',
      }),
    ).toBe('北京 海淀区 中关村大街 1 号');
  });

  it('falls back to dash when empty', () => {
    expect(formatServiceCaseRegion({})).toBe('—');
  });
});
