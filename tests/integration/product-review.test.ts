import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import type { ProductPublic } from '@ruiding/shared';
import { ProductService } from '../../api/src/modules/catalog/product.service';
import type { AccountRow } from '../../api/src/db/repositories/account.repository';

let cookie = '';
type ResponseBody = {
  data: ProductPublic & { items: ProductPublic[]; total: number };
  error: { fields: Record<string, string> };
};
async function call(path: string, payload?: unknown, method = 'POST', authenticated = true) {
  const headers = new Headers({ Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' });
  if (authenticated) headers.set('Cookie', cookie);
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://localhost/api/v1${path}`, {
      method,
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as ResponseBody, response };
}
beforeAll(async () => {
  // Setup requires the bootstrap header.
  const ctx = createExecutionContext();
  const setup = await worker.fetch(
    new Request('https://localhost/api/v1/setup/admin', {
      method: 'POST',
      headers: {
        Origin: env.APP_ORIGIN,
        'Content-Type': 'application/json',
        'X-Bootstrap-Token': env.BOOTSTRAP_TOKEN!,
      },
      body: JSON.stringify({
        username: 'product-admin',
        displayName: '虚构产品管理员',
        password: 'LocalDevPassw0rd!',
      }),
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  expect(setup.status).toBe(201);
  const login = await call('/auth/login', {
    username: 'product-admin',
    password: 'LocalDevPassw0rd!',
  });
  expect(login.status).toBe(200);
  cookie = login.response.headers.get('set-cookie')!.split(';')[0]!;
  expect(cookie.startsWith(SESSION_COOKIE_NAME)).toBe(true);
});
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM product').run();
});
const base = {
  brand: 'METER',
  model: 'ZL6',
  name: '数据采集器',
  category: 'instrument',
  inventoryMode: 'serial',
  createsCustomerAsset: true,
};
async function initial() {
  const result = await call('/products', base);
  expect(result.status).toBe(201);
  return result.body.data as ProductPublic;
}
describe('product specification and review', () => {
  it('does not force review solely because a generic product name is shared', async () => {
    expect((await call('/products', { ...base, brand: 'Shared', model: 'ONE' })).status).toBe(201);
    expect((await call('/products', { ...base, brand: 'Shared', model: 'TWO' })).status).toBe(201);
  });
  it('rolls back creation and audit if a candidate changes between review and the atomic batch', async () => {
    const original = await initial();
    const input = { ...base, specification: '并发测试配置' };
    const pause = await call('/products', input);
    const actor = await env.DB.prepare(
      "SELECT * FROM account WHERE username_normalized='product-admin'",
    ).first<AccountRow>();
    const racingDb = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        await env.DB.prepare('UPDATE product SET row_version=row_version+1 WHERE id=?')
          .bind(original.id)
          .run();
        return env.DB.batch(statements);
      },
    } as D1Database;
    await expect(
      new ProductService(racingDb).create({
        ...input,
        actor: actor!,
        now: '2026-10-13T00:00:00Z',
        requestId: 'race-review-test',
        ipHash: null,
        reviewFingerprint: pause.body.error.fields.reviewFingerprint,
        reviewReason: '配置不同',
      }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect(
      (await env.DB.prepare('SELECT COUNT(*) AS count FROM product').first<{ count: number }>())
        ?.count,
    ).toBe(1);
    expect(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM audit_log WHERE request_id='race-review-test'",
        ).first<{ count: number }>()
      )?.count,
    ).toBe(0);
  });
  it('pauses exact identity, accepts a different configuration after review, and audits the reason', async () => {
    const original = await initial();
    const duplicate = await call('/products', { ...base, brand: 'meter' });
    expect(duplicate.status).toBe(409);
    expect(JSON.parse(duplicate.body.error.fields.candidates)[0].id).toBe(original.id);
    const changed = { ...base, specification: '扩展配置' };
    const pause = await call('/products', changed);
    expect(pause.status).toBe(409);
    const created = await call('/products', {
      ...changed,
      reviewFingerprint: pause.body.error.fields.reviewFingerprint,
      reviewReason: '与原产品的附件配置不同',
    });
    expect(created.status).toBe(201);
    expect(created.body.data.specification).toBe('扩展配置');
    expect(created.body.data.id).not.toBe(original.id);
    const audit = await env.DB.prepare(
      "SELECT reason,after_json FROM audit_log WHERE entity_id=? AND action='product.create'",
    )
      .bind(created.body.data.id)
      .first<{ reason: string; after_json: string }>();
    expect(audit?.reason).toBe('与原产品的附件配置不同');
    expect(JSON.parse(audit!.after_json).reviewedCandidates).toEqual([
      { id: original.id, rowVersion: original.rowVersion },
    ]);
  });
  it('finds the ZL6 clue in a manufacturer-code product name across brand spelling', async () => {
    const original = await initial();
    const response = await call('/products', {
      ...base,
      brand: '美国Meter',
      model: '40175',
      name: 'ZL6数据采集器',
    });
    expect(response.status).toBe(409);
    expect(
      JSON.parse(response.body.error.fields.candidates).some(
        (p: ProductPublic) => p.id === original.id,
      ),
    ).toBe(true);
    const allowed = await call('/products', {
      ...base,
      brand: '美国Meter',
      model: '40175',
      name: 'ZL6数据采集器',
      reviewFingerprint: response.body.error.fields.reviewFingerprint,
      reviewReason: '核对后此货号配置不适用已有档案',
    });
    expect(allowed.status).toBe(201);
  });
  it('rejects confirmation after input or candidate versions change', async () => {
    const original = await initial();
    const input = { ...base, specification: '另一种配置' };
    const pause = await call('/products', input);
    const confirmation = {
      reviewFingerprint: pause.body.error.fields.reviewFingerprint,
      reviewReason: '确认配置不同',
    };
    expect(
      (await call('/products', { ...input, ...confirmation, specification: '再次修改的配置' }))
        .status,
    ).toBe(409);
    await env.DB.prepare('UPDATE product SET row_version=row_version+1 WHERE id=?')
      .bind(original.id)
      .run();
    expect((await call('/products', { ...input, ...confirmation })).status).toBe(409);
    expect(
      (await env.DB.prepare('SELECT COUNT(*) AS count FROM product').first<{ count: number }>())
        ?.count,
    ).toBe(1);
  });
  it('includes inactive/unconfigured products and does not conflate BASIC with ZL6', async () => {
    const original = await initial();
    await env.DB.prepare('UPDATE product SET is_active=0,inventory_mode=NULL WHERE id=?')
      .bind(original.id)
      .run();
    const input = { ...base, model: 'ZL6 BASIC' };
    const pause = await call('/products', input);
    expect(pause.status).toBe(409);
    const created = await call('/products', {
      ...input,
      reviewFingerprint: pause.body.error.fields.reviewFingerprint,
      reviewReason: 'BASIC 型号功能不同',
    });
    expect(created.status).toBe(201);
  });
  it('guards product identity edits but permits unrelated edits without repeated review', async () => {
    const original = await initial();
    const other = await call('/products', {
      ...base,
      brand: 'Other',
      model: 'DIFFERENT',
      name: '其它仪器',
    });
    expect(other.status).toBe(201);
    const target = other.body.data;
    const pause = await call(
      `/products/${target.id}`,
      { ...base, specification: '另一配置', rowVersion: target.rowVersion },
      'PATCH',
    );
    expect(pause.status).toBe(409);
    const changed = await call(
      `/products/${target.id}`,
      {
        ...base,
        specification: '另一配置',
        rowVersion: target.rowVersion,
        reviewFingerprint: pause.body.error.fields.reviewFingerprint,
        reviewReason: '型号归类更正，配置不同',
      },
      'PATCH',
    );
    expect(changed.status).toBe(200);
    expect(
      (
        await call(
          `/products/${original.id}`,
          { description: '普通说明修改', rowVersion: original.rowVersion },
          'PATCH',
        )
      ).status,
    ).toBe(200);
  });
  it('searches past 300 products, paginates all matches, and applies stockable filtering before pagination', async () => {
    const statements = Array.from({ length: 321 }, (_, index) =>
      env.DB.prepare(
        `INSERT INTO product
      (brand,brand_normalized,model,model_normalized,name,category,inventory_mode,specification,specification_normalized,created_at,updated_at)
      VALUES ('Paging','paging',?,?,'分页测试','instrument',?,? ,?,'2026-10-13','2026-10-13')`,
      ).bind(
        `MODEL${index}`,
        `model${index}`,
        index % 2 ? 'none' : 'serial',
        index === 320 ? '宽量程' : '',
        index === 320 ? '宽量程' : '',
      ),
    );
    for (let i = 0; i < statements.length; i += 80) await env.DB.batch(statements.slice(i, i + 80));
    const result = await call('/products?q=Paging%20MODEL320&pageSize=20', undefined, 'GET');
    expect(result.body.data.total).toBe(1);
    expect(result.body.data.items[0].specification).toBe('宽量程');
    const first = await call(
      '/products?brand=Paging&inventoryMode=stockable&pageSize=20',
      undefined,
      'GET',
    );
    const last = await call(
      '/products?brand=Paging&inventoryMode=stockable&pageSize=20&page=9',
      undefined,
      'GET',
    );
    expect(first.body.data.total).toBe(161);
    expect(last.body.data.items.length).toBe(1);
    expect(last.body.data.items[0].inventoryMode).toBe('serial');
  });
  it('enforces normalized three-part uniqueness at the database boundary', async () => {
    const original = await initial();
    await expect(
      env.DB.prepare(
        `INSERT INTO product (brand,brand_normalized,model,model_normalized,name,category,created_at,updated_at)
      VALUES ('METER','meter','ZL6','zl6','重复','instrument','2026-10-13','2026-10-13')`,
      ).run(),
    ).rejects.toThrow(/UNIQUE/);
    expect(original.specification).toBe('');
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  });
  it('rejects missing auth and invalid review data at the route boundary', async () => {
    expect((await call('/products', base, 'POST', false)).status).toBe(401);
    expect((await call('/products', { ...base, reviewReason: '  ' })).status).toBe(422);
    expect((await call('/products', { ...base, reviewFingerprint: 'force' })).status).toBe(422);
  });

  it('pauses when brand prefix / alias collision is detected and lists existing brand products', async () => {
    // 1. Existing brand Haglof
    const haglof = await call('/products', {
      ...base,
      brand: 'Haglof',
      model: 'CO300-5.15',
      name: '树木生长锥',
    });
    expect(haglof.status).toBe(201);

    // 2. Attempt to create RDhaglof with a brand new model
    const collision = await call('/products', {
      ...base,
      brand: 'RDhaglof',
      model: 'NEW-MODEL-01',
      name: '新测具',
    });
    expect(collision.status).toBe(409);
    expect(collision.body.error.message).toContain('系统检测到已有相似品牌【Haglof】');
    const candidates = JSON.parse(collision.body.error.fields.candidates);
    expect(candidates.some((c: ProductPublic) => c.brand === 'Haglof')).toBe(true);

    // 3. User provides reviewReason and succeeds
    const allowed = await call('/products', {
      ...base,
      brand: 'RDhaglof',
      model: 'NEW-MODEL-01',
      name: '新测具',
      reviewFingerprint: collision.body.error.fields.reviewFingerprint,
      reviewReason: '自研贴牌型号，与原厂不同',
    });
    expect(allowed.status).toBe(201);

    // 4. GET /products/brands returns unique sorted list
    const brandsRes = await call('/products/brands', undefined, 'GET');
    expect(brandsRes.status).toBe(200);
    const brandsList = brandsRes.body.data as unknown as string[];
    expect(brandsList).toContain('Haglof');
    expect(brandsList).toContain('RDhaglof');
  });
});
