import { env } from 'cloudflare:workers';
import { app } from '../../api/src/app';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
export const now = '2026-10-26T08:00:00.000Z';
export async function feedbackAccount(admin = false) {
  const name = `feedback-${crypto.randomUUID()}`;
  const row = await env.DB.prepare(
    `INSERT INTO account(username,username_normalized,display_name,password_algorithm,password_iterations,password_salt,password_hash,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
    VALUES(?,?,?,'pbkdf2-sha256',1,'test-salt','test-hash',?,1,0,?,?,?)`,
  )
    .bind(name, name, name, Number(admin), now, now, now)
    .run();
  const id = row.meta.last_row_id;
  const token = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO session(account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at) VALUES(?,?,'2099-01-01','2099-01-01',?,?)",
  )
    .bind(id, await sha256Hex(token), now, now)
    .run();
  return { id, isAdmin: Number(admin), cookie: `${SESSION_COOKIE_NAME}=${token}` };
}
export function feedbackCall(path: string, cookie?: string, body?: unknown, method?: string) {
  return app.request(
    `https://localhost/api/v1/system/${path}`,
    {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        Origin: env.APP_ORIGIN,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}
export const feedbackBody = () => ({
  clientRequestId: crypto.randomUUID(),
  type: 'bug' as const,
  title: '测试反馈',
  description: '私密测试标记 PRIVATE_DESCRIPTION_SENTINEL',
  clientBuildId: 'test.1',
  diagnostics: { events: [{ kind: 'page' as const, at: now, page: 'contract' as const }] },
});
export const feedbackSource = (id: number) => ({
  accountId: id,
  createdAt: now,
  requestId: crypto.randomUUID(),
  ipHash: null,
});
