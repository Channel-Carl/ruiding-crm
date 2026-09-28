/** 环比只在正基数上展示百分比；零基数、亏损基数使用金额差额。 */
export function compareMonthlyAmount(current: number | null, previous: number | null) {
  if (current === null || previous === null) return null;
  const difference = current - previous;
  return {
    difference,
    percent:
      previous > 0 ? (difference / previous) * 100 : previous === 0 && current === 0 ? 0 : null,
  };
}

/** 缺失金额断线，不能在图上补成零或连接跨过未核算月份。 */
export function trendLinePath(
  values: (number | null)[],
  x: (index: number) => number,
  y: (value: number) => number,
) {
  let connected = false;
  return values
    .map((value, index) => {
      if (value === null) {
        connected = false;
        return '';
      }
      const point = `${connected ? 'L' : 'M'} ${x(index)} ${y(value)}`;
      connected = true;
      return point;
    })
    .join(' ');
}
