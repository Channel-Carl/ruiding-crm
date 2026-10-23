import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import worker from '../../api/src/index';
import { sha256Hex } from '../../api/src/lib/crypto';
import { SESSION_COOKIE_NAME } from '../../api/src/lib/constants';
import { NotificationRepository } from '../../api/src/db/repositories/notification.repository';
import { NotificationService } from '../../api/src/modules/notification/notification.service';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BusinessRisksService,
  riskKinds,
} from '../../api/src/modules/business-risks/business-risks.service';
import { BusinessRisksRepository } from '../../api/src/db/repositories/business-risks.repository';
import { dispatchCronJobs } from '../../api/src/jobs/cron-dispatcher';
const NOW = '2031-10-22T00:00:00.000Z';
const account = 9975;
async function setting(key: string, value: unknown) {
  await env.DB.prepare(
    `INSERT INTO system_setting(key,value_json,description,updated_by_account_id,updated_at) VALUES(?,?,'consumer test',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json`,
  )
    .bind(key, JSON.stringify(value), account, NOW)
    .run();
}
describe('business parameter consumers', () => {
  beforeAll(async () => {
    await env.DB.prepare(
      `INSERT INTO account(id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,password_changed_at,created_at,updated_at) VALUES(?,'consumer','consumer','pbkdf2-sha256',1,'s','h','consumer',1,?,?,?)`,
    )
      .bind(account, NOW, NOW, NOW)
      .run();
  });
  it('uses the business calendar for timestamp facts on either side of midnight', async () => {
    await setting('customer.inactive_days', 1);
    for (const [name, contactAt] of [
      ['local-today', '2031-10-21T16:30:00.000Z'],
      ['local-yesterday', '2031-10-20T16:30:00.000Z'],
    ]) {
      await env.DB.prepare(
        'INSERT INTO contact(name,last_contact_at,created_at,updated_at) VALUES(?,?,?,?)',
      )
        .bind(name, contactAt, NOW, NOW)
        .run();
    }
    const report = await new BusinessRisksService(env.DB).list({
      kind: 'contact_stale',
      page: 1,
      pageSize: 100,
      now: NOW,
    });
    expect(report.items.some((row) => row.label === 'local-today')).toBe(false);
    expect(report.items.find((row) => row.label === 'local-yesterday')?.days).toBe(1);
  });
  it('executes every factual query against the actual migrated schema', async () => {
    const repo = new BusinessRisksRepository(env.DB);
    for (const kind of Object.keys(riskKinds).filter((k) => !k.startsWith('inventory_')))
      expect(await repo.facts(kind)).toBeInstanceOf(Array);
    expect((await repo.stock()).products).toBeInstanceOf(Array);
  });
  it('uses exact contact day boundary, keeps never-contacted separate and paginates', async () => {
    for (const [name, date] of [
      ['boundary', '2031-10-12'],
      ['recent', '2031-10-13'],
      ['never', null],
    ])
      await env.DB.prepare(
        `INSERT INTO contact(name,last_contact_at,created_at,updated_at) VALUES(?,?,?,?)`,
      )
        .bind(name, date, NOW, NOW)
        .run();
    await setting('customer.inactive_days', 10);
    const report = await new BusinessRisksService(env.DB).list({
      kind: 'contact_stale',
      page: 1,
      pageSize: 1,
      now: NOW,
    });
    expect(report.total).toBe(2);
    expect(report.items).toHaveLength(1);
    expect(report.items[0]?.days).toBe(10);
    const second = await new BusinessRisksService(env.DB).list({
      kind: 'contact_stale',
      page: 2,
      pageSize: 1,
      now: NOW,
    });
    expect(second.items[0]?.days).toBeNull();
    await setting('customer.inactive_days', null);
    expect(
      (
        await new BusinessRisksService(env.DB).list({
          kind: 'contact_stale',
          page: 1,
          pageSize: 20,
          now: NOW,
        })
      ).enabled,
    ).toBe(false);
  });
  it('uses product override zero and strict low-stock comparison, and excludes non-stock products', async () => {
    const product = await env.DB.prepare(
      `INSERT INTO product(name,brand,brand_normalized,model,model_normalized,category,inventory_mode,created_at,updated_at) VALUES('stock-boundary','test','test','stock','stock','instrument','batch',?,?) RETURNING id`,
    )
      .bind(NOW, NOW)
      .first<{ id: number }>();
    expect(product).not.toBeNull();
    await setting('inventory.product_safety_stock', { [product!.id]: 0 });
    let report = await new BusinessRisksService(env.DB).list({
      kind: 'inventory_low',
      page: 1,
      pageSize: 100,
      now: NOW,
    });
    expect(report.items.find((i) => i.id === product!.id)).toBeUndefined();
    await setting('inventory.product_safety_stock', { [product!.id]: 1 });
    report = await new BusinessRisksService(env.DB).list({
      kind: 'inventory_low',
      page: 1,
      pageSize: 100,
      now: NOW,
    });
    expect(report.items.find((i) => i.id === product!.id)?.detail).toContain('产品覆盖');
  });
  it('reconciles disabled reminders, deduplicates repeated runs, and reads configured task horizon', async () => {
    await setting('notification.task_due_days', 5);
    await env.DB.prepare(
      `INSERT INTO task(title,status,due_at,assignee_account_id,created_by_account_id,created_at,updated_at) VALUES('configured-window','pending','2031-10-27T00:00:00Z',?,?,?,?)`,
    )
      .bind(account, account, NOW, NOW)
      .run();
    await dispatchCronJobs(env, Date.parse(NOW));
    const count = () =>
      env.DB.prepare(
        `SELECT COUNT(*) AS count FROM notification WHERE type='task_due' AND resolved_at IS NULL`,
      ).first<{ count: number }>();
    expect((await count())!.count).toBeGreaterThan(0);
    await dispatchCronJobs(env, Date.parse(NOW));
    const before = (await count())!.count;
    await dispatchCronJobs(env, Date.parse(NOW) + 60000);
    expect((await count())!.count).toBe(before);
    await setting('notification.enabled.task_due', false);
    await dispatchCronJobs(env, Date.parse(NOW) + 120000);
    expect((await count())!.count).toBe(0);
  });
  it('classifies remaining purchase quantities and separates missing dates from delay bands', async () => {
    await setting('procurement.arrival_days', 3);
    await setting('procurement.delay_bands', [5, 10]);
    const supplier = await insert(
      `INSERT INTO supplier(name,normalized_name,created_at,updated_at) VALUES('risk supplier','risk supplier',?,?)`,
      NOW,
      NOW,
    );
    const product = await newProduct('purchase');
    const po = await insert(
      `INSERT INTO purchase_order(order_no,supplier_id,status,owner_account_id,expected_delivery_date,created_at,updated_at) VALUES('PO-RISK',?,'ordered',?,'2031-10-12',?,?)`,
      supplier,
      account,
      NOW,
      NOW,
    );
    const pi = await insert(
      `INSERT INTO purchase_order_item(purchase_order_id,product_id,ordered_quantity,unit_price_cents,total_price_cents,created_at,updated_at) VALUES(?,?,10,100,1000,?,?)`,
      po,
      product,
      NOW,
      NOW,
    );
    const gr = await insert(
      `INSERT INTO goods_receipt(receipt_no,purchase_order_id,receipt_date,status,received_by_account_id,created_at,updated_at) VALUES('GR-RISK',?,'2031-10-20','confirmed',?,?,?)`,
      po,
      account,
      NOW,
      NOW,
    );
    const gri = await insert(
      `INSERT INTO goods_receipt_item(goods_receipt_id,purchase_order_item_id,quantity,inventory_mode,created_at,updated_at) VALUES(?,?,4,'batch',?,?)`,
      gr,
      pi,
      NOW,
      NOW,
    );
    let row = (await report('purchase_arrival')).items.find((r) => r.id === po);
    expect(row?.band).toBe(2);
    expect(row?.days).toBe(10);
    await env.DB.prepare('UPDATE goods_receipt_item SET quantity=10 WHERE id=?').bind(gri).run();
    expect((await report('purchase_arrival')).items.some((r) => r.id === po)).toBe(false);
    await env.DB.prepare("UPDATE goods_receipt SET status='reversed' WHERE id=?").bind(gr).run();
    await env.DB.prepare('UPDATE purchase_order SET expected_delivery_date=NULL WHERE id=?')
      .bind(po)
      .run();
    row = (await report('purchase_arrival')).items.find((r) => r.id === po);
    expect(row?.days).toBeNull();
    expect(row?.band).toBeNull();
  });
  it('removes fully signed deliveries, honors reversals and excludes satisfied contract lines', async () => {
    await setting('delivery.unsigned_days', 5);
    await setting('delivery.backlog_days', 10);
    const contract = await newContract();
    const line = await insert(
      `INSERT INTO contract_item(contract_id,seq_no,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at) VALUES(?,1,'r','r','risk',10,100,1000,?,?)`,
      contract,
      NOW,
      NOW,
    );
    const delivery = await insert(
      `INSERT INTO delivery_order(delivery_no,contract_id,status,shipped_date,created_at,updated_at) VALUES('DL-RISK',?,'shipped','2031-10-17',?,?)`,
      contract,
      NOW,
      NOW,
    );
    const item = await insert(
      `INSERT INTO delivery_item(delivery_order_id,contract_item_id,quantity,created_at,updated_at) VALUES(?,?,4,?,?)`,
      delivery,
      line,
      NOW,
      NOW,
    );
    expect((await report('delivery_unsigned')).items.find((r) => r.id === delivery)?.days).toBe(5);
    expect((await report('delivery_backlog')).items.some((r) => r.id === contract)).toBe(true);
    const receipt = await insert(
      `INSERT INTO delivery_receipt(delivery_order_id,receipt_date,created_by_account_id,created_at) VALUES(?,'2031-10-21',?,?)`,
      delivery,
      account,
      NOW,
    );
    const sign = await insert(
      `INSERT INTO delivery_receipt_item(delivery_receipt_id,delivery_item_id,received_quantity,created_at) VALUES(?,?,3,?)`,
      receipt,
      item,
      NOW,
    );
    expect((await report('delivery_unsigned')).items.some((r) => r.id === delivery)).toBe(true);
    await env.DB.prepare('UPDATE delivery_receipt_item SET received_quantity=4 WHERE id=?')
      .bind(sign)
      .run();
    expect((await report('delivery_unsigned')).items.some((r) => r.id === delivery)).toBe(false);
    await env.DB.prepare('UPDATE delivery_item SET quantity=10 WHERE id=?').bind(item).run();
    expect((await report('delivery_backlog')).items.some((r) => r.id === contract)).toBe(false);
    await env.DB.prepare("UPDATE delivery_order SET status='reversed' WHERE id=?")
      .bind(delivery)
      .run();
    expect((await report('delivery_backlog')).items.some((r) => r.id === contract)).toBe(true);
    expect((await report('delivery_unsigned')).items.some((r) => r.id === delivery)).toBe(false);
  });
  it('anchors stock age to inbound date and inactivity to movement facts, not edits', async () => {
    const product = await newProduct('age');
    await setting('inventory.age_bands', [5, 10]);
    await setting('inventory.inactive_days', 5);
    const batch = await insert(
      `INSERT INTO inventory_batch(batch_no,product_id,on_hand_quantity,inbound_date,created_at,updated_at) VALUES('AGE-RISK',?,3,'2031-10-12',?,?)`,
      product,
      NOW,
      NOW,
    );
    const row = (await report('inventory_age')).items.find((r) => r.id === batch);
    expect(row?.days).toBe(10);
    expect(row?.band).toBe(2);
    expect((await report('inventory_stale')).items.find((r) => r.id === batch)?.days).toBeNull();
    await insert(
      `INSERT INTO inventory_movement(movement_type,inventory_batch_id,quantity,from_custody_status,to_custody_status,reference_type,reference_id,created_by_account_id,created_at) VALUES('receipt',?,3,'supplier','company','initial_import',1,?,'2031-10-17T00:00:00Z')`,
      batch,
      account,
    );
    expect((await report('inventory_stale')).items.find((r) => r.id === batch)?.days).toBe(5);
    await env.DB.prepare('UPDATE inventory_batch SET on_hand_quantity=0 WHERE id=?')
      .bind(batch)
      .run();
    expect((await report('inventory_age')).items.some((r) => r.id === batch)).toBe(false);
  });
  it('uses non-void handling actions and actual resolution, never updated_at, for service risks', async () => {
    const org = await insert(
      `INSERT INTO organization_unit(name,normalized_name,type,created_at,updated_at) VALUES('risk lab','risk lab','laboratory',?,?)`,
      NOW,
      NOW,
    );
    const asset = await insert(
      `INSERT INTO asset(source_type,brand,brand_normalized,model,model_normalized,owner_organization_unit_id,installed_organization_unit_id,created_at,updated_at) VALUES('customer_reported','r','r','r','r',?,?,?,?)`,
      org,
      org,
      NOW,
      NOW,
    );
    const service = await insert(
      `INSERT INTO service_case(case_no,asset_id,subject,problem_description,type,owner_account_id,reported_at,created_at,updated_at) VALUES('SV311022001',?,'risk','risk','repair',?,'2031-10-12T00:00:00Z',?,?)`,
      asset,
      account,
      NOW,
      NOW,
    );
    await setting('service.unhandled_bands', [5, 10]);
    await setting('service.resolution_bands', [5, 10]);
    expect((await report('service_unhandled')).items.find((r) => r.id === service)?.band).toBe(2);
    const action = await insert(
      `INSERT INTO service_action(service_case_id,action_at,handler_account_id,action_type,description,created_at) VALUES(?,'2031-10-20T00:00:00Z',?,'note','not a response',?)`,
      service,
      account,
      NOW,
    );
    expect((await report('service_unhandled')).items.some((r) => r.id === service)).toBe(true);
    await env.DB.prepare("UPDATE service_action SET action_type='diagnosis' WHERE id=?")
      .bind(action)
      .run();
    expect((await report('service_unhandled')).items.some((r) => r.id === service)).toBe(false);
    expect((await report('service_resolution')).items.some((r) => r.id === service)).toBe(true);
    await env.DB.prepare(
      "UPDATE service_action SET voided_at=?,voided_by_account_id=?,void_reason='test' WHERE id=?",
    )
      .bind(NOW, account, action)
      .run();
    expect((await report('service_unhandled')).items.some((r) => r.id === service)).toBe(true);
    await env.DB.prepare(
      "UPDATE service_case SET status='resolved',resolved_at=?,resolution='fixed' WHERE id=?",
    )
      .bind(NOW, service)
      .run();
    expect((await report('service_resolution')).items.some((r) => r.id === service)).toBe(false);
  });
  it('classifies real installment outstanding and overdue bands without changing contract facts', async () => {
    const contract = await newContract();
    await setting('payment.due_days', 3);
    await setting('payment.overdue_bands', [5, 10]);
    await setting('contract.large_amount_cents', 1000);
    const installment = await insert(
      `INSERT INTO payment_installment(contract_id,seq_no,name,due_date,amount_cents,created_at,updated_at) VALUES(?,1,'risk','2031-10-12',1000,?,?)`,
      contract,
      NOW,
      NOW,
    );
    expect((await report('payment_due')).items.find((r) => r.id === installment)?.band).toBe(2);
    expect((await report('contract_large')).items.some((r) => r.id === contract)).toBe(true);
    await insert(
      `INSERT INTO payment_receipt(payment_installment_id,received_date,amount_cents,method,created_by_account_id,created_at) VALUES(?,'2031-10-22',1000,'bank_transfer',?,?)`,
      installment,
      account,
      NOW,
    );
    expect((await report('payment_due')).items.some((r) => r.id === installment)).toBe(false);
    expect(
      (
        await env.DB.prepare('SELECT amount_cents FROM contract WHERE id=?')
          .bind(contract)
          .first<{ amount_cents: number }>()
      )?.amount_cents,
    ).toBe(1000);
  });

  it('checks module and sensitive amount permission on HTTP requests, including revocation', async () => {
    const reader = 9976;
    await env.DB.prepare(
      `INSERT INTO account(id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,password_changed_at,created_at,updated_at) VALUES(?,'risk-reader','risk-reader','pbkdf2-sha256',1,'s','h','reader',?,?,?)`,
    )
      .bind(reader, NOW, NOW, NOW)
      .run();
    await env.DB.prepare(
      `INSERT INTO session(account_id,token_hash,expires_at,absolute_expires_at,created_at,last_seen_at) VALUES(?,?,'2035-01-01T00:00:00Z','2035-01-01T00:00:00Z',?,?)`,
    )
      .bind(reader, await sha256Hex('risk-reader-token'), NOW, NOW)
      .run();
    const call = async (kind: string, token = 'risk-reader-token') => {
      const ctx = createExecutionContext();
      const response = await worker.fetch(
        new Request(`https://localhost/api/v1/business-risks?kind=${kind}`, {
          headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
        }),
        env,
        ctx,
      );
      await waitOnExecutionContext(ctx);
      return response;
    };
    expect((await call('contract_large', 'unknown')).status).toBe(401);
    expect((await call('contract_large')).status).toBe(403);
    await permission(reader, 'contract', true);
    expect((await call('contract_large')).status).toBe(403);
    await env.DB.prepare(
      "UPDATE account_permission SET can_view_contract_amount=1 WHERE account_id=? AND module='contract'",
    )
      .bind(reader)
      .run();
    expect((await call('contract_large')).status).toBe(200);
    expect((await call('payment_due')).status).toBe(403);
    await permission(reader, 'payment', true);
    expect((await call('payment_due')).status).toBe(200);
    await permission(reader, 'payment', false);
    expect((await call('payment_due')).status).toBe(403);
    await permission(reader, 'work', true);
  });
  it('reconciles shrinking windows, restores automatic retirement and enforces recipients/repeat elapsed time', async () => {
    const reader = 9976;
    await setting('notification.enabled.task_due', true);
    await setting('notification.task_due_days', 2);
    await setting('notification.recipient.task_due', 'responsible');
    await setting('notification.repeat_days', 2);
    const task = await insert(
      `INSERT INTO task(title,status,due_at,assignee_account_id,created_by_account_id,created_at,updated_at) VALUES('repeat-risk','pending','2032-01-03T00:00:00Z',?,?,?,?)`,
      reader,
      account,
      NOW,
      NOW,
    );
    const run = (offset: number) =>
      dispatchCronJobs(env, Date.parse('2032-01-01T00:00:00Z') + offset);
    const notices = () =>
      env.DB.prepare(`SELECT * FROM notification WHERE type='task_due' AND entity_id=?`)
        .bind(task)
        .all<{
          recipient_account_id: number;
          resolved_at: string | null;
          read_at: string | null;
        }>();
    await run(0);
    expect((await notices()).results.filter((r) => r.resolved_at === null)).toHaveLength(1);
    await setting('notification.task_due_days', 1);
    await run(60000);
    expect((await notices()).results.filter((r) => r.resolved_at === null)).toHaveLength(0);
    await setting('notification.task_due_days', 2);
    await run(120000);
    expect((await notices()).results.filter((r) => r.resolved_at === null)).toHaveLength(1);
    await run(86400000);
    expect((await notices()).results).toHaveLength(1);
    await run(2 * 86400000);
    expect((await notices()).results).toHaveLength(2);
    await setting('notification.recipient.task_due', 'admin');
    await run(2 * 86400000 + 60000);
    const adminOnly = (await notices()).results.filter((r) => r.resolved_at === null);
    expect(adminOnly.length).toBeGreaterThan(0);
    expect(adminOnly.every((r) => r.recipient_account_id === account)).toBe(true);
    await permission(reader, 'work', false);
    await setting('notification.recipient.task_due', 'responsible');
    await run(2 * 86400000 + 120000);
    expect((await notices()).results.filter((r) => r.resolved_at === null)).toHaveLength(0);
    await setting('notification.repeat_days', null);
  });
  it('reopens only a latest automatic resolve, preserving reads and protecting manual same-reason and later manual decisions', async () => {
    const source = { accountId: account, requestId: 'reopen-proof', ipHash: null, createdAt: NOW };
    const repo = new NotificationRepository(env.DB, source);
    const service = new NotificationService(env.DB, source);
    for (const suffix of ['auto', 'manual', 'auto-manual']) {
      const key = `protected:${suffix}`;
      await service.createIfAbsent({
        recipientAccountId: account,
        type: 'system',
        title: 'proof',
        message: 'proof',
        entityType: 'system',
        entityId: null,
        dedupKey: key,
        remindAt: NOW,
        now: NOW,
      });
      const row = await env.DB.prepare('SELECT id FROM notification WHERE dedup_key=?')
        .bind(key)
        .first<{ id: number }>();
      await env.DB.prepare('UPDATE notification SET read_at=? WHERE id=?').bind(NOW, row!.id).run();
      if (suffix !== 'manual') await repo.resolveAfterRecalculation(row!.id, NOW);
      if (suffix !== 'auto') await repo.resolveById(row!.id, NOW, '提醒条件或接收范围已变化');
      expect(await repo.reopenAfterRecalculation(account, key)).toBe(suffix === 'auto' ? 1 : 0);
      const updated = await repo.findById(row!.id);
      expect(updated?.read_at).toBe(NOW);
      expect(updated?.resolved_at === null).toBe(suffix === 'auto');
    }
  });
  it('uses next-action and expected-close day boundaries without restoring legacy stage alarms', async () => {
    const org = await insert(
      `INSERT INTO organization_unit(name,normalized_name,type,created_at,updated_at) VALUES('next-action lab','next-action lab','laboratory',?,?)`,
      NOW,
      NOW,
    );
    const opportunity = await insert(
      `INSERT INTO opportunity(organization_unit_id,title,owner_account_id,win_probability,source,next_action_summary,next_action_due_date,expected_close_date,created_at,updated_at) VALUES(?,'next-risk',?,20,'other','call','2031-10-25','2031-10-26',?,?)`,
      org,
      account,
      NOW,
      NOW,
    );
    await setting('opportunity.next_action_days', 3);
    await setting('opportunity.expected_close_days', 3);
    await setting('opportunity.overdue_days', 5);
    expect(
      (await report('opportunity_next_action')).items.find((r) => r.id === opportunity)?.days,
    ).toBe(-3);
    expect((await report('opportunity_close')).items.some((r) => r.id === opportunity)).toBe(false);
    await env.DB.prepare(
      "UPDATE opportunity SET next_action_due_date='2031-10-17',expected_close_date='2031-10-25' WHERE id=?",
    )
      .bind(opportunity)
      .run();
    expect(
      (await report('opportunity_next_action')).items.find((r) => r.id === opportunity)?.band,
    ).toBe(1);
    expect((await report('opportunity_close')).items.find((r) => r.id === opportunity)?.days).toBe(
      -3,
    );
    await env.DB.prepare('UPDATE opportunity SET next_action_due_date=NULL WHERE id=?')
      .bind(opportunity)
      .run();
    expect(
      (await report('opportunity_next_action')).items.find((r) => r.id === opportunity)?.days,
    ).toBeNull();
    await env.DB.prepare('UPDATE opportunity SET archived_at=? WHERE id=?')
      .bind(NOW, opportunity)
      .run();
    expect((await report('opportunity_close')).items.some((r) => r.id === opportunity)).toBe(false);
  });
  it('creates an escalation episode at the exact overdue threshold and leaves task facts intact', async () => {
    await setting('notification.enabled.task_due', true);
    await setting('notification.recipient.task_due', 'responsible');
    await setting('notification.escalation_days', 2);
    await setting('notification.task_due_days', 0);
    await setting('notification.repeat_days', null);
    const task = await insert(
      `INSERT INTO task(title,status,due_at,assignee_account_id,created_by_account_id,created_at,updated_at) VALUES('escalation-proof','pending','2034-01-01T00:00:00Z',?,?,?,?)`,
      account,
      account,
      NOW,
      NOW,
    );
    await dispatchCronJobs(env, Date.parse('2034-01-02T00:00:00Z'));
    const before = await env.DB.prepare(
      "SELECT title FROM notification WHERE type='task_due' AND entity_id=? AND resolved_at IS NULL",
    )
      .bind(task)
      .first<{ title: string }>();
    expect(before?.title).toBe('待办到期提醒');
    await dispatchCronJobs(env, Date.parse('2034-01-03T00:00:00Z'));
    const after = await env.DB.prepare(
      "SELECT title FROM notification WHERE type='task_due' AND entity_id=? AND resolved_at IS NULL",
    )
      .bind(task)
      .first<{ title: string }>();
    expect(after?.title).toBe('待办逾期升级提醒');
    expect(
      (
        await env.DB.prepare('SELECT status FROM task WHERE id=?')
          .bind(task)
          .first<{ status: string }>()
      )?.status,
    ).toBe('pending');
  });
});

