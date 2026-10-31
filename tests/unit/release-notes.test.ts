import { describe, expect, it } from 'vitest';
import { visibleReleases } from '../../api/src/modules/system/release-notes.service';
import {
  RELEASE_NOTES,
  releaseManifestSchema,
  type ReleaseDefinition,
} from '../../api/src/modules/system/release-notes.data';
const fields = { amount: false, actualAmount: false, buyer: false, paymentStatus: false };
const item = (id: string, access: ReleaseDefinition['items'][number]['access']) => ({
  id,
  category: 'feature' as const,
  title: `${id}-title`,
  content: id,
  access,
});
const common = {
  requiredModules: [],
  requiresAdmin: false,
  requiredContractFields: [],
} satisfies ReleaseDefinition['items'][number]['access'];
const manifest: ReleaseDefinition[] = [
  {
    releaseId: 'old',
    releasedAt: '2026-01-01T00:00:00.000Z',
    items: [
      item('common', common),
      item('contract', { ...common, requiredModules: ['contract'] }),
      item('amount', {
        ...common,
        requiredModules: ['contract'],
        requiredContractFields: ['amount'],
      }),
      item('legacy', { ...common, requiredAnyModules: ['research', 'opportunity'] }),
    ],
  },
  {
    releaseId: 'new',
    releasedAt: '2026-02-01T00:00:00.000Z',
    items: [item('admin', { ...common, requiresAdmin: true })],
  },
];
describe('release visibility and manifest validation', () => {
  it('filters entries and empty versions before exposing any projection', () => {
    const visible = visibleReleases(manifest, {
      admin: false,
      modules: new Set(['contract', 'research']),
      fields,
    });
    expect(visible).toHaveLength(1);
    expect(visible[0].items.map((i) => i.id)).toEqual(['common', 'contract', 'legacy']);
    expect(visible[0].items[1]).toEqual({
      id: 'contract',
      category: 'feature',
      title: 'contract-title',
      content: 'contract',
    });
    expect(JSON.stringify(visible)).not.toMatch(/requiresAdmin|new|amount/);
    expect(
      visibleReleases(manifest, {
        admin: false,
        modules: new Set(['contract']),
        fields: { ...fields, amount: true },
      })[0].items.map((i) => i.id),
    ).toContain('amount');
    expect(visibleReleases(manifest, { admin: true, modules: new Set(), fields })).toHaveLength(2);
  });
  it('production manifest validates; duplicate IDs, unknown rights and implicit scope fail', () => {
    expect(releaseManifestSchema.safeParse(RELEASE_NOTES).success).toBe(true);
    expect(releaseManifestSchema.safeParse([...manifest, manifest[0]]).success).toBe(false);
    expect(
      releaseManifestSchema.safeParse([
        {
          ...manifest[0],
          items: [
            { ...manifest[0].items[0], access: { ...common, requiredModules: ['not-a-module'] } },
          ],
        },
      ]).success,
    ).toBe(false);
    expect(
      releaseManifestSchema.safeParse([
        { ...manifest[0], items: [{ id: 'x', content: 'x', category: 'feature' }] },
      ]).success,
    ).toBe(false);
  });
  it('requires a short title and details for every entry', () => {
    for (const title of [undefined, '', '  ', 'x'.repeat(81)]) {
      expect(
        releaseManifestSchema.safeParse([
          { ...manifest[0], items: [{ ...manifest[0].items[0], title }] },
        ]).success,
      ).toBe(false);
    }
  });
  it('keeps administrator and module announcements out of unrelated accounts', () => {
    const releases = visibleReleases(RELEASE_NOTES, {
      admin: false,
      modules: new Set(['asset']),
      fields,
    });
    const recent = releases.find((release) => release.releaseId === '2026-10-26.3')!;
    expect(recent.items.map((entry) => entry.id)).toContain('asset-maintenance');
    expect(recent.items.map((entry) => entry.id)).not.toEqual(
      expect.arrayContaining([
        'business-undo',
        'product-maintenance-defaults',
        'list-system-defaults',
      ]),
    );
    expect(JSON.stringify(recent)).not.toMatch(
      /录错的合同|统一的维护项目|共用的列表默认|客户组织树/,
    );
  });
});
