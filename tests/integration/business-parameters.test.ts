import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import {
  BusinessParametersService,
  readBusinessParameters,
  businessParameterGuardStatement,
} from '../../api/src/modules/system/business-parameters.service';
import { AccountRepository } from '../../api/src/db/repositories/account.repository';
import { runGuardedBatch } from '../../api/src/db/transaction/guarded-batch';
import type { SaveBusinessParametersRequest } from '@ruiding/shared';
async function call(path: string, body?: unknown, cookie?: string, method?: string) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://localhost/api/v1${path}`, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: {
        Origin: env.APP_ORIGIN,
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(path === '/setup/admin'
          ? { 'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token' }
          : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
async function setup() {
  await call('/setup/admin', {
    username: 'parameters-root',
    displayName: '参数管理员',
    password: 'LocalDevPassw0rd!',
  });
  const response = await call('/auth/login', {
    username: 'parameters-root',
    password: 'LocalDevPassw0rd!',
  });
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0]!;
  const actor = (await new AccountRepository(env.DB).findByNormalizedUsername('parameters-root'))!;
  return { cookie, actor, now: new Date().toISOString(), ipHash: null };
}
async function input(
  key: string,
  value: unknown,
  group = 'notification',
): Promise<SaveBusinessParametersRequest> {
  const snapshot = await readBusinessParameters(env.DB);
  return {
    group: group as SaveBusinessParametersRequest['group'],
    changes: { [key]: value },
    expectedTokens: { [key]: snapshot.tokens[key]! },
    reason: '测试参数更新',
    requestId: crypto.randomUUID(),
  };
}
describe('business parameter atomic management', () => {
  it('authenticates management and validates without mutating', async () => {
    expect((await call('/system/business-parameters')).status).toBe(401);
    const source = await setup();
    expect((await call('/system/business-parameters', undefined, source.cookie)).status).toBe(200);
    const request = await input('security.session_days', 300);
    expect((await call('/system/business-parameters', request, source.cookie, 'PUT')).status).toBe(
      422,
    );
    expect(
      (
        await env.DB.prepare(
          "SELECT value_json FROM system_setting WHERE key='security.session_days'",
        ).first<{ value_json: string }>()
      )?.value_json,
    ).toBe('7');
  });
  it('atomically writes multiple keys, audits exact field names, replays and rejects stale saves', async () => {
    const source = await setup();
    const service = new BusinessParametersService(env.DB);
    const request = await input('notification.task_due_days', 3);
    const result = await service.save(request, source);
    expect(result.values['notification.task_due_days']).toBe(3);
    await service.save(request, source);
    expect(
      (await env.DB.prepare(
        "SELECT COUNT(*) n FROM audit_log WHERE action='business_parameters.update' AND request_id=?",
      )
        .bind(request.requestId)
        .first<{ n: number }>())!.n,
    ).toBe(1);
    await expect(
      service.save(
        {
          ...request,
          requestId: crypto.randomUUID(),
          changes: { 'notification.task_due_days': 4 },
        },
        source,
      ),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    const field = await input('field.delivery.create.recipientPhone', 'required', 'field');
    await service.save(field, source);
    const audit = await env.DB.prepare('SELECT after_json FROM audit_log WHERE request_id=?')
      .bind(field.requestId)
      .first<{ after_json: string }>();
    expect(JSON.parse(audit!.after_json).entries).toContainEqual({
      key: 'field.delivery.create.recipientPhone',
      value: 'required',
    });
    await expect(
      service.save({ ...request, changes: { 'notification.task_due_days': 5 } }, source),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
  it('rolls back all business writes if a field rule changes after validation and guard produces no success audit', async () => {
    const source = await setup();
    const service = new BusinessParametersService(env.DB);
    const snapshot = await readBusinessParameters(env.DB);
    const before = (await env.DB.prepare('SELECT COUNT(*) n FROM audit_log').first<{
      n: number;
    }>())!.n;
    await runGuardedBatch(env.DB, [businessParameterGuardStatement(env.DB, snapshot)]);
    expect(
      (await env.DB.prepare('SELECT COUNT(*) n FROM audit_log').first<{ n: number }>())!.n,
    ).toBe(before);
    await service.save(await input('notification.task_due_days', 9), source);
    await expect(
      runGuardedBatch(env.DB, [
        env.DB.prepare("UPDATE account SET display_name='should-rollback' WHERE id=?").bind(
          source.actor.id,
        ),
        businessParameterGuardStatement(env.DB, snapshot),
      ]),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await new AccountRepository(env.DB).findById(source.actor.id))!.display_name).toBe(
      '参数管理员',
    );
  });
  it('filters public effective values and prevents nonadmin saves', async () => {
    const source = await setup();
    const service = new BusinessParametersService(env.DB);
    const none = await service.effective({ id: -1, isAdmin: 0 });
    expect(Object.keys(none.values)).toHaveLength(0);
    await expect(
      service.save(await input('notification.task_due_days', 1), {
        ...source,
        actor: { ...source.actor, is_admin: 0 },
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const snapshot = await readBusinessParameters(env.DB);
    await env.DB.prepare('UPDATE account SET is_admin=0 WHERE id=?').bind(source.actor.id).run();
    await expect(
      service.save(await input('notification.task_due_days', 1), source),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await readBusinessParameters(env.DB)).values).toEqual(snapshot.values);
    await env.DB.prepare('UPDATE account SET is_admin=1 WHERE id=?').bind(source.actor.id).run();
  });
  it('rejects stale ABA values and multi-key conflicts without a partial save', async () => {
    const source = await setup();
    const service = new BusinessParametersService(env.DB);
    await service.save(await input('notification.task_due_days', 2), source);
    const old = await input('notification.task_due_days', 4);
    await service.save(await input('notification.task_due_days', 3), source);
    await service.save(await input('notification.task_due_days', 2), source);
    await expect(service.save(old, source)).rejects.toMatchObject({ code: 'STALE_WRITE' });
    const snapshot = await readBusinessParameters(env.DB);
    const request = {
      ...(await input('notification.task_due_days', 4)),
      changes: { 'notification.task_due_days': 4, 'notification.due_window_days': 14 },
      expectedTokens: {
        'notification.task_due_days': snapshot.tokens['notification.task_due_days']!,
        'notification.due_window_days': snapshot.tokens['notification.due_window_days']!,
      },
    };
    await service.save(await input('notification.due_window_days', 8), source);
    await expect(service.save(request, source)).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await readBusinessParameters(env.DB)).values['notification.task_due_days']).toBe(2);
  });
  it('enforces HTTP admin protection and returns only the viewer module parameters', async () => {
    const source = await setup();
    await env.DB.prepare(
      `INSERT INTO account(username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
      SELECT 'parameters-viewer','parameters-viewer',password_algorithm,password_iterations,password_salt,password_hash,'普通查看人',0,1,0,password_changed_at,created_at,updated_at FROM account WHERE id=?`,
    )
      .bind(source.actor.id)
      .run();
    const viewer = (await new AccountRepository(env.DB).findByNormalizedUsername(
      'parameters-viewer',
    ))!;
    await env.DB.prepare(
      "INSERT INTO account_permission(account_id,module,can_view,can_edit,can_archive,updated_at,updated_by_account_id) VALUES(?,'inventory',1,0,0,?,?)",
    )
      .bind(viewer.id, source.now, source.actor.id)
      .run();
    const login = await call('/auth/login', {
      username: 'parameters-viewer',
      password: 'LocalDevPassw0rd!',
    });
    expect(login.status).toBe(200);
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
    expect((await call('/system/business-parameters', undefined, cookie)).status).toBe(403);
    expect(
      (
        await call(
          '/system/business-parameters',
          await input('notification.task_due_days', 4),
          cookie,
          'PUT',
        )
      ).status,
    ).toBe(403);
    expect((await call('/business-parameters/effective')).status).toBe(401);
    const response = await call('/business-parameters/effective', undefined, cookie);
    const effective = (await response.json()) as {
      data: { values: Record<string, unknown>; tokens: Record<string, unknown> };
    };
    expect(effective.data.values).toHaveProperty('inventory.safety_stock');
    expect(effective.data.values).toHaveProperty('display.page_size');
    expect(effective.data.values).not.toHaveProperty('field.contact.create.title');
    expect(effective.data.values).not.toHaveProperty('notification.warranty_days');
    expect(effective.data.tokens).not.toHaveProperty('security.session_days');
  });
  it('rejects corrupt persisted config and does not silently fall back', async () => {
    const source = await setup();
    await env.DB.prepare(
      "INSERT INTO system_setting(key,value_json,description,updated_by_account_id,updated_at) VALUES('payment.overdue_bands','[30,7]','invalid',?,?)",
    )
      .bind(source.actor.id, source.now)
      .run();
    await expect(readBusinessParameters(env.DB)).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    await env.DB.prepare("DELETE FROM system_setting WHERE key='payment.overdue_bands'").run();
  });
  it('rejects nonexistent product overrides and leaves defaults unchanged', async () => {
    const source = await setup();
    const service = new BusinessParametersService(env.DB);
    await expect(
      service.save(
        await input('inventory.product_safety_stock', { '999999': 0 }, 'inventory'),
        source,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await readBusinessParameters(env.DB)).values['inventory.product_safety_stock']).toEqual(
      {},
    );
  });
});