let counter = 1;
async function insert(sql: string, ...params: (number | string | null)[]) {
  const row = await env.DB.prepare(`${sql} RETURNING id`)
    .bind(...params)
    .first<{ id: number }>();
  if (!row) throw new Error('missing fixture');
  return row.id;
}
async function newProduct(label: string) {
  return insert(
    `INSERT INTO product(name,brand,brand_normalized,model,model_normalized,category,inventory_mode,unit,created_at,updated_at) VALUES(?,'risk','risk',?,?,'instrument','batch','件',?,?)`,
    label,
    label,
    label,
    NOW,
    NOW,
  );
}
async function newContract() {
  return insert(
    `INSERT INTO contract(contract_no,title,status,sign_date,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,created_at,updated_at) VALUES(?,'risk','performing','2031-10-12',1000,900,?,?,?,?)`,
    `RD311022${String(counter++).padStart(3, '0')}`,
    account,
    account,
    NOW,
    NOW,
  );
}
async function report(kind: string) {
  return new BusinessRisksService(env.DB).list({ kind, page: 1, pageSize: 100, now: NOW });
}

async function permission(id: number, module: string, view: boolean) {
  await env.DB.prepare(
    `INSERT INTO account_permission(account_id,module,can_view,updated_at,updated_by_account_id) VALUES(?,?,?,?,?) ON CONFLICT(account_id,module) DO UPDATE SET can_view=excluded.can_view`,
  )
    .bind(id, module, view ? 1 : 0, NOW, account)
    .run();
}
