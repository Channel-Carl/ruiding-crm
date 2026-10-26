import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  feedbackAccount,
  feedbackCall as call,
  feedbackBody,
  feedbackSource,
  now,
} from './release-feedback-fixture';
import { FeedbackService } from '../../api/src/modules/system/feedback.service';
import { FeedbackRepository } from '../../api/src/db/repositories/feedback.repository';
import { EXPORT_TABLES } from '../../api/src/modules/system/data-export-tables';
let a: Awaited<ReturnType<typeof feedbackAccount>>, b: typeof a, admin: typeof a;
beforeAll(async () => {
  a = await feedbackAccount();
  b = await feedbackAccount();
  admin = await feedbackAccount(true);
});
describe('private feedback', () => {
  it('auth, strict writes, bounded safe diagnostics and admin-only stats', async () => {
    expect((await call('feedback')).status).toBe(401);
    expect((await call('feedback/stats', a.cookie)).status).toBe(403);
    expect((await call('feedback?accountId=' + b.id, a.cookie)).status).toBe(403);
    for (const body of [
      { ...feedbackBody(), accountId: b.id },
      { ...feedbackBody(), status: 'resolved' },
      {
        ...feedbackBody(),
        diagnostics: { events: [{ kind: 'page', at: now, page: 'contract', url: 'PRIVATE_URL' }] },
      },
      {
        ...feedbackBody(),
        diagnostics: {
          events: Array.from({ length: 16 }, () => ({ kind: 'runtime_error', at: now })),
        },
      },
    ]) {
      expect((await call('feedback', a.cookie, body)).status).toBe(422);
    }
  });
  it('owner scope applies to list, count, details, filters and updates', async () => {
    const created = await call('feedback', a.cookie, feedbackBody());
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: number } };
    const other = await call('feedback/' + data.id, b.cookie);
    const missing = await call('feedback/999999999', b.cookie);
    expect(other.status).toBe(404);
    expect((await other.json()).error).toEqual((await missing.json()).error);
    const list = await call('feedback', b.cookie);
    expect((await list.json()).data).toMatchObject({ items: [], total: 0 });
    const own = await call('feedback', a.cookie);
    expect(own.headers.get('Cache-Control')).toBe('private, no-store');
    const ownData = (await own.json()).data;
    expect(ownData.items[0]).not.toHaveProperty('diagnostics');
    expect(ownData.items[0]).not.toHaveProperty('description');
    expect(
      (
        await call(
          'feedback/' + data.id,
          a.cookie,
          { status: 'resolved', adminReply: 'ok', rowVersion: 1 },
          'PATCH',
        )
      ).status,
    ).toBe(403);
    expect((await call('feedback/' + data.id, admin.cookie)).status).toBe(200);
    expect(EXPORT_TABLES.map((t) => t.table)).not.toContain('system_feedback');
    const logs = await env.DB.prepare(
      "SELECT before_json,after_json FROM audit_log WHERE entity_type='system_feedback' AND entity_id=?",
    )
      .bind(data.id)
      .all();
    expect(JSON.stringify(logs.results)).not.toMatch(
      /PRIVATE_DESCRIPTION_SENTINEL|breadcrumbs|diagnostics|test\.1/,
    );
  });
  it('same request is idempotent even concurrently, differing payload conflicts', async () => {
    const body = feedbackBody();
    const responses = await Promise.all([
      call('feedback', a.cookie, body),
      call('feedback', a.cookie, body),
    ]);
    expect(responses.map((r) => r.status)).toEqual([201, 201]);
    const [x, y] = await Promise.all(responses.map((r) => r.json()));
    expect(x.data.id).toBe(y.data.id);
    expect((await call('feedback', a.cookie, { ...body, title: 'changed' })).status).toBe(409);
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM audit_log WHERE entity_type='system_feedback' AND entity_id=? AND action='system_feedback.create'",
    )
      .bind(x.data.id)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
  });
  it('requires reply for terminal status, handles reopen, rejects stale updates', async () => {
    const row = (await (await call('feedback', a.cookie, feedbackBody())).json()).data;
    expect(
      (
        await call(
          'feedback/' + row.id,
          admin.cookie,
          { status: 'resolved', adminReply: '', rowVersion: 1 },
          'PATCH',
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await call(
          'feedback/' + row.id,
          admin.cookie,
          { status: 'resolved', adminReply: '已修复 PRIVATE_REPLY', rowVersion: 1 },
          'PATCH',
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          'feedback/' + row.id,
          admin.cookie,
          { status: 'rejected', adminReply: 'stale', rowVersion: 1 },
          'PATCH',
        )
      ).status,
    ).toBe(409);
    expect((await (await call('feedback/' + row.id, a.cookie)).json()).data.adminReply).toContain(
      'PRIVATE_REPLY',
    );
    expect(
      (
        await call(
          'feedback/' + row.id,
          admin.cookie,
          { status: 'pending', adminReply: '重新评估', rowVersion: 2 },
          'PATCH',
        )
      ).status,
    ).toBe(200);
    const audit = await env.DB.prepare(
      "SELECT after_json FROM audit_log WHERE entity_type='system_feedback' AND entity_id=?",
    )
      .bind(row.id)
      .all();
    expect(JSON.stringify(audit)).not.toContain('PRIVATE_REPLY');
    const stats = (await (await call('feedback/stats', admin.cookie)).json()).data;
    const actual = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM system_feedback WHERE status='pending'",
    ).first<{ n: number }>();
    expect(stats.pendingCount).toBe(actual?.n);
  });
  it('audit failures roll back both creation and processing; DB failures are not swallowed', async () => {
    const service = new FeedbackService(env.DB, 'local');
    const row = await service.create(a, feedbackBody(), feedbackSource(a.id));
    const body = feedbackBody();
    await env.DB.exec(
      "CREATE TRIGGER feedback_test_fail BEFORE INSERT ON audit_log WHEN NEW.entity_type='system_feedback' BEGIN SELECT RAISE(ABORT,'forced audit failure'); END",
    );
    try {
      await expect(service.create(a, body, feedbackSource(a.id))).rejects.toThrow(
        'forced audit failure',
      );
      await expect(
        service.patch(
          admin,
          row.id,
          { status: 'resolved', adminReply: 'done', rowVersion: 1 },
          feedbackSource(admin.id),
        ),
      ).rejects.toThrow('forced audit failure');
    } finally {
      await env.DB.exec('DROP TRIGGER feedback_test_fail');
    }
    expect(await new FeedbackRepository(env.DB).findRequest(a.id, body.clientRequestId)).toBeNull();
    expect(await service.detail(a, row.id)).toMatchObject({ status: 'pending', rowVersion: 1 });
  });
  it('clears only expired diagnostics in bounded batches without advancing row versions', async () => {
    const service = new FeedbackService(env.DB, 'local');
    const old = await service.create(a, feedbackBody(), {
      ...feedbackSource(a.id),
      createdAt: '2025-01-01T00:00:00.000Z',
    });
    const current = await service.create(a, feedbackBody(), feedbackSource(a.id));
    await new FeedbackRepository(env.DB).clearExpiredDiagnostics(
      '2026-01-01T00:00:00.000Z',
      now,
      1,
    );
    expect(await service.detail(a, old.id)).toMatchObject({
      diagnostics: null,
      diagnosticsClearedAt: now,
      rowVersion: 1,
      description: old.description,
    });
    expect((await service.detail(a, current.id)).diagnostics).not.toBeNull();
  });
});
