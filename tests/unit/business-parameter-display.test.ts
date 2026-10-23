import { describe, it, expect, afterEach } from 'vitest';
import { formatDisplayedAmount, amountUnit, money, yuan } from '../../web/src/utils/format';
import {
  effectiveParameters,
  resetEffectiveParameters,
} from '../../web/src/stores/business-parameters';
import { defaultReportRange } from '../../web/src/lib/report-defaults';
afterEach(resetEffectiveParameters);
describe('platform display preferences preserve stored cents', () => {
  it('scales only the display and retains exact yuan for entry', () => {
    effectiveParameters['display.amount_unit'] = 'wan';
    effectiveParameters['display.decimals'] = 1;
    expect(formatDisplayedAmount(1234567)).toBe('1.2');
    expect(amountUnit()).toBe('万元');
    expect(money(1234567)).toBe('1.2 万元');
    expect(yuan(1234567)).toBe('12,345.67');
  });
  it('formats zero and negative amounts at the requested precision', () => {
    effectiveParameters['display.decimals'] = 0;
    expect(formatDisplayedAmount(0)).toBe('0');
    expect(formatDisplayedAmount(-123456)).toBe('-1,235');
    expect(formatDisplayedAmount(123, 2)).toBe('1.23');
  });
  it('supports explicit query periods without mutating platform default', () => {
    const [monthStart, today] = defaultReportRange('month');
    expect(monthStart).toBe(`${today.slice(0, 7)}-01`);
    const [yearStart] = defaultReportRange('year');
    expect(yearStart).toBe(`${today.slice(0, 4)}-01-01`);
    expect(effectiveParameters['display.default_period']).toBe('year');
  });
});
