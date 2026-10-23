import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fieldRequirementDefinitions } from '@ruiding/shared';
import { prepareBusinessFields } from '../../api/src/lib/business-field-requirements';
import { runGuardedBatch } from '../../api/src/db/transaction/guarded-batch';
import {
  AccountRepository,
  type AccountRow,
} from '../../api/src/db/repositories/account.repository';
import { ContactService } from '../../api/src/modules/contact/contact.service';
import { OpportunityService } from '../../api/src/modules/research/opportunity.service';
import { DeliveryRepository } from '../../api/src/db/repositories/delivery.repository';
import { ProcurementRepository } from '../../api/src/db/repositories/procurement.repository';
import { ServiceCaseService } from '../../api/src/modules/service/service-case.service';
import { ContractService } from '../../api/src/modules/contract/contract.service';
const now = '2026-10-22T00:00:00.000Z';
let actor: AccountRow;
const source = () => ({ actor, now, requestId: crypto.randomUUID(), ipHash: null });
async function rule(key: string, value: string) {
  await env.DB.prepare(
    'INSERT INTO system_setting(key,value_json,description,updated_by_account_id,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at',
  )
    .bind(key, JSON.stringify(value), '字段验收', actor.id, now)
    .run();
}
beforeAll(async () => {
  await env.DB.prepare(
    `INSERT INTO account(username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at) VALUES('field-root','field-root','pbkdf2-sha256',1000,'s','h','字段管理员',1,1,0,?,?,?)`,
  )
    .bind(now, now, now)
    .run();
  actor = (await new AccountRepository(env.DB).findByNormalizedUsername('field-root'))!;
});
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM system_setting WHERE key LIKE 'field.%'").run();
});
describe('business action field requirements', () => {
  it('leaves existing optional create flows operational and produces warnings instead of blocking', async () => {
    const service = new ContactService(env.DB);
    const created = await service.create({ ...source(), name: '默认无联系方式' });
    expect(created.id).toBeGreaterThan(0);
    expect(created.fieldWarnings).toEqual([]);
    await rule('field.contact.create.contactMethods', 'warning');
    const warned = await service.create({ ...source(), name: '警告仍可保存' });
    expect(warned.fieldWarnings).toContain('请补充电话/邮箱/微信至少一种');
    await rule('field.contact.create.contactMethods', 'required');
    await expect(service.create({ ...source(), name: '直接调用同样拦截' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(
      await env.DB.prepare("SELECT id FROM contact WHERE name='直接调用同样拦截'").first(),
    ).toBeNull();
  });
  it('accepts any one contact method and checks merged existing values', async () => {
    const service = new ContactService(env.DB);
    await rule('field.contact.create.contactMethods', 'required');
    for (const fields of [
      { phone: '13800000001' },
      { email: 'field@example.test' },
      { wechat: 'field-wechat' },
    ]) {
      const contact = await service.create({
        ...source(),
        name: `渠道-${Object.keys(fields)[0]}`,
        ...fields,
      });
      expect(contact.id).toBeGreaterThan(0);
    }
    await rule('field.contact.update.contactMethods', 'required');
    const complete = await service.create({
      ...source(),
      name: '保留邮箱',
      email: 'merged@example.test',
    });
    const result = await service.patch({
      ...source(),
      id: complete.id,
      rowVersion: complete.rowVersion,
      phone: null,
    });
    expect(result.email).toBe('merged@example.test');
    await expect(
      service.patch({ ...source(), id: result.id, rowVersion: result.rowVersion, email: null }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
  it('does not force historical missing fields during unrelated edits but rejects explicit clearing', async () => {
    const service = new ContactService(env.DB);
    const contact = await service.create({ ...source(), name: '历史无职称' });
    await rule('field.contact.update.title', 'required');
    const changed = await service.patch({
      ...source(),
      id: contact.id,
      rowVersion: contact.rowVersion,
      remark: '只改备注',
    });
    expect(changed.remark).toBe('只改备注');
    await expect(
      service.patch({ ...source(), id: changed.id, rowVersion: changed.rowVersion, title: '  ' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', fields: { title: '请补充职称' } });
    expect((await service.get(changed.id)).rowVersion).toBe(changed.rowVersion);
  });
  it('uses the action whitelist, leaves hard constraints out, and validates all defined groups', async () => {
    expect(fieldRequirementDefinitions.some((d) => d.fields.includes('amountCents'))).toBe(false);
    expect(
      fieldRequirementDefinitions.some(
        (d) => d.action === 'service.action' && d.fields.includes('description'),
      ),
    ).toBe(false);
    for (const definition of fieldRequirementDefinitions) {
      await rule(definition.key, 'required');
      await expect(prepareBusinessFields(env.DB, definition.action, {})).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
      await rule(definition.key, 'optional');
    }
  });
  it('guards even an optional rule and rolls back mutation when configuration is tightened after validation', async () => {
    const prepared = await prepareBusinessFields(env.DB, 'contact.create', { name: 'prepared' });
    await rule('field.contact.create.title', 'required');
    await expect(
      runGuardedBatch(env.DB, [
        env.DB.prepare("UPDATE account SET display_name='not-committed' WHERE id=?").bind(actor.id),
        prepared.guard,
      ]),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await new AccountRepository(env.DB).findById(actor.id))!.display_name).toBe(
      '字段管理员',
    );
  });
  it('does not reject unrelated historical edits when another field requirement is tightened concurrently', async () => {
    const prepared = await prepareBusinessFields(
      env.DB,
      'contact.update',
      { remark: '独立备注' },
      { title: null },
    );
    await rule('field.contact.update.title', 'required');
    await expect(runGuardedBatch(env.DB, [prepared.guard])).resolves.toHaveLength(1);
  });
  it('enforces persisted contract terms on signing rather than checking only request fields', async () => {
    const service = new ContractService(env.DB);
    const contract = await service.create({ ...source(), title: '待签条款', amountCents: 10000 });
    await rule('field.contract.sign.paymentTerms', 'required');
    await expect(
      service.sign({
        ...source(),
        id: contract.id,
        rowVersion: contract.rowVersion,
        signDate: '2026-10-22',
        markLinkedOpportunitiesWon: false,
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      fields: { paymentTerms: '请补充付款条款' },
    });
    const changed = await service.patch({
      ...source(),
      id: contract.id,
      rowVersion: contract.rowVersion,
      paymentTerms: '验收付款',
    });
    const signed = await service.sign({
      ...source(),
      id: changed.id,
      rowVersion: changed.rowVersion,
      signDate: '2026-10-22',
      markLinkedOpportunitiesWon: false,
    });
    expect(signed.status).toBe('signed');
    expect(signed.fieldWarnings).toEqual([]);
  });
  it('accepts snake_case persisted fields and rejects clearing a configured group', async () => {
    await rule('field.delivery.update.recipientName', 'required');
    const preserved = await prepareBusinessFields(
      env.DB,
      'delivery.update',
      { recipientName: '新收件人' },
      { recipient_name: null },
    );
    expect(preserved.warnings).toEqual([]);
    await expect(
      prepareBusinessFields(
        env.DB,
        'delivery.update',
        { recipientName: null },
        { recipient_name: '老收件人' },
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await rule('field.contact.update.contactMethods', 'required');
    const contact = await prepareBusinessFields(
      env.DB,
      'contact.update',
      { phone: null },
      { phone: 'old', email: 'valid@example.test', wechat: null },
    );
    expect(contact.warnings).toEqual([]);
  });
});

async function stockFixture() {
  const stamp = crypto.randomUUID();
  const supplier = await env.DB.prepare(
    'INSERT INTO supplier(name,normalized_name,is_active,row_version,created_at,updated_at) VALUES(?,?,1,1,?,?) RETURNING id',
  )
    .bind(stamp, stamp, now, now)
    .first<{ id: number }>();
  const product = await env.DB.prepare(
    "INSERT INTO product(brand,brand_normalized,model,model_normalized,name,category,inventory_mode,unit,creates_customer_asset,is_active,created_at,updated_at) VALUES('B','b',?,?,'字段产品','test','serial','台',1,1,?,?) RETURNING id",
  )
    .bind(stamp, stamp, now, now)
    .first<{ id: number }>();
  return { supplierId: supplier!.id, productId: product!.id };
}
const context = () => ({
  actorAccountId: actor.id,
  now,
  requestId: crypto.randomUUID(),
  operationId: crypto.randomUUID(),
  ipHash: 'test-ip',
});
describe('business field integrations with inventory and service writes', () => {
  it('rejects delivery required fields without writing shipment, asset, stock or audit side effects', async () => {
    const service = new ContractService(env.DB);
    const draft = await service.create({ ...source(), title: '发货字段合同', amountCents: 10000 });
    const signed = await service.sign({
      ...source(),
      id: draft.id,
      rowVersion: draft.rowVersion,
      signDate: '2026-10-22',
      markLinkedOpportunitiesWon: false,
    });
    const { productId } = await stockFixture();
    const ci = await env.DB.prepare(
      "INSERT INTO contract_item(contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at) VALUES(?,1,?,'B','M','测试主机',1,10000,10000,?,?) RETURNING id",
    )
      .bind(signed.id, productId, now, now)
      .first<{ id: number }>();
    await rule('field.delivery.create.trackingNo', 'required');
    const tables = [
      'delivery_order',
      'delivery_item',
      'asset',
      'inventory_item',
      'inventory_movement',
      'audit_log',
    ];
    const counts = async () =>
      Promise.all(
        tables.map((table) =>
          env.DB.prepare(`SELECT COUNT(*) n FROM ${table}`).first<{ n: number }>(),
        ),
      );
    const before = await counts();
    await expect(
      new DeliveryRepository(env.DB).createDeliveryOrder(
        {
          contractId: signed.id,
          shippedDate: '2026-10-22',
          isDirectShip: false,
          items: [{ contractItemId: ci!.id, quantity: 1, serialNo: 'FIELD-SN-1' }],
          idempotencyKey: crypto.randomUUID(),
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', fields: { trackingNo: '请补充物流单号' } });
    expect(await counts()).toEqual(before);
  });
  it('enforces procurement ETA on create/update, allows a historical unrelated edit, and rejects explicit clearing', async () => {
    const fixture = await stockFixture();
    const repo = new ProcurementRepository(env.DB);
    const payload = {
      supplierId: fixture.supplierId,
      currency: 'CNY' as const,
      fxRate: 100_000_000,
      items: [
        {
          productId: fixture.productId,
          orderedQuantity: 1,
          unitPriceCents: 10000,
          currency: 'CNY' as const,
          fxRate: 100_000_000,
        },
      ],
    };
    const historical = await repo.createPurchaseOrder(payload, context());
    await rule('field.procurement.create.expectedDeliveryDate', 'required');
    await expect(repo.createPurchaseOrder(payload, context())).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    const newOrder = await repo.createPurchaseOrder(
      { ...payload, expectedDeliveryDate: '2026-10-28' },
      context(),
    );
    expect(newOrder).toBeGreaterThan(0);
    await rule('field.procurement.update.expectedDeliveryDate', 'required');
    const items = (
      await env.DB.prepare(
        'SELECT id,product_id productId,ordered_quantity orderedQuantity,unit_price_cents unitPriceCents,currency,fx_rate fxRate FROM purchase_order_item WHERE purchase_order_id=?',
      )
        .bind(historical)
        .all<{
          id: number;
          productId: number;
          orderedQuantity: number;
          unitPriceCents: number;
          currency: 'CNY';
          fxRate: number;
        }>()
    ).results;
    await repo.updatePurchaseOrder(
      historical,
      { remark: '旧资料改备注', items, rowVersion: 1 },
      context(),
    );
    const current = await env.DB.prepare('SELECT row_version,remark FROM purchase_order WHERE id=?')
      .bind(historical)
      .first<{ row_version: number; remark: string }>();
    expect(current!.remark).toBe('旧资料改备注');
    await expect(
      repo.updatePurchaseOrder(
        historical,
        { expectedDeliveryDate: null, items, rowVersion: current!.row_version },
        context(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(
      (await env.DB.prepare('SELECT row_version FROM purchase_order WHERE id=?')
        .bind(historical)
        .first<{ row_version: number }>())!.row_version,
    ).toBe(current!.row_version);
  });
  it('returns actual service action warnings after persisting the action', async () => {
    const stamp = crypto.randomUUID();
    const org = await env.DB.prepare(
      "INSERT INTO organization_unit(type,name,normalized_name,created_at,updated_at) VALUES('university',?,?,?,?) RETURNING id",
    )
      .bind(stamp, stamp, now, now)
      .first<{ id: number }>();
    const asset = await env.DB.prepare(
      "INSERT INTO asset(source_type,brand,brand_normalized,model,model_normalized,owner_organization_unit_id,installed_organization_unit_id,quantity,lifecycle_status,created_at,updated_at) VALUES('unknown','B','b','M','m',?,?,1,'active',?,?) RETURNING id",
    )
      .bind(org!.id, org!.id, now, now)
      .first<{ id: number }>();
    const service = new ServiceCaseService(env.DB);
    const created = await service.create({
      ...source(),
      assetId: asset!.id,
      subject: '字段售后',
      problemDescription: '测试处理记录',
    });
    await rule('field.service.action.result', 'warning');
    const result = await service.createAction({
      ...source(),
      serviceCaseId: created.id,
      rowVersion: created.rowVersion,
      actionAt: now,
      actionType: 'note',
      description: '已联系核实',
    });
    expect(result.fieldWarnings).toEqual(['请补充处理结果']);
    expect(
      (await env.DB.prepare('SELECT COUNT(*) n FROM service_action WHERE service_case_id=?')
        .bind(created.id)
        .first<{ n: number }>())!.n,
    ).toBe(1);
    await rule('field.service.action.result', 'required');
    const current = await service.get(created.id);
    await expect(
      service.createAction({
        ...source(),
        serviceCaseId: created.id,
        rowVersion: current.rowVersion,
        actionAt: now,
        actionType: 'note',
        description: '缺结果拒绝',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(
      (await env.DB.prepare('SELECT COUNT(*) n FROM service_action WHERE service_case_id=?')
        .bind(created.id)
        .first<{ n: number }>())!.n,
    ).toBe(1);
  });
});

describe('new opportunity creation through reopen', () => {
  it('applies the same required rules to a follow-on opportunity and persists supplied fields', async () => {
    const stamp = crypto.randomUUID();
    const org = await env.DB.prepare(
      "INSERT INTO organization_unit(type,name,normalized_name,created_at,updated_at) VALUES('university',?,?,?,?) RETURNING id",
    )
      .bind(stamp, stamp, now, now)
      .first<{ id: number }>();
    const service = new OpportunityService(env.DB);
    const created = await service.create({
      ...source(),
      title: '原始商机',
      organizationUnitId: org!.id,
    });
    const lost = await service.lose({
      ...source(),
      id: created.id,
      rowVersion: created.rowVersion,
      lostDate: '2026-10-22',
      lostReason: 'other',
    });
    await rule('field.opportunity.create.expectedCloseDate', 'required');
    await expect(
      service.reopen({ ...source(), id: lost.id, rowVersion: lost.rowVersion, reason: '再联系' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const reopened = await service.reopen({
      ...source(),
      id: lost.id,
      rowVersion: lost.rowVersion,
      reason: '再联系',
      expectedCloseDate: '2026-11-22',
      nextActionSummary: '确认预算',
      nextActionDueDate: '2026-10-28',
    });
    expect(reopened.expectedCloseDate).toBe('2026-11-22');
    expect(reopened.nextActionSummary).toBe('确认预算');
    expect(reopened.nextActionDueDate).toBe('2026-10-28');
    expect(reopened.previousOpportunityId).toBe(lost.id);
  });
});
