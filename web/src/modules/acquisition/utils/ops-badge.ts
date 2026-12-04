import { acquisitionResearchMode, type AcquisitionResearchMode } from '@ruiding/shared';

/** Display uses only the stored research mode. Missing values stay on the hand-search badge. */
export function acquisitionOpsBadge(input: {
  researchMode: unknown;
  candidateCount: number | null | undefined;
  handSearchComplete: number;
}): { mode: AcquisitionResearchMode; text: string } {
  const mode = acquisitionResearchMode(input.researchMode);
  if (mode === 'elt') return { mode, text: `ELT ${input.candidateCount ?? 0}` };
  return { mode, text: `${input.handSearchComplete}/33` };
}

export function acquisitionLedgerIsHandSearch(researchMode: unknown) {
  return acquisitionResearchMode(researchMode) !== 'elt';
}

/** The status lamp follows run status alone. */
export function acquisitionOpsStatusTone(status: string | undefined): 'ok' | 'warn' | 'fail' {
  if (status === 'failed') return 'fail';
  if (status === 'partial') return 'warn';
  return 'ok';
}
