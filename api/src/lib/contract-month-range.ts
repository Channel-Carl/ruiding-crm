/** 合同号固定RDYYMMDDNNN，核算归属固定20YY；上下界使用现有合同号索引。 */
export function contractNumberMonthRange(startMonth: string, endMonth: string) {
  if (startMonth > '2099-12' || endMonth < '2000-01' || endMonth < startMonth) {
    // 固定20YY编号不可能落在该期间；保留明确的空范围。
    return { start: 'RE', end: 'RD' };
  }
  const prefix = (month: string) => `RD${month.slice(2, 4)}${month.slice(5, 7)}`;
  return {
    start: startMonth < '2000-01' ? 'RD000000000' : `${prefix(startMonth)}00000`,
    end: endMonth > '2099-12' ? 'RD999999999' : `${prefix(endMonth)}99999`,
  };
}
