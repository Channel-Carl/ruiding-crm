import { describe, expect, it } from 'vitest';
import {
  acquisitionLedgerIsHandSearch,
  acquisitionOpsBadge,
  acquisitionOpsStatusTone,
} from '../../web/src/modules/acquisition/utils/ops-badge';

describe('acquisition ops badge', () => {
  it('keeps the hand-search x/33 badge when the mode is missing or hand_search', () => {
    expect(
      acquisitionOpsBadge({ researchMode: undefined, candidateCount: null, handSearchComplete: 4 }),
    ).toEqual({ mode: 'hand_search', text: '4/33' });
    expect(
      acquisitionOpsBadge({ researchMode: 'hand_search', candidateCount: 9, handSearchComplete: 0 }),
    ).toEqual({ mode: 'hand_search', text: '0/33' });
    expect(acquisitionLedgerIsHandSearch(undefined)).toBe(true);
    expect(acquisitionLedgerIsHandSearch('hand_search')).toBe(true);
  });

  it('shows this ELT batch candidate count and switches the coverage ledger', () => {
    expect(
      acquisitionOpsBadge({ researchMode: 'elt', candidateCount: 12, handSearchComplete: 0 }),
    ).toEqual({ mode: 'elt', text: 'ELT 12' });
    expect(
      acquisitionOpsBadge({ researchMode: 'elt', candidateCount: null, handSearchComplete: 7 }),
    ).toEqual({ mode: 'elt', text: 'ELT 0' });
    expect(acquisitionLedgerIsHandSearch('elt')).toBe(false);
  });

  it('drives the status lamp only from status', () => {
    expect(acquisitionOpsStatusTone('success')).toBe('ok');
    expect(acquisitionOpsStatusTone('partial')).toBe('warn');
    expect(acquisitionOpsStatusTone('failed')).toBe('fail');
    expect(acquisitionOpsStatusTone(undefined)).toBe('ok');
  });
});
