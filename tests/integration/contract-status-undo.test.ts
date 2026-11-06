import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { ContractService } from '../../api/src/modules/contract/contract.service';
import { ContractUndoService } from '../../api/src/modules/contract/contract-undo.service';
import { PaymentService } from '../../api/src/modules/contract/payment.service';
import { PaymentUndoService } from '../../api/src/modules/contract/payment-undo.service';
import { AssetService } from '../../api/src/modules/asset/asset.service';
import { SetupService } from '../../api/src/modules/auth/setup.service';
import {
  AccountRepository,
  type AccountRow,
} from '../../api/src/db/repositories/account.repository';
import { AccountService } from '../../api/src/modules/system/account.service';
import { AuditService } from '../../api/src/modules/system/audit.service';
import { OrganizationService } from '../../api/src/modules/organization/organization.service';
import { ProductService } from '../../api/src/modules/catalog/product.service';
import { OpportunityService } from '../../api/src/modules/research/opportunity.service';
import { InventoryRepository } from '../../api/src/db/repositories/inventory.repository';
import { DeliveryRepository } from '../../api/src/db/repositories/delivery.repository';

const now = '2026-10-24T12:00:00.000Z';
let root: AccountRow, plain: AccountRow;
const context = () => ({ now, requestId: crypto.randomUUID(), ipHash: null });
const service = () => new ContractService(env.DB);
const undo = (db = env.DB) => new ContractUndoService(db);
const body = (rowVersion: number) => ({
  rowVersion,
  reason: '误操作，撤销本次状态变化',
  idempotencyKey: crypto.randomUUID(),
});
const operation = () => ({
  ...context(),
  actorAccountId: root.id,
  operationId: crypto.randomUUID(),
});
async function source(contractId: number, action: string) {
  return (await env.DB.prepare(
    "SELECT id FROM audit_log WHERE entity_type='contract' AND entity_id=? AND action=? ORDER BY id DESC LIMIT 1",
  )
    .bind(contractId, action)
    .first<{ id: number }>())!.id;
}
async function execute(sourceId: number, db = env.DB) {
  const preview = await undo(db).preview(sourceId, root.id);
  expect(preview.blockers).toEqual([]);
  return undo(db).execute(sourceId, {
    ...context(),
    actor: root,
    ...body(preview.contract!.rowVersion),
  });
}
async function draft(mode?: 'serial' | 'batch', withOpportunity = false) {
  const org = await new OrganizationService(env.DB).create({
    ...context(),
    actor: root,
    type: 'university',
    name: crypto.randomUUID(),
  });
  const opportunity = withOpportunity
    ? await new OpportunityService(env.DB).create({
        ...context(),
        actor: root,
        organizationUnitId: org.id,
        title: crypto.randomUUID(),
      })
    : null;
  let contract = await service().create({
    ...context(),
    actor: root,
    title: crypto.randomUUID(),
    amountCents: 200,
    opportunityIds: opportunity ? [opportunity.id] : [],
  });
  const product = mode
    ? await new ProductService(env.DB).create({
        ...context(),
        actor: root,
        brand: crypto.randomUUID(),
        model: crypto.randomUUID(),
        inventoryMode: mode,
        createsCustomerAsset: mode === 'serial',
        maintenanceItems:
          mode === 'serial'
            ? [{ title: '年度校准', kind: 'calibration', intervalMonths: 12, enabled: true }]
            : [],
      })
    : null;
  if (product) {
    contract = await service().replaceParties({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
      parties: [{ role: 'end_user', organizationUnitId: org.id, nameSnapshot: org.name }],
    });
    contract = await service().replaceItems({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
      items: [{ seqNo: 1, productId: product.id, quantity: 2, unitPriceCents: 100 }],
    });
  }
  return { contract, product, org, opportunity };
}
async function sign(contract: Awaited<ReturnType<ContractService['get']>>) {
  return service().sign({
    ...context(),
    actor: root,
    id: contract.id,
    rowVersion: contract.rowVersion,
    signDate: '2026-10-24',
    effectiveDate: '2026-10-25',
  });
}
function hooked(callback: () => Promise<unknown>) {
  return {
    prepare: env.DB.prepare.bind(env.DB),
    batch: async (statements: D1PreparedStatement[]) => {
      await callback();
      return env.DB.batch(statements);
    },
  } as unknown as D1Database;
}

