import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { feedbackAccount, feedbackCall as call, feedbackSource } from './release-feedback-fixture';
import { ReleaseNotesService } from '../../api/src/modules/system/release-notes.service';
import type { ReleaseDefinition } from '../../api/src/modules/system/release-notes.data';
const manifest: ReleaseDefinition[] = [
  {
    releaseId: 'old',
    releasedAt: '2026-01-01T00:00:00.000Z',
    items: [
      {
        id: 'general',
        category: 'feature',
        title: 'general-title',
        content: 'general',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
  {
    releaseId: 'restricted',
    releasedAt: '2026-02-01T00:00:00.000Z',
    items: [
      {
        id: 'admin',
        category: 'feature',
        title: 'ADMIN_TITLE_SENTINEL',
        content: 'ADMIN_SENTINEL',
        access: { requiredModules: [], requiresAdmin: true, requiredContractFields: [] },
      },
    ],
  },
];
describe('release read facts', () => {
  it('confirms only displayed page and follows permission changes without reopening read releases', async () => {
    const a = await feedbackAccount();
    const versions: ReleaseDefinition[] = Array.from({ length: 25 }, (_, index) => ({
      releaseId: `page-${index}`,
      releasedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
      items: [
        {
          id: 'public',
          category: 'feature',
          title: 'visible-title',
          content: 'visible',
          access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
        },
        {
          id: 'contract',
          category: 'feature',
          title: 'restricted-title',
          content: 'restricted',
          access: {
            requiredModules: ['contract'],
            requiresAdmin: false,
            requiredContractFields: ['amount'],
          },
        },
      ],
    }));
    const service = new ReleaseNotesService(env.DB, versions);
    const first = await service.list(a, { page: 1, pageSize: 20 }, true);
    expect(first.total).toBe(25);
    expect(first.items).toHaveLength(20);
    await service.mark(
      a,
      first.items.map((r) => r.releaseId),
      feedbackSource(a.id),
    );
    expect((await service.list(a, { page: 1, pageSize: 20 }, true)).total).toBe(5);
    await env.DB.prepare(
      "INSERT INTO account_permission(account_id,module,can_view,can_view_contract_amount,updated_at,updated_by_account_id) VALUES(?,'contract',1,1,'2026-01-01',?)",
    )
      .bind(a.id, a.id)
      .run();
    const expanded = await service.list(a, { page: 1, pageSize: 20 });
    expect(expanded.items[0].read).toBe(true);
    expect(expanded.items[0].items).toHaveLength(2);
    expect((await service.list(a, { page: 1, pageSize: 20 }, true)).total).toBe(5);
    await env.DB.prepare(
      'UPDATE account_permission SET can_view=0,can_view_contract_amount=0 WHERE account_id=?',
    )
      .bind(a.id)
      .run();
    expect((await service.list(a, { page: 1, pageSize: 20 })).items[0].items).toHaveLength(1);
  });
  it('API authenticates, returns safe projection and refuses hidden/mixed confirmations atomically', async () => {
    expect((await call('releases')).status).toBe(401);
    const a = await feedbackAccount();
    const visible = await call('releases', a.cookie);
    expect(visible.status).toBe(200);
    expect(visible.headers.get('Cache-Control')).toBe('private, no-store');
    const data = (await visible.json()).data;
    const pendingBefore = (await (await call('releases/pending', a.cookie)).json()).data.total;
    expect(data.items[0].items[0].title).toBeTruthy();
    expect(data.items[0].items.map((i: { id: string }) => i.id)).not.toContain('feedback-handling');
    expect(JSON.stringify(data)).not.toMatch(
      /requiredModules|requiresAdmin|requiredContractFields/,
    );
    expect(
      (await call('releases/read', a.cookie, { releaseIds: [data.items[0].releaseId, 'hidden'] }))
        .status,
    ).toBe(404);
    expect(
      (
        await call('releases/read', a.cookie, {
          releaseIds: [data.items[0].releaseId],
          accountId: 999,
        })
      ).status,
    ).toBe(422);
    expect((await (await call('releases/pending', a.cookie)).json()).data.total).toBe(
      pendingBefore,
    );
    expect(
      (await call('releases/read', a.cookie, { releaseIds: [data.items[0].releaseId] })).status,
    ).toBe(200);
    expect((await (await call('releases/pending', a.cookie)).json()).data.total).toBe(
      pendingBefore - 1,
    );
  });
  it('older visible unread is found; per-account read is idempotent with no duplicate audit', async () => {
    const a = await feedbackAccount(),
      b = await feedbackAccount();
    const service = new ReleaseNotesService(env.DB, manifest);
    expect(
      (await service.list(a, { page: 1, pageSize: 20 }, true)).items.map((r) => r.releaseId),
    ).toEqual(['old']);
    await expect(
      service.mark(a, ['old', 'restricted'], feedbackSource(a.id)),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await service.list(a, { page: 1, pageSize: 20 }, true)).total).toBe(1);
    await Promise.all([
      service.mark(a, ['old'], feedbackSource(a.id)),
      service.mark(a, ['old'], feedbackSource(a.id)),
    ]);
    expect((await service.list(a, { page: 1, pageSize: 20 }, true)).total).toBe(0);
    expect((await service.list(b, { page: 1, pageSize: 20 }, true)).total).toBe(1);
    const logs = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM audit_log WHERE account_id=? AND action='system_release.read'",
    )
      .bind(a.id)
      .first<{ n: number }>();
    expect(logs?.n).toBe(1);
  });
});
