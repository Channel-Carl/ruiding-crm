import { describe, expect, it } from 'vitest';
import { formatBeijingDateTime, formatBeijingRelativeTime } from '../../web/src/lib/beijing-time';
import { formatAmount, yuan } from '../../web/src/utils/format';

describe('Beijing activity and task display', () => {
  it.each(['UTC', 'America/Los_Angeles', 'Asia/Shanghai'])(
    'does not depend on browser time zone %s',
    (zone) => {
      const previous = process.env.TZ;
      process.env.TZ = zone;
      try {
        const now = '2026-12-31T16:30:00.000Z';
        expect(formatBeijingDateTime(now, 'minute')).toBe('2027-01-01 00:30');
        expect(formatBeijingRelativeTime('2026-12-31T16:00:00Z', now)).toBe('今天 00:00');
        expect(formatBeijingRelativeTime('2026-12-31T15:59:00Z', now)).toBe('昨天 23:59');
        expect(formatBeijingRelativeTime('2026-12-30T15:59:00Z', now)).toBe('12-30 23:59');
      } finally {
        if (previous === undefined) delete process.env.TZ;
        else process.env.TZ = previous;
      }
    },
  );

  it('handles SQLite UTC timestamps and empty displays consistently', () => {
    expect(formatBeijingRelativeTime('2026-09-29 02:00:00', '2026-09-29T03:00:00Z')).toBe(
      '今天 10:00',
    );
    expect(formatBeijingRelativeTime('invalid')).toBe('');
  });
});

describe('shared amount presentation', () => {
  it('preserves cents, grouping, negative values and zero by default', () => {
    expect(yuan(123456)).toBe('1,234.56');
    expect(yuan(-123456)).toBe('-1,234.56');
    expect(yuan(0)).toBe('0.00');
    expect(formatAmount(1234.56)).toBe(yuan(123456));
  });

  it('supports existing compact and integer display policies explicitly', () => {
    expect(yuan(123400, { minimumFractionDigits: 0 })).toBe('1,234');
    expect(yuan(123450, { minimumFractionDigits: 0 })).toBe('1,234.5');
    expect(yuan(123456, { precision: 0 })).toBe('1,235');
    expect(formatAmount(12.345, { precision: 3 })).toBe('12.345');
  });
});
