import type { AcquisitionCandidate } from '@ruiding/shared';

/**
 * 格式化公开获客中的预算金额展示文本：
 * 剥离原文/提取结果中混入的“预算”、“预算金额”、“采购预算”等冗余前缀与冒号，
 * 直接返回干净的金额文本（如“152.0万元”）；无有效金额或未公布时返回空字符串。
 */
export function formatBudgetAmount(
  candidateOrFacts: AcquisitionCandidate | AcquisitionCandidate['facts'] | undefined | null,
): string {
  if (!candidateOrFacts) return '';
  const facts = Array.isArray(candidateOrFacts) ? candidateOrFacts : candidateOrFacts.facts;
  if (!facts) return '';
  const raw = facts.find((f) => f.field === 'budget')?.value;
  if (!raw) return '';
  let str = raw.trim();
  if (['待核', '预算待核', '未公布', '-', '暂无', '无'].includes(str)) return '';
  str = str
    .replace(/^(?:(?:预算金额|采购预算|项目预算|采购金额|预算|金额)\s*[:：]?\s*)+/gi, '')
    .trim();
  return str || raw.trim();
}
