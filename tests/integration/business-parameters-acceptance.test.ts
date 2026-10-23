import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  businessParameterDefaults,
  businessParameterDefinitions,
  businessParameterGroups,
  type BusinessParameterDefinition,
  type BusinessParameterValue,
  type SaveBusinessParametersRequest,
} from '@ruiding/shared';
import { AccountRepository } from '../../api/src/db/repositories/account.repository';
import {
  BusinessParametersService,
  readBusinessParameters,
} from '../../api/src/modules/system/business-parameters.service';
import { BusinessRisksService } from '../../api/src/modules/business-risks/business-risks.service';
import { dispatchCronJobs } from '../../api/src/jobs/cron-dispatcher';

const NOW = '2031-10-22T00:00:00.000Z';
const ADMIN = 9981;
const OWNER = 9982;
const READER = 9983;
const NO_ACCESS = 9984;
let contractSequence = 900;

async function insert(sql: string, ...params: (string | number | null)[]) {
  const row = await env.DB.prepare(`${sql} RETURNING id`)
    .bind(...params)
    .first<{ id: number }>();
  if (!row) throw new Error('Acceptance fixture was not inserted');
  return row.id;
}
async function setting(key: string, value: unknown) {
  await env.DB.prepare(
    `INSERT INTO system_setting(key,value_json,description,updated_by_account_id,updated_at)
     VALUES(?,?,'acceptance fixture',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json`,
  )
    .bind(key, JSON.stringify(value), ADMIN, NOW)
    .run();
}
async function source() {
  const actor = await new AccountRepository(env.DB).findById(ADMIN);
  if (!actor) throw new Error('Missing acceptance administrator');
  return { actor, now: NOW, ipHash: null };
}
async function request(
  group: SaveBusinessParametersRequest['group'],
  changes: Record<string, unknown>,
) {
  const snapshot = await readBusinessParameters(env.DB);
  return {
    group,
    changes,
    expectedTokens: Object.fromEntries(
      Object.keys(changes).map((key) => [key, snapshot.tokens[key]!]),
    ),
    reason: '隔离库全量参数验收',
    requestId: crypto.randomUUID(),
  };
}
async function product(label: string) {
  return insert(
    `INSERT INTO product(name,brand,brand_normalized,model,model_normalized,category,inventory_mode,unit,created_at,updated_at)
     VALUES(?,'acceptance','acceptance',?,?,'instrument','batch','件',?,?)`,
    label,
    label,
    label,
    NOW,
    NOW,
  );
}
async function contract(owner = OWNER) {
  return insert(
    `INSERT INTO contract(contract_no,title,status,sign_date,amount_cents,actual_amount_cents,owner_account_id,created_by_account_id,created_at,updated_at)
     VALUES(?,'acceptance','performing','2031-10-12',1000000,800000,?,?,?,?)`,
    `RD311022${++contractSequence}`,
    owner,
    ADMIN,
    NOW,
    NOW,
  );
}
const risk = () =>
  new BusinessRisksService(env.DB).list({
    kind: 'inventory_low',
    page: 1,
    pageSize: 100,
    now: NOW,
  });
const runCron = (minutes: number) => dispatchCronJobs(env, Date.parse(NOW) + minutes * 60000);
async function notices(installment: number, prefix = 'payment_due:') {
  return (
    await env.DB.prepare(
      `SELECT recipient_account_id,message FROM notification
     WHERE entity_type='payment_installment' AND entity_id=? AND resolved_at IS NULL AND dedup_key LIKE ? ORDER BY recipient_account_id`,
    )
      .bind(installment, `${prefix}%`)
      .all<{ recipient_account_id: number; message: string }>()
  ).results;
}
async function asset(contractId?: number) {
  const org = await insert(
    `INSERT INTO organization_unit(name,normalized_name,type,created_at,updated_at) VALUES('Acceptance lab','acceptance lab','laboratory',?,?)`,
    NOW,
    NOW,
  );
  const line = contractId
    ? await insert(
        `INSERT INTO contract_item(contract_id,seq_no,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at) VALUES(?,1,'Acceptance','A1','device',1,1000000,1000000,?,?)`,
        contractId,
        NOW,
        NOW,
      )
    : null;
  return insert(
    `INSERT INTO asset(source_type,brand,brand_normalized,model,model_normalized,owner_organization_unit_id,installed_organization_unit_id,service_owner_account_id,contract_item_id,warranty_start_date,warranty_until,created_at,updated_at) VALUES('customer_reported','Acceptance','acceptance','A1','a1',?,?,?,?,'2031-09-24','2031-10-24',?,?)`,
    org,
    org,
    OWNER,
    line,
    NOW,
    NOW,
  );
}
async function entityNotices(type: string, id: number) {
  return (
    await env.DB.prepare(
      `SELECT recipient_account_id,dedup_key FROM notification WHERE type=? AND entity_id=? AND resolved_at IS NULL ORDER BY recipient_account_id`,
    )
      .bind(type, id)
      .all<{ recipient_account_id: number; dedup_key: string }>()
  ).results;
}

