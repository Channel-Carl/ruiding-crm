import { describe, expect, it } from 'vitest';
import { acquisitionClassificationConfigSchema, type AcquisitionCandidate } from '@ruiding/shared';
import {
  classifyAcquisitionCandidate,
  cloneDefaultAcquisitionClassificationConfig,
} from '../../web/src/modules/acquisition/utils/classification';

const candidate = (extra: Partial<AcquisitionCandidate> = {}): AcquisitionCandidate => ({
  kind: 'procurement',
  buyer: '虚构测试大学',
  role: '采购人',
  title: '虚构测试采购',
  projectNo: 'TEST-001',
  packageNo: '01',
  roundKey: 'https://public.example.org/notices/1',
  canonicalUrl: 'https://public.example.org/notices/1',
  previousCandidateId: null,
  relationEvidenceId: null,
  demands: [{ name: '虚构测试仪器', group: '叶片气孔', basis: '仅用于自动化测试' }],
  facts: [],
  evidence: [
    {
      id: 'e1',
      traceId: 1,
      url: 'https://public.example.org/notices/1',
      location: '测试段落',
      summary: '虚构测试证据',
      kind: 'original',
      tablesRead: true,
    },
  ],
  judgment: '虚构测试判断',
  unknowns: [],
  nextSteps: ['人工复核'],
  ...extra,
});

describe('acquisition candidate classification', () => {
  it('uses the verified numeric budget instead of guessing from the raw amount text', () => {
    const config = cloneDefaultAcquisitionClassificationConfig();
    const verified = classifyAcquisitionCandidate(
      candidate({
        productFit: 'core_match',
        facts: [
          { field: 'stage', value: 'intention', evidenceIds: ['e1'] },
          {
            field: 'budget',
            value: '人民币60万元（整包）',
            amountWan: 60,
            evidenceIds: ['e1'],
          },
        ],
      }),
      config,
    );
    expect(verified.amountTier).toBe('large');
    expect(verified.position.id).toBe('golden-intent');
    const rawOnly = classifyAcquisitionCandidate(
      candidate({ facts: [{ field: 'budget', value: '人民币60万元', evidenceIds: ['e1'] }] }),
      config,
    );
    expect(rawOnly.amountTier).toBe('unknown');
  });

  it('derives expiry from the current date and does not discard result notices as old tenders', () => {
    const config = cloneDefaultAcquisitionClassificationConfig();
    const open = candidate({
      facts: [
        { field: 'stage', value: 'open', evidenceIds: ['e1'] },
        {
          field: 'deadline',
          value: '投标截止2026-11-03',
          date: '2026-11-03',
          evidenceIds: ['e1'],
        },
      ],
    });
    expect(classifyAcquisitionCandidate(open, config, '2026-11-04').exclusions).toContain(
      'deadline_passed',
    );
    expect(classifyAcquisitionCandidate(open, config, '2026-11-03').exclusions).not.toContain(
      'deadline_passed',
    );
    const result = candidate({
      facts: open.facts.map((fact) =>
        fact.field === 'stage' ? { ...fact, value: 'result' as const } : fact,
      ),
    });
    expect(classifyAcquisitionCandidate(result, config, '2026-11-04').exclusions).toEqual([]);
  });

  it('keeps hard exclusions out of ordinary positioning even when another rule matches', () => {
    const classified = classifyAcquisitionCandidate(
      candidate({
        productFit: 'core_match',
        exclusionFlags: [
          { code: 'import_restricted', basis: '虚构测试限国产', evidenceIds: ['e1'] },
        ],
        facts: [
          { field: 'stage', value: 'intention', evidenceIds: ['e1'] },
          {
            field: 'budget',
            value: '人民币80万元',
            amountWan: 80,
            evidenceIds: ['e1'],
          },
        ],
      }),
      cloneDefaultAcquisitionClassificationConfig(),
    );
    expect(classified.position.id).toBe('system-excluded');
    expect(classified.exclusions).toEqual(['import_restricted']);
  });

  it('distinguishes direct mobile, other phone, email-only and missing contacts', () => {
    const config = cloneDefaultAcquisitionClassificationConfig();
    expect(
      classifyAcquisitionCandidate(
        candidate({
          contacts: [
            {
              organization: '虚构测试大学',
              role: 'project',
              phone: '+86 138-0000-0000',
              evidenceIds: ['e1'],
            },
          ],
        }),
        config,
      ).reachability,
    ).toBe('has_mobile');
    expect(
      classifyAcquisitionCandidate(
        candidate({
          contacts: [
            {
              organization: '虚构代理机构',
              role: 'agency',
              phone: '13800000000',
              evidenceIds: ['e1'],
            },
          ],
        }),
        config,
      ).reachability,
    ).toBe('has_phone');
    expect(
      classifyAcquisitionCandidate(
        candidate({
          contacts: [
            {
              organization: '虚构测试大学',
              role: 'buyer',
              email: 'public@example.org',
              evidenceIds: ['e1'],
            },
          ],
        }),
        config,
      ).reachability,
    ).toBe('email_only');
    expect(classifyAcquisitionCandidate(candidate(), config).reachability).toBe('missing');
  });

  it('rejects unsafe or ambiguous local rule configurations', () => {
    const config = cloneDefaultAcquisitionClassificationConfig();
    expect(
      acquisitionClassificationConfigSchema.safeParse({
        ...config,
        highAmountWan: config.mediumAmountWan,
      }).success,
    ).toBe(false);
    expect(
      acquisitionClassificationConfigSchema.safeParse({
        ...config,
        rules: [
          ...config.rules,
          {
            ...config.rules[0]!,
            id: 'empty-custom',
            conditions: { stages: [], amountTiers: [], productFits: [], reachability: [] },
          },
        ],
      }).success,
    ).toBe(false);
  });
});