describe('named contract state undo', () => {
  beforeAll(async () => {
    await new SetupService(env.DB).createAdmin({
      ...context(),
      username: 'status-undo-root',
      displayName: '状态撤销管理员',
      password: 'StatusUndo123!',
      bootstrapToken: 'test',
      expectedToken: 'test',
    });
    root = (await new AccountRepository(env.DB).findByNormalizedUsername('status-undo-root'))!;
    const account = await new AccountService(env.DB).create({
      ...context(),
      actor: root,
      username: 'status-undo-plain',
      displayName: '普通账号',
      temporaryPassword: 'StatusOther123!',
      isAdmin: false,
    });
    plain = (await new AccountRepository(env.DB).findById(account.id))!;
  });
  it('supports signing without advancing opportunities and preserves a pre-existing payment plan', async () => {
    let c = (await draft()).contract;
    await new PaymentService(env.DB).ensureDefaultPlan({
      ...context(),
      actor: root,
      contractId: c.id,
    });
    c = await service().get(c.id);
    const plan = (await new PaymentService(env.DB).listInstallments(c.id, now)).items[0]!;
    c = await service().sign({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      signDate: '2026-10-24',
      markLinkedOpportunitiesWon: false,
    });
    await execute(await source(c.id, 'contract.sign'));
    const current = (await new PaymentService(env.DB).listInstallments(c.id, now)).items;
    expect(current).toHaveLength(1);
    expect(current[0]!.id).toBe(plan.id);
    expect(current[0]!.cancelledAt).toBeNull();
  });
  it('handles a contract with twenty generated devices as one atomic reversal', async () => {
    let c = (await draft('serial')).contract;
    c = await service().replaceItems({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      items: [{ seqNo: 1, productId: c.items[0]!.productId!, quantity: 20, unitPriceCents: 10 }],
    });
    c = await sign(c);
    await execute(await source(c.id, 'contract.sign_with_win'));
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM asset WHERE contract_item_id=? AND archived_at IS NULL',
      )
        .bind(c.items[0]!.id)
        .first(),
    ).toEqual({ n: 0 });
  });
  it('refuses a manipulated released-stock source before it can inflate inventory occupancy', async () => {
    let c = (await draft('batch')).contract;
    const productId = c.items[0]!.productId!,
      inventory = new InventoryRepository(env.DB);
    const opening = await inventory.createOpeningBalance(
      {
        productId,
        inventoryMode: 'batch',
        quantity: 4,
        unitCostCents: 20,
        currency: 'CNY',
        inboundDate: '2026-10-24',
      },
      operation(),
    );
    await inventory.confirmOpeningBalance(opening.id, operation());
    c = await sign(c);
    c = await service().cancel({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      reason: '误作废',
    });
    const cancelled = await source(c.id, 'contract.cancel');
    await env.DB.prepare(
      "UPDATE audit_log SET before_json=json_set(before_json,'$.allocatedQuantity',3) WHERE action='supply_allocation.released' AND json_extract(after_json,'$._audit.causedByOperationId')=(SELECT json_extract(after_json,'$._audit.operationId') FROM audit_log WHERE id=?)",
    )
      .bind(cancelled)
      .run();
    expect(
      (await undo().preview(cancelled, root.id)).blockers.some(
        (b) => b.code === 'SOURCE_EVIDENCE_INVALID',
      ),
    ).toBe(true);
    expect((await service().get(c.id)).status).toBe('cancelled');
  });
  it('denies nonadmins for every new source and advertises each action from the shared audit entry', async () => {
    let c = await sign((await draft()).contract);
    const signId = await source(c.id, 'contract.sign_with_win');
    c = await service().startPerformance({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
    });
    const startId = await source(c.id, 'contract.start_performance');
    c = await service().cancel({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      reason: '误作废',
    });
    const cancelId = await source(c.id, 'contract.cancel');
    for (const id of [signId, startId, cancelId]) {
      expect((await new AuditService(env.DB).detail(id)).undo?.status).toBe('available');
      await expect(undo().preview(id, plain.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        undo().execute(id, { ...context(), actor: plain, ...body(c.rowVersion) }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });
  it('undoes completion, start and signing in reverse order across growing versions; keeps source and cancelled plan history', async () => {
    let c = await sign((await draft()).contract);
    const signed = await source(c.id, 'contract.sign_with_win');
    c = await service().startPerformance({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
    });
    const started = await source(c.id, 'contract.start_performance');
    c = await service().complete({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      overrideUnmetConditions: true,
      completionNote: '保留说明',
    });
    expect((await undo().preview(started, root.id)).eligible).toBe(false);
    await execute(await source(c.id, 'contract.complete_override'));
    expect((await execute(started)).applied.status).toBe('signed');
    const preview = await undo().preview(signed, root.id),
      request = body(preview.contract!.rowVersion);
    const result = await undo().execute(signed, { ...context(), actor: root, ...request });
    expect(result.applied.status).toBe('draft');
    c = await service().get(c.id);
    expect(c).toMatchObject({
      status: 'draft',
      signDate: null,
      effectiveDate: null,
      completionNote: '保留说明',
    });
    const plans = await new PaymentService(env.DB).listInstallments(c.id, now);
    expect(plans.items).toHaveLength(1);
    expect(plans.items[0]!.cancelledAt).not.toBeNull();
    expect(
      (await undo().execute(signed, { ...context(), actor: root, ...request })).undoAuditLogId,
    ).toBe(result.undoAuditLogId);
    await expect(
      new PaymentService(env.DB).restoreInstallment({
        ...context(),
        actor: root,
        installmentId: plans.items[0]!.id,
        rowVersion: plans.items[0]!.rowVersion,
      }),
    ).rejects.toMatchObject({ code: 'INSTALLMENT_STATUS_CONFLICT' });
    c = await sign(c);
    expect(
      (await new PaymentService(env.DB).listInstallments(c.id, now)).items.filter(
        (p) => !p.cancelledAt,
      ),
    ).toHaveLength(1);
    expect((await undo().preview(signed, root.id)).processedAuditLogId).toBe(result.undoAuditLogId);
    expect((await execute(await source(c.id, 'contract.sign_with_win'))).applied.status).toBe(
      'draft',
    );
  });
  for (const state of ['draft', 'signed', 'performing'] as const)
    it(`restores cancellation to its actual prior ${state} state`, async () => {
      let c = (await draft()).contract;
      if (state !== 'draft') c = await sign(c);
      if (state === 'performing')
        c = await service().startPerformance({
          ...context(),
          actor: root,
          id: c.id,
          rowVersion: c.rowVersion,
        });
      c = await service().cancel({
        ...context(),
        actor: root,
        id: c.id,
        rowVersion: c.rowVersion,
        reason: '误作废',
      });
      const result = await execute(await source(c.id, 'contract.cancel'));
      expect(result.applied.status).toBe(state);
      expect((await service().get(c.id)).cancelledReason).toBeNull();
    });
  it('reverses generated assets, their default maintenance plans and won opportunities; resign creates exactly the needed new assets', async () => {
    const fixture = await draft('serial', true);
    let c = await sign(fixture.contract);
    const signed = await source(c.id, 'contract.sign_with_win');
    const assets = (
      await env.DB.prepare('SELECT id FROM asset WHERE contract_item_id=? AND archived_at IS NULL')
        .bind(c.items[0]!.id)
        .all<{ id: number }>()
    ).results;
    expect(assets).toHaveLength(2);
    expect((await new OpportunityService(env.DB).get(fixture.opportunity!.id)).status).toBe('won');
    await execute(signed);
    expect((await new OpportunityService(env.DB).get(fixture.opportunity!.id)).status).toBe('open');
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM asset_maintenance_plan WHERE asset_id IN(SELECT value FROM json_each(?)) AND archived_at IS NULL',
      )
        .bind(JSON.stringify(assets.map((a) => a.id)))
        .first(),
    ).toEqual({ n: 0 });
    for (const a of assets) {
      const row = (await env.DB.prepare('SELECT row_version FROM asset WHERE id=?')
        .bind(a.id)
        .first<{ row_version: number }>())!;
      await expect(
        new AssetService(env.DB).restore({
          ...context(),
          actor: root,
          id: a.id,
          rowVersion: row.row_version,
          reason: '试图复活',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    c = await sign(await service().get(c.id));
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM asset WHERE contract_item_id=? AND archived_at IS NULL',
      )
        .bind(c.items[0]!.id)
        .first(),
    ).toEqual({ n: 2 });
    expect((await execute(await source(c.id, 'contract.sign_with_win'))).applied.status).toBe(
      'draft',
    );
  });
  it('allows resigning after signing is undone and the draft parties are replaced', async () => {
    const fixture = await draft('serial', true);
    await env.DB.prepare('DELETE FROM product_maintenance_config WHERE product_id=?')
      .bind(fixture.product!.id)
      .run();
    let c = await service().replaceItems({
      ...context(),
      actor: root,
      id: fixture.contract.id,
      rowVersion: fixture.contract.rowVersion,
      items: [{ seqNo: 1, productId: fixture.product!.id, quantity: 1, unitPriceCents: 200 }],
    });
    c = await sign(c);
    await execute(await source(c.id, 'contract.sign_with_win'));
    c = await service().get(c.id);
    c = await service().replaceParties({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      parties: [
        {
          role: 'buyer',
          organizationUnitId: fixture.org.id,
          nameSnapshot: fixture.org.name,
        },
        {
          role: 'end_user',
          organizationUnitId: fixture.org.id,
          nameSnapshot: fixture.org.name,
        },
      ],
    });
    const retainedItemId = c.items[0]!.id;
    const versionBeforeNoopSave = c.rowVersion;
    c = await service().replaceItems({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      items: c.items.map((item) => ({
        seqNo: item.seqNo,
        productId: item.productId!,
        brandSnapshot: item.brandSnapshot,
        modelSnapshot: item.modelSnapshot,
        description: item.description,
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
        warrantyMonths: item.warrantyMonths,
        warrantyStartRule: item.warrantyStartRule,
        specifiedWarrantyStartDate: item.specifiedWarrantyStartDate,
      })),
    });
    expect(c.rowVersion).toBe(versionBeforeNoopSave);
    expect(c.items[0]!.id).toBe(retainedItemId);

    c = await sign(c);

    expect(c.status).toBe('signed');
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM asset WHERE contract_item_id=? AND archived_at IS NULL',
      )
        .bind(c.items[0]!.id)
        .first(),
    ).toEqual({ n: 1 });
  });
  it.each(['serial', 'batch'] as const)(
    'resigns after editing and adding %s product lines without destroying history',
    async (mode) => {
      const fixture = await draft(mode);
      if (mode === 'batch') {
        const inventory = new InventoryRepository(env.DB);
        const opening = await inventory.createOpeningBalance(
          {
            productId: fixture.product!.id,
            inventoryMode: 'batch',
            quantity: 4,
            unitCostCents: 20,
            currency: 'CNY',
            inboundDate: '2026-10-24',
          },
          operation(),
        );
        await inventory.confirmOpeningBalance(opening.id, operation());
      }
      let c = await sign(fixture.contract);
      const originalItemId = c.items[0]!.id;
      await execute(await source(c.id, 'contract.sign_with_win'));
      c = await service().get(c.id);
      c = await service().replaceItems({
        ...context(),
        actor: root,
        id: c.id,
        rowVersion: c.rowVersion,
        items: [
          {
            seqNo: 1,
            productId: fixture.product!.id,
            quantity: 1,
            unitPriceCents: 150,
            description: '修订配置',
          },
          { seqNo: 2, productId: fixture.product!.id, quantity: 1, unitPriceCents: 50 },
        ],
      });
      expect(c.items[0]!.id).toBe(originalItemId);
      expect(c.items.map((item) => item.amountCents)).toEqual([150, 50]);
      if (mode === 'batch') {
        expect(
          await env.DB.prepare(
            "SELECT SUM(allocated_quantity) AS n FROM supply_allocation WHERE contract_item_id IN (SELECT id FROM contract_item WHERE contract_id=?) AND status='active'",
          )
            .bind(c.id)
            .first(),
        ).toEqual({ n: 2 });
      }
      c = await sign(c);
      expect(c.status).toBe('signed');
      if (mode === 'serial') {
        expect(
          await env.DB.prepare(
            'SELECT COUNT(*) AS n FROM asset WHERE contract_item_id=? AND archived_at IS NOT NULL',
          )
            .bind(originalItemId)
            .first(),
        ).toEqual({ n: 2 });
        expect(
          await env.DB.prepare(
            'SELECT COUNT(*) AS n FROM asset WHERE contract_item_id IN (SELECT id FROM contract_item WHERE contract_id=?) AND archived_at IS NULL',
          )
            .bind(c.id)
            .first(),
        ).toEqual({ n: 2 });
        await execute(await source(c.id, 'contract.sign_with_win'));
        c = await service().get(c.id);
        await expect(
          service().replaceItems({
            ...context(),
            actor: root,
            id: c.id,
            rowVersion: c.rowVersion,
            items: [],
          }),
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
        expect((await service().get(c.id)).items).toHaveLength(2);
      }
    },
  );
  it('restores exact released batch allocations; refuses when another contract has used that stock', async () => {
    const fixture = await draft('batch');
    const inventory = new InventoryRepository(env.DB);
    const opening = await inventory.createOpeningBalance(
      {
        productId: fixture.product!.id,
        inventoryMode: 'batch',
        quantity: 2,
        unitCostCents: 20,
        currency: 'CNY',
        inboundDate: '2026-10-24',
      },
      operation(),
    );
    await inventory.confirmOpeningBalance(opening.id, operation());
    let c = await sign(fixture.contract);
    const allocation = (await env.DB.prepare(
      "SELECT * FROM supply_allocation WHERE contract_item_id=? AND status='active'",
    )
      .bind(c.items[0]!.id)
      .first<{ id: number; inventory_batch_id: number }>())!;
    expect(allocation).not.toBeNull();
    c = await service().cancel({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      reason: '误作废',
    });
    const cancelled = await source(c.id, 'contract.cancel');
    await env.DB.prepare('UPDATE inventory_batch SET allocated_quantity=1 WHERE id=?')
      .bind(allocation.inventory_batch_id)
      .run();
    expect(
      (await undo().preview(cancelled, root.id)).blockers.some(
        (b) => b.code === 'ORIGINAL_BATCH_UNAVAILABLE',
      ),
    ).toBe(true);
    await env.DB.prepare('UPDATE inventory_batch SET allocated_quantity=0 WHERE id=?')
      .bind(allocation.inventory_batch_id)
      .run();
    await execute(cancelled);
    expect(
      await env.DB.prepare('SELECT status FROM supply_allocation WHERE id=?')
        .bind(allocation.id)
        .first(),
    ).toEqual({ status: 'active' });
    expect(
      await env.DB.prepare('SELECT allocated_quantity FROM inventory_batch WHERE id=?')
        .bind(allocation.inventory_batch_id)
        .first(),
    ).toEqual({ allocated_quantity: 2 });
    // Cancellation and its reversal do not permanently block the original signing source.
    await execute(await source(c.id, 'contract.sign_with_win'));
    expect(
      await env.DB.prepare('SELECT allocated_quantity FROM inventory_batch WHERE id=?')
        .bind(allocation.inventory_batch_id)
        .first(),
    ).toEqual({ allocated_quantity: 0 });
  });
  it('restores the original serial allocation only while its real item remains available, including a consuming-batch race', async () => {
    const fixture = await draft('serial'),
      inventory = new InventoryRepository(env.DB);
    const opening = await inventory.createOpeningBalance(
      {
        productId: fixture.product!.id,
        inventoryMode: 'serial',
        quantity: 2,
        unitCostCents: 20,
        currency: 'CNY',
        inboundDate: '2026-10-24',
      },
      operation(),
    );
    await inventory.confirmOpeningBalance(opening.id, operation(), [
      'STATUS-UNDO-SN-1',
      'STATUS-UNDO-SN-2',
    ]);
    let c = await sign(fixture.contract);
    const asset = (await env.DB.prepare(
      'SELECT id,row_version FROM asset WHERE contract_item_id=? LIMIT 1',
    )
      .bind(c.items[0]!.id)
      .first<{ id: number; row_version: number }>())!;
    await new AssetService(env.DB).patch({
      ...context(),
      actor: root,
      id: asset.id,
      rowVersion: asset.row_version,
      serialNo: 'STATUS-UNDO-SN-1',
    });
    c = await service().get(c.id);
    const allocation = (await env.DB.prepare(
      "SELECT id,inventory_item_id FROM supply_allocation WHERE contract_item_id=? AND status='active'",
    )
      .bind(c.items[0]!.id)
      .first<{ id: number; inventory_item_id: number }>())!;
    c = await service().cancel({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      reason: '误作废',
    });
    const cancelled = await source(c.id, 'contract.cancel');
    await env.DB.prepare("UPDATE inventory_item SET custody_status='customer' WHERE id=?")
      .bind(allocation.inventory_item_id)
      .run();
    expect(
      (await undo().preview(cancelled, root.id)).blockers.some(
        (b) => b.code === 'ORIGINAL_ITEM_UNAVAILABLE',
      ),
    ).toBe(true);
    await env.DB.prepare("UPDATE inventory_item SET custody_status='company' WHERE id=?")
      .bind(allocation.inventory_item_id)
      .run();
    await execute(cancelled);
    expect(
      await env.DB.prepare('SELECT status FROM supply_allocation WHERE id=?')
        .bind(allocation.id)
        .first(),
    ).toEqual({ status: 'active' });
    c = await service().get(c.id);
    c = await service().cancel({
      ...context(),
      actor: root,
      id: c.id,
      rowVersion: c.rowVersion,
      reason: '再次误作废',
    });
    const next = await source(c.id, 'contract.cancel');
    const db = hooked(() =>
      env.DB.prepare("UPDATE inventory_item SET custody_status='customer' WHERE id=?")
        .bind(allocation.inventory_item_id)
        .run(),
    );
    await expect(
      undo(db).execute(next, { ...context(), actor: root, ...body(c.rowVersion) }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await service().get(c.id)).status).toBe('cancelled');
    expect(
      await env.DB.prepare('SELECT status FROM supply_allocation WHERE id=?')
        .bind(allocation.id)
        .first(),
    ).toEqual({ status: 'released' });
  });
  it('refuses signing undo with effective receipts, then allows it after the receipt is legitimately voided', async () => {
    const c = await sign((await draft()).contract),
      signed = await source(c.id, 'contract.sign_with_win');
    const payments = new PaymentService(env.DB),
      plan = (await payments.listInstallments(c.id, now)).items[0]!;
    await payments.registerReceipt({
      ...context(),
      actor: root,
      installmentId: plan.id,
      amountCents: 100,
      receivedDate: '2026-10-24',
      method: 'bank_transfer',
      idempotencyKey: crypto.randomUUID(),
    });
    expect(
      (await undo().preview(signed, root.id)).blockers.some(
        (b) => b.code === 'EFFECTIVE_PAYMENT_EXISTS',
      ),
    ).toBe(true);
    const receiptSource = (await env.DB.prepare(
      "SELECT id FROM audit_log WHERE action='payment_receipt.create' ORDER BY id DESC LIMIT 1",
    ).first<{ id: number }>())!.id;
    const check = await new PaymentUndoService(env.DB).preview(receiptSource, root.id);
    await new PaymentUndoService(env.DB).execute(receiptSource, {
      ...context(),
      actor: root,
      ...body(check.contract!.rowVersion),
    });
    await execute(signed);
  });
  it('blocks effective delivery and modified generated objects without partially undoing the contract', async () => {
    const fixture = await draft('serial', true),
      c = await sign(fixture.contract),
      signed = await source(c.id, 'contract.sign_with_win');
    const asset = (await env.DB.prepare('SELECT id FROM asset WHERE contract_item_id=? LIMIT 1')
      .bind(c.items[0]!.id)
      .first<{ id: number }>())!;
    await env.DB.prepare("UPDATE asset SET remark='后续修改',row_version=row_version+1 WHERE id=?")
      .bind(asset.id)
      .run();
    await env.DB.prepare(
      "UPDATE asset SET remark='另一台也修改',row_version=row_version+1 WHERE contract_item_id=? AND id<>?",
    )
      .bind(c.items[0]!.id, asset.id)
      .run();
    expect(
      (await undo().preview(signed, root.id)).blockers.filter(
        (b) => b.code === 'GENERATED_ASSET_CHANGED',
      ),
    ).toHaveLength(1);
    expect(
      (await undo().preview(signed, root.id)).blockers.some(
        (b) => b.code === 'GENERATED_ASSET_CHANGED',
      ),
    ).toBe(true);
    await expect(
      undo().execute(signed, { ...context(), actor: root, ...body(c.rowVersion) }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await service().get(c.id)).status).toBe('signed');
    const f = await draft('batch'),
      batch = await sign(f.contract);
    const inventory = new InventoryRepository(env.DB),
      opening = await inventory.createOpeningBalance(
        {
          productId: f.product!.id,
          inventoryMode: 'batch',
          quantity: 2,
          unitCostCents: 20,
          currency: 'CNY',
          inboundDate: '2026-10-24',
        },
        operation(),
      );
    await inventory.confirmOpeningBalance(opening.id, operation());
    await new DeliveryRepository(env.DB).createDeliveryOrder(
      {
        contractId: batch.id,
        shippedDate: '2026-10-24',
        isDirectShip: false,
        idempotencyKey: crypto.randomUUID(),
        items: [{ contractItemId: batch.items[0]!.id, quantity: 1 }],
      },
      operation(),
    );
    expect(
      (
        await undo().preview(await source(batch.id, 'contract.sign_with_win'), root.id)
      ).blockers.some((b) => b.code === 'EFFECTIVE_DELIVERY_EXISTS'),
    ).toBe(true);
  });
  it('consuming batch rechecks source, permission, version and new downstream facts, and rolls back every effect on failure', async () => {
    for (const mutation of [
      'version',
      'permission',
      'source',
      'receipt',
      'plan',
      'effects',
    ] as const) {
      const c = await sign((await draft()).contract),
        signed = await source(c.id, 'contract.sign_with_win');
      const db = hooked(async () => {
        if (mutation === 'version')
          await env.DB.prepare('UPDATE contract SET row_version=row_version+1 WHERE id=?')
            .bind(c.id)
            .run();
        if (mutation === 'permission')
          await env.DB.prepare('UPDATE account SET is_admin=0 WHERE id=?').bind(root.id).run();
        if (mutation === 'source')
          await env.DB.prepare("UPDATE audit_log SET before_json='{}' WHERE id=?")
            .bind(signed)
            .run();
        if (mutation === 'receipt') {
          const plan = (await new PaymentService(env.DB).listInstallments(c.id, now)).items[0]!;
          await new PaymentService(env.DB).registerReceipt({
            ...context(),
            actor: root,
            installmentId: plan.id,
            amountCents: 1,
            receivedDate: '2026-10-24',
            method: 'cash',
            idempotencyKey: crypto.randomUUID(),
          });
        }
        if (mutation === 'plan')
          await env.DB.prepare("UPDATE payment_installment SET name='后续修改' WHERE contract_id=?")
            .bind(c.id)
            .run();
        if (mutation === 'effects')
          await env.DB.prepare(
            "UPDATE audit_log SET after_json=json_set(after_json,'$._audit.operationId','changed-effect') WHERE action='payment_installment.create' AND json_extract(after_json,'$._audit.causedByOperationId')=(SELECT json_extract(after_json,'$._audit.operationId') FROM audit_log WHERE id=?)",
          )
            .bind(signed)
            .run();
      });
      await expect(
        undo(db).execute(signed, { ...context(), actor: root, ...body(c.rowVersion) }),
      ).rejects.toMatchObject({ code: 'STALE_WRITE' });
      await env.DB.prepare('UPDATE account SET is_admin=1 WHERE id=?').bind(root.id).run();
      expect((await service().get(c.id)).status).toBe('signed');
      expect(
        (await new PaymentService(env.DB).listInstallments(c.id, now)).items[0]!.cancelledAt,
      ).toBeNull();
    }
    const f = await draft('serial', true),
      c = await sign(f.contract),
      signed = await source(c.id, 'contract.sign_with_win');
    const db = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: (statements: D1PreparedStatement[]) =>
        env.DB.batch([
          ...statements,
          env.DB.prepare('INSERT INTO contract_status_undo_fault VALUES(1)'),
        ]),
    } as unknown as D1Database;
    await expect(
      undo(db).execute(signed, { ...context(), actor: root, ...body(c.rowVersion) }),
    ).rejects.toThrow();
    expect((await service().get(c.id)).status).toBe('signed');
    expect((await new OpportunityService(env.DB).get(f.opportunity!.id)).status).toBe('won');
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM asset WHERE contract_item_id=? AND archived_at IS NULL',
      )
        .bind(c.items[0]!.id)
        .first(),
    ).toEqual({ n: 2 });
  });
});