describe('business parameter acceptance gaps', () => {
  beforeAll(async () => {
    for (const id of [ADMIN, OWNER, READER, NO_ACCESS]) {
      await env.DB.prepare(
        `INSERT INTO account(id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,password_changed_at,created_at,updated_at)
         VALUES(?,?,?,'pbkdf2-sha256',1,'s','h',?,?,?, ?,?)`,
      )
        .bind(
          id,
          `acceptance-${id}`,
          `acceptance-${id}`,
          `Acceptance ${id}`,
          id === ADMIN ? 1 : 0,
          NOW,
          NOW,
          NOW,
        )
        .run();
    }
    for (const id of [OWNER, READER]) {
      for (const module of ['payment', 'asset', 'service']) {
        await env.DB.prepare(
          `INSERT INTO account_permission(account_id,module,can_view,updated_at,updated_by_account_id) VALUES(?,?,1,?,?)`,
        )
          .bind(id, module, NOW, ADMIN)
          .run();
      }
    }
  });
  beforeEach(async () => {
    // D1 storage is shared by tests in this file. Reset mutable configuration and
    // account state explicitly, rather than depending on a preceding test's cleanup.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM job_run'),
      env.DB.prepare(
        'DELETE FROM system_setting WHERE key IN (SELECT value FROM json_each(?))',
      ).bind(JSON.stringify(businessParameterDefinitions.map((d) => d.key))),
      env.DB.prepare('UPDATE account SET is_active=1 WHERE id=?').bind(ADMIN),
      env.DB.prepare(
        "UPDATE account_permission SET can_view=1 WHERE account_id=? AND module='payment'",
      ).bind(READER),
    ]);
  });

  it('preserves old supported setting rows and unrelated internal rows, filling only missing values in memory', async () => {
    await setting('notification.warranty_days', 19);
    await setting('notification.task_due_days', 4);
    await setting('security.session_days', 11);
    await env.DB.prepare("DELETE FROM system_setting WHERE key='customer.inactive_days'").run();
    const before = await env.DB.prepare('SELECT * FROM system_setting ORDER BY key').all();
    const snapshot = await readBusinessParameters(env.DB);
    expect(snapshot.values['notification.warranty_days']).toBe(19);
    expect(snapshot.values['notification.task_due_days']).toBe(4);
    expect(snapshot.values['customer.inactive_days']).toBeNull();
    expect(snapshot.tokens['customer.inactive_days']).toBeNull();
    expect(snapshot.updated['customer.inactive_days']).toBeNull();
    expect(snapshot.values).not.toHaveProperty('security.session_days');
    expect(
      (await env.DB.prepare('SELECT * FROM system_setting ORDER BY key').all()).results,
    ).toEqual(before.results);
  });

  it('round trips all 102 keys through grouped saves and default restoration with exact before/after audits and unchanged business facts', async () => {
    const p = await product('all-key-stock');
    const c = await contract();
    const installment = await insert(
      `INSERT INTO payment_installment(contract_id,seq_no,name,due_date,amount_cents,created_at,updated_at) VALUES(?,1,'acceptance','2031-10-24',1000000,?,?)`,
      c,
      NOW,
      NOW,
    );
    await insert(
      `INSERT INTO payment_receipt(payment_installment_id,received_date,amount_cents,method,created_by_account_id,created_at) VALUES(?,'2031-10-22',600000,'bank_transfer',?,?)`,
      installment,
      ADMIN,
      NOW,
    );
    await insert(
      `INSERT INTO inventory_batch(batch_no,product_id,on_hand_quantity,inbound_date,created_at,updated_at) VALUES('ALL-KEY-STOCK',?,3,'2031-10-12',?,?)`,
      p,
      NOW,
      NOW,
    );
    const facts = async () => {
      const tables = [
        'contract',
        'payment_installment',
        'payment_receipt',
        'inventory_batch',
        'inventory_movement',
        'asset',
      ];
      const result: Record<string, unknown> = {};
      for (const table of tables)
        result[table] = (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results;
      return result;
    };
    const beforeFacts = await facts();
    const service = new BusinessParametersService(env.DB);
    const alternate = (d: BusinessParameterDefinition): BusinessParameterValue => {
      if (d.type === 'boolean') return !d.defaultValue;
      if (d.type === 'select') return d.options!.find((o) => o.value !== d.defaultValue)!.value;
      if (d.type === 'breakpoints') return [3, 7];
      if (d.type === 'productStock') return { [p]: 4 };
      return d.defaultValue === d.min ? d.min! + 1 : (d.min ?? 0);
    };
    expect(businessParameterDefinitions).toHaveLength(102);
    for (const restore of [false, true]) {
      for (const group of businessParameterGroups) {
        const entries = businessParameterDefinitions.filter((d) => d.group === group.key);
        const changes = Object.fromEntries(
          entries.map((d) => [d.key, restore ? d.defaultValue : alternate(d)]),
        );
        const before = await readBusinessParameters(env.DB);
        const input = await request(group.key, changes);
        const after = await service.save(input, await source());
        for (const [key, value] of Object.entries(changes)) {
          expect(after.values[key]).toEqual(value);
          expect(after.updated[key]).toEqual({ at: NOW, by: ADMIN });
          expect(after.tokens[key]).not.toBe(before.tokens[key]);
        }
        const audits = (
          await env.DB.prepare(
            "SELECT before_json,after_json,reason,account_id FROM audit_log WHERE action='business_parameters.update' AND request_id=?",
          )
            .bind(input.requestId)
            .all<{ before_json: string; after_json: string; reason: string; account_id: number }>()
        ).results;
        expect(audits).toHaveLength(1);
        expect(audits[0]!.account_id).toBe(ADMIN);
        expect(audits[0]!.reason).toBe(input.reason);
        expect(JSON.parse(audits[0]!.before_json).entries).toEqual(
          entries.map((d) => ({ key: d.key, value: before.values[d.key] })),
        );
        expect(JSON.parse(audits[0]!.after_json).entries).toEqual(
          Object.entries(changes).map(([key, value]) => ({ key, value })),
        );
      }
    }
    expect((await readBusinessParameters(env.DB)).values).toEqual(businessParameterDefaults);
    expect(await facts()).toEqual(beforeFacts);
  }, 15000);

  it('rejects the losing first save from an absent row without changing the winning value or audit count', async () => {
    await env.DB.prepare("DELETE FROM system_setting WHERE key='customer.inactive_days'").run();
    const first = await request('customer', { 'customer.inactive_days': 30 });
    const stale = await request('customer', { 'customer.inactive_days': 60 });
    expect(first.expectedTokens['customer.inactive_days']).toBeNull();
    const service = new BusinessParametersService(env.DB);
    await service.save(first, await source());
    await expect(service.save(stale, await source())).rejects.toMatchObject({
      code: 'STALE_WRITE',
    });
    expect((await readBusinessParameters(env.DB)).values['customer.inactive_days']).toBe(30);
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id=?')
        .bind(stale.requestId)
        .first(),
    ).toBeNull();
  });

  it('rejects both an inactive actor and an administrator disabled after the form was loaded', async () => {
    const service = new BusinessParametersService(env.DB);
    const input = await request('notification', { 'notification.task_due_days': 8 });
    const loaded = await source();
    const before = await readBusinessParameters(env.DB);
    await expect(
      service.save(input, { ...loaded, actor: { ...loaded.actor, is_active: 0 } }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await env.DB.prepare('UPDATE account SET is_active=0 WHERE id=?').bind(ADMIN).run();
    await expect(service.save(input, loaded)).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await readBusinessParameters(env.DB)).values).toEqual(before.values);
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id=?')
        .bind(input.requestId)
        .first(),
    ).toBeNull();
  });

  it('uses global safety stock only when inheritance is on, honors zero overrides and follows the global value after clearing an override', async () => {
    const p = await product('inherit-stock');
    await insert(
      `INSERT INTO inventory_batch(batch_no,product_id,on_hand_quantity,inbound_date,created_at,updated_at) VALUES('INHERIT-STOCK',?,3,'2031-10-12',?,?)`,
      p,
      NOW,
      NOW,
    );
    await setting('inventory.safety_stock', 4);
    await setting('inventory.inherit_safety_stock', false);
    expect((await risk()).items.some((row) => row.id === p)).toBe(false);
    await setting('inventory.inherit_safety_stock', true);
    expect((await risk()).items.find((row) => row.id === p)?.detail).toContain('平台默认');
    await setting('inventory.product_safety_stock', { [p]: 0 });
    expect((await risk()).items.some((row) => row.id === p)).toBe(false);
    await setting('inventory.product_safety_stock', {});
    expect((await risk()).items.some((row) => row.id === p)).toBe(true);
    await setting('inventory.safety_stock', 3);
    expect((await risk()).items.some((row) => row.id === p)).toBe(false);
    await setting('inventory.safety_stock', null);
    expect((await risk()).enabled).toBe(false);
  });

  it('keeps new payment reminders off by default, applies the exact window and intersects recipient scope with live permissions', async () => {
    const c = await contract();
    const installment = await insert(
      `INSERT INTO payment_installment(contract_id,seq_no,name,due_date,amount_cents,created_at,updated_at) VALUES(?,1,'window','2031-10-24',1000000,?,?)`,
      c,
      NOW,
      NOW,
    );
    await setting('payment.due_days', 2);
    await runCron(0);
    expect(await notices(installment)).toHaveLength(0);
    await setting('notification.enabled.payment_due', true);
    await setting('payment.due_days', 1);
    await runCron(1);
    expect(await notices(installment)).toHaveLength(0);
    await setting('payment.due_days', 2);
    await runCron(2);
    expect((await notices(installment)).map((n) => n.recipient_account_id)).toEqual([OWNER]);
    await setting('notification.recipient.payment_due', 'permitted');
    await runCron(3);
    expect((await notices(installment)).map((n) => n.recipient_account_id)).toEqual([
      ADMIN,
      OWNER,
      READER,
    ]);
    await env.DB.prepare(
      "UPDATE account_permission SET can_view=0 WHERE account_id=? AND module='payment'",
    )
      .bind(READER)
      .run();
    await runCron(4);
    expect((await notices(installment)).map((n) => n.recipient_account_id)).toEqual([ADMIN, OWNER]);
    await setting('notification.enabled.payment_due', false);
    await runCron(5);
    expect(await notices(installment)).toHaveLength(0);
    expect(
      await env.DB.prepare('SELECT due_date,amount_cents FROM payment_installment WHERE id=?')
        .bind(installment)
        .first(),
    ).toEqual({ due_date: '2031-10-24', amount_cents: 1000000 });
  });

  it('uses the latest effective shipment and the configurable unpaid-day boundary, and retires disabled shipment reminders', async () => {
    const c = await contract();
    const installment = await insert(
      `INSERT INTO payment_installment(contract_id,seq_no,name,due_date,amount_cents,created_at,updated_at) VALUES(?,1,'shipment','2031-12-24',1000000,?,?)`,
      c,
      NOW,
      NOW,
    );
    const shipment = await insert(
      `INSERT INTO delivery_order(delivery_no,contract_id,status,shipped_date,created_at,updated_at) VALUES('ACCEPT-SHIP',?,'shipped','2031-10-20',?,?)`,
      c,
      NOW,
      NOW,
    );
    await setting('notification.recipient.shipped_unpaid', 'responsible');
    await setting('payment.shipped_unpaid_days', 3);
    await runCron(0);
    expect(await notices(installment, 'payment_overdue:')).toHaveLength(0);
    await setting('payment.shipped_unpaid_days', 2);
    await runCron(1);
    const rows = await notices(installment, 'payment_overdue:');
    expect(rows.map((r) => r.recipient_account_id)).toEqual([OWNER]);
    expect(rows[0]!.message).toContain('满 2 天');
    await setting('notification.enabled.shipped_unpaid', false);
    await runCron(2);
    expect(await notices(installment, 'payment_overdue:')).toHaveLength(0);
    expect(
      await env.DB.prepare('SELECT status,shipped_date FROM delivery_order WHERE id=?')
        .bind(shipment)
        .first(),
    ).toEqual({ status: 'shipped', shipped_date: '2031-10-20' });
  });

  it('applies warranty and service-appointment windows independently, reconciles switches and preserves appointment facts', async () => {
    const a = await asset();
    const service = await insert(
      `INSERT INTO service_case(case_no,asset_id,subject,problem_description,type,owner_account_id,reported_at,scheduled_at,created_at,updated_at) VALUES('SV311022901',?,'appointment','acceptance','repair',?,?,'2031-10-24T01:00:00.000Z',?,?)`,
      a,
      OWNER,
      NOW,
      NOW,
      NOW,
    );
    await setting('notification.warranty_days', 1);
    await setting('service.appointment_days', 1);
    await runCron(0);
    expect(await entityNotices('warranty_expiry', a)).toHaveLength(0);
    expect(await entityNotices('service_schedule', service)).toHaveLength(0);
    await setting('notification.warranty_days', 2);
    await setting('service.appointment_days', 2);
    await runCron(1);
    expect((await entityNotices('warranty_expiry', a)).map((r) => r.recipient_account_id)).toEqual([
      OWNER,
    ]);
    expect(
      (await entityNotices('service_schedule', service)).map((r) => r.recipient_account_id),
    ).toEqual([OWNER]);
    await setting('notification.recipient.warranty_expiring', 'admin');
    await setting('notification.recipient.service_scheduled', 'responsible_and_admin');
    await runCron(2);
    expect((await entityNotices('warranty_expiry', a)).map((r) => r.recipient_account_id)).toEqual([
      ADMIN,
    ]);
    expect(
      (await entityNotices('service_schedule', service)).map((r) => r.recipient_account_id),
    ).toEqual([ADMIN, OWNER]);
    await setting('notification.enabled.warranty_expiring', false);
    await setting('notification.enabled.service_scheduled', false);
    await runCron(3);
    expect(await entityNotices('warranty_expiry', a)).toHaveLength(0);
    expect(await entityNotices('service_schedule', service)).toHaveLength(0);
    expect(
      (await env.DB.prepare('SELECT scheduled_at FROM service_case WHERE id=?')
        .bind(service)
        .first<{ scheduled_at: string }>())!.scheduled_at,
    ).toBe('2031-10-24T01:00:00.000Z');
  });

  it('keeps consumable and calibration horizons, enabled flags and recipient ranges independent for existing plans', async () => {
    const a = await asset(await contract());
    const plans: number[] = [];
    for (const kind of ['consumable', 'calibration']) {
      plans.push(
        await insert(
          `INSERT INTO asset_maintenance_plan(asset_id,title,kind,interval_months,created_at,updated_at) VALUES(?,?,?,1,?,?)`,
          a,
          kind,
          kind,
          NOW,
          NOW,
        ),
      );
    }
    await setting('notification.consumable_days', 1);
    await setting('notification.calibration_days', 1);
    await runCron(0);
    expect(await entityNotices('maintenance_due', a)).toHaveLength(0);
    await setting('notification.consumable_days', 2);
    await setting('notification.calibration_days', 2);
    await setting('notification.recipient.consumable_due', 'responsible');
    await setting('notification.recipient.calibration_due', 'admin');
    await runCron(1);
    const rows = await entityNotices('maintenance_due', a);
    expect(
      rows
        .filter((r) => r.dedup_key.startsWith(`maintenance_due:plan:${plans[0]}:`))
        .map((r) => r.recipient_account_id),
    ).toEqual([OWNER]);
    expect(
      rows
        .filter((r) => r.dedup_key.startsWith(`maintenance_due:plan:${plans[1]}:`))
        .map((r) => r.recipient_account_id),
    ).toEqual([ADMIN]);
    await setting('notification.enabled.consumable_due', false);
    await runCron(2);
    expect((await entityNotices('maintenance_due', a)).map((r) => r.recipient_account_id)).toEqual([
      ADMIN,
    ]);
    await setting('notification.enabled.calibration_due', false);
    await runCron(3);
    expect(await entityNotices('maintenance_due', a)).toHaveLength(0);
    expect(
      (
        await env.DB.prepare(
          'SELECT interval_months,completed_cycles,last_completed_date FROM asset_maintenance_plan WHERE asset_id=? ORDER BY id',
        )
          .bind(a)
          .all()
      ).results,
    ).toEqual([
      { interval_months: 1, completed_cycles: 0, last_completed_date: null },
      { interval_months: 1, completed_cycles: 0, last_completed_date: null },
    ]);
  });
});
