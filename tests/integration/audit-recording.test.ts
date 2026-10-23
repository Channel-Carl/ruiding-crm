import { InventoryRepository } from '../../api/src/db/repositories/inventory.repository';
import { ProcurementRepository } from '../../api/src/db/repositories/procurement.repository';
import { OpportunityService } from '../../api/src/modules/research/opportunity.service';
import { NotificationRepository } from '../../api/src/db/repositories/notification.repository';
import { dispatchCronJobs } from '../../api/src/jobs/cron-dispatcher';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
  auditStatement,
  guardedAuditStatement,
} from '../../api/src/db/transaction/audit-and-settings';
import { runGuardedBatch } from '../../api/src/db/transaction/guarded-batch';
import { ResearchTopicService } from '../../api/src/modules/catalog/topic.service';
import { SetupService } from '../../api/src/modules/auth/setup.service';
import { AuthService } from '../../api/src/modules/auth/auth.service';
import { AccountRepository } from '../../api/src/db/repositories/account.repository';
import { AccountService } from '../../api/src/modules/system/account.service';
import { AuditService } from '../../api/src/modules/system/audit.service';
import { auditInputDigest } from '../../api/src/lib/audit-digest';
import { ProductService } from '../../api/src/modules/catalog/product.service';
import { SupplierService } from '../../api/src/modules/procurement/supplier.service';
import { JobRunRepository } from '../../api/src/db/repositories/job-run.repository';
import { OrganizationService } from '../../api/src/modules/organization/organization.service';
import { ContactService } from '../../api/src/modules/contact/contact.service';
import { ActivityService } from '../../api/src/modules/work/activity.service';
import { ContractService } from '../../api/src/modules/contract/contract.service';
import { ContractUndoService } from '../../api/src/modules/contract/contract-undo.service';
import { PaymentService } from '../../api/src/modules/contract/payment.service';
import { AssetService } from '../../api/src/modules/asset/asset.service';
import { ServiceCaseService } from '../../api/src/modules/service/service-case.service';

const now = '2026-10-15T12:00:00.000Z';
const context = () => ({ now, requestId: crypto.randomUUID(), ipHash: null });

async function actor() {
  if (!(await new AccountRepository(env.DB).findByNormalizedUsername('auditroot'))) {
    await new SetupService(env.DB).createAdmin({
      ...context(),
      username: 'auditroot',
      displayName: '审计管理员',
      password: 'AuditSecret123!',
      bootstrapToken: 'test-bootstrap-token',
      expectedToken: 'test-bootstrap-token',
    });
  }
  return (await new AccountRepository(env.DB).findByNormalizedUsername('auditroot'))!;
}

function failingDb(): D1Database {
  return {
    prepare: env.DB.prepare.bind(env.DB),
    batch: (statements: D1PreparedStatement[]) =>
      env.DB.batch([
        ...statements,
        env.DB.prepare('INSERT INTO deliberately_missing_table VALUES (1)'),
      ]),
  } as unknown as D1Database;
}

async function audit(action: string, entityId: number) {
  const row = await env.DB.prepare(
    'SELECT entity_id, before_json, after_json FROM audit_log WHERE action = ? AND entity_id = ? ORDER BY id DESC LIMIT 1',
  )
    .bind(action, entityId)
    .first<{ entity_id: number; before_json: string | null; after_json: string }>();
  expect(row).not.toBeNull();
  return {
    id: row!.entity_id,
    before: row!.before_json ? JSON.parse(row!.before_json) : null,
    after: JSON.parse(row!.after_json),
  };
}

describe('trusted audit evidence', () => {
  it('rejects purchase editing when a partial receipt changes quantities without changing the order version', async () => {
    const root = await actor();
    const op = () => ({
      ...context(),
      ipHash: 'fake',
      actorAccountId: root.id,
      operationId: crypto.randomUUID(),
    });
    const supplier = await new SupplierService(env.DB).create({
      ...context(),
      actor: root,
      data: { name: crypto.randomUUID(), countryRegion: 'CN', defaultCurrency: 'CNY' },
    });
    const product = await new ProductService(env.DB).create({
      ...context(),
      actor: root,
      brand: crypto.randomUUID(),
      model: crypto.randomUUID(),
      inventoryMode: 'batch',
    });
    const repo = new ProcurementRepository(env.DB);
    const orderId = await repo.createPurchaseOrder(
      {
        supplierId: supplier.id,
        currency: 'CNY',
        fxRate: 100_000_000,
        isDirectShip: false,
        otherCostCents: 0,
        items: [{ productId: product.id, orderedQuantity: 3, unitPriceCents: 100 }],
      },
      op(),
    );
    await env.DB.prepare("UPDATE purchase_order SET status='ordered' WHERE id=?")
      .bind(orderId)
      .run();
    const item = await env.DB.prepare(
      'SELECT id FROM purchase_order_item WHERE purchase_order_id=?',
    )
      .bind(orderId)
      .first<{ id: number }>();
    const receiptId = await repo.createGoodsReceipt(
      {
        purchaseOrderId: orderId,
        receiptDate: '2026-10-15',
        idempotencyKey: crypto.randomUUID(),
        items: [
          {
            purchaseOrderItemId: item!.id,
            quantity: 2,
            qualityStatus: 'qualified',
            inventoryMode: 'batch',
          },
        ],
      },
      op(),
    );
    let injected = false;
    const hooked = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!injected) {
          injected = true;
          await repo.confirmGoodsReceipt(
            receiptId,
            [{ purchaseOrderItemId: item!.id, batchNo: crypto.randomUUID() }],
            op(),
          );
        }
        return env.DB.batch(statements);
      },
    } as unknown as D1Database;
    const attempt = op();
    await expect(
      new ProcurementRepository(hooked).updatePurchaseOrder(
        orderId,
        {
          rowVersion: 1,
          items: [{ id: item!.id, productId: product.id, orderedQuantity: 1, unitPriceCents: 100 }],
        },
        attempt,
      ),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect(
      await env.DB.prepare('SELECT ordered_quantity FROM purchase_order_item WHERE id=?')
        .bind(item!.id)
        .first(),
    ).toEqual({ ordered_quantity: 3 });
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id=?')
        .bind(attempt.requestId)
        .first(),
    ).toBeNull();
  });
  it('preserves real asset history identities and rolls back archive when a service case starts in the batch gap', async () => {
    const root = await actor();
    const org = await new OrganizationService(env.DB).create({
      ...context(),
      actor: root,
      name: crypto.randomUUID(),
      type: 'university',
    });
    const assets = new AssetService(env.DB);
    const asset = await assets.create({
      ...context(),
      actor: root,
      ownerOrganizationUnitId: org.id,
      installedOrganizationUnitId: org.id,
      brand: '证据',
      model: crypto.randomUUID(),
    });
    const created = await audit('asset.create', asset.id);
    const history = await env.DB.prepare(
      "SELECT id FROM asset_history WHERE asset_id=? AND event_type='created'",
    )
      .bind(asset.id)
      .first<{ id: number }>();
    expect((await audit('asset_history.create', history!.id)).after).toMatchObject({
      id: history!.id,
      assetId: asset.id,
      _audit: { causedByOperationId: created.after._audit.operationId },
    });
    const attempt = context();
    let injected = false;
    const hooked = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!injected) {
          injected = true;
          await new ServiceCaseService(env.DB).create({
            ...context(),
            actor: root,
            assetIds: [asset.id],
            subject: '并发售后',
          });
        }
        return env.DB.batch(statements);
      },
    } as unknown as D1Database;
    await expect(
      new AssetService(hooked).archive({
        ...attempt,
        actor: root,
        id: asset.id,
        rowVersion: asset.rowVersion,
        reason: '并发测试',
      }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await assets.get(asset.id, now)).archivedAt).toBeNull();
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id=?')
        .bind(attempt.requestId)
        .first(),
    ).toBeNull();
  });

  it('retains 120 exact topic identities for both organization and contact replacement and merge', async () => {
    const root = await actor();
    const orgs = new OrganizationService(env.DB);
    const contacts = new ContactService(env.DB);
    const org = await orgs.create({
      ...context(),
      actor: root,
      name: crypto.randomUUID(),
      type: 'university',
    });
    const contact = await contacts.create({
      ...context(),
      actor: root,
      name: crypto.randomUUID(),
      affiliation: { organizationUnitId: org.id },
    });
    const topicIds: number[] = [];
    for (let i = 0; i < 120; i++) {
      const topic = await new ResearchTopicService(env.DB).create({
        ...context(),
        actor: root,
        name: crypto.randomUUID(),
      });
      topicIds.push(topic);
    }
    const updatedOrg = await orgs.replaceTopics({
      ...context(),
      actor: root,
      id: org.id,
      rowVersion: org.rowVersion,
      topicIds,
    });
    await contacts.replaceTopics({
      ...context(),
      actor: root,
      id: contact.id,
      rowVersion: contact.rowVersion,
      topicIds,
    });
    expect((await audit('organization.topics', org.id)).after.topicIds).toEqual(topicIds);
    expect((await audit('contact.topics', contact.id)).after.topicIds).toEqual(topicIds);
    const target = await orgs.create({
      ...context(),
      actor: root,
      name: crypto.randomUUID(),
      type: 'university',
    });
    const preview = await orgs.mergePreview(org.id, target.id);
    await orgs.merge({
      ...context(),
      actor: root,
      sourceId: org.id,
      targetId: target.id,
      rowVersion: updatedOrg.rowVersion,
      targetRowVersion: target.rowVersion,
      previewHash: preview.previewHash,
      reason: '大集合迁移',
    });
    expect((await orgs.get(target.id)).topicIds).toEqual(topicIds);
  });

  it('records committed inbound and failed automatic allocation separately, then resumes without receiving twice', async () => {
    const root = await actor();
    const product = await new ProductService(env.DB).create({
      ...context(),
      actor: root,
      name: '分配阶段产品',
      brand: '阶段品牌',
      model: crypto.randomUUID(),
      inventoryMode: 'batch',
      createsCustomerAsset: false,
    });
    const contracts = new ContractService(env.DB);
    let contract = await contracts.create({
      ...context(),
      actor: root,
      title: '分配阶段合同',
      amountCents: 100,
    });
    contract = await contracts.replaceItems({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
      items: [{ seqNo: 1, productId: product.id, quantity: 5, unitPriceCents: 20 }],
    });
    contract = await contracts.sign({
      ...context(),
      actor: root,
      id: contract.id,
      rowVersion: contract.rowVersion,
      signDate: '2026-10-15',
    });
    const operation = () => ({
      actorAccountId: root.id,
      requestId: crypto.randomUUID(),
      ipHash: 'test-ip',
      now,
      operationId: crypto.randomUUID(),
    });
    const repo = new InventoryRepository(env.DB);
    const opening = await repo.createOpeningBalance(
      {
        productId: product.id,
        inventoryMode: 'batch',
        quantity: 5,
        unitCostCents: 20,
        currency: 'CNY',
        inboundDate: '2026-10-15',
      },
      operation(),
    );
    const failed = operation();
    const db = {
      prepare: (sql: string) =>
        env.DB.prepare(
          sql.includes('UPDATE inventory_batch SET allocated_quantity=allocated_quantity+')
            ? sql.replace('UPDATE inventory_batch', 'UPDATE missing_stock_table')
            : sql,
        ),
      batch: env.DB.batch.bind(env.DB),
    } as unknown as D1Database;
    await expect(
      new InventoryRepository(db).confirmOpeningBalance(opening.id, failed),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    const openingState = await env.DB.prepare(
      'SELECT status FROM inventory_opening_balance WHERE id=?',
    )
      .bind(opening.id)
      .first<{ status: string }>();
    expect(openingState!.status).toBe('confirmed');
    const batch = await env.DB.prepare(
      'SELECT id,on_hand_quantity,allocated_quantity FROM inventory_batch WHERE product_id=?',
    )
      .bind(product.id)
      .first<{ id: number; on_hand_quantity: number; allocated_quantity: number }>();
    expect(batch).toMatchObject({ on_hand_quantity: 5, allocated_quantity: 0 });
    const failure = await audit('inventory.auto_lock_failed', product.id);
    expect(failure.after._audit).toMatchObject({
      outcome: 'failed',
      causedByOperationId: failed.operationId,
    });
    expect(failure.after.allocatedQuantity).toBe(0);
    expect((await audit('inventory_batch.create', batch!.id)).after).toMatchObject({
      id: batch!.id,
      onHandQuantity: 5,
      allocatedQuantity: 0,
    });
    await repo.confirmOpeningBalance(opening.id, operation());
    await repo.confirmOpeningBalance(opening.id, operation());
    expect(
      await env.DB.prepare(
        'SELECT on_hand_quantity,allocated_quantity FROM inventory_batch WHERE id=?',
      )
        .bind(batch!.id)
        .first(),
    ).toMatchObject({ on_hand_quantity: 5, allocated_quantity: 5 });
    const totals = await env.DB.prepare(
      "SELECT (SELECT count(*) FROM inventory_batch WHERE product_id=?) AS batches,(SELECT count(*) FROM inventory_movement WHERE reference_type='initial_import' AND reference_id=?) AS movements,(SELECT count(*) FROM audit_log WHERE action='inventory.opening_balance_confirmed' AND entity_id=?) AS confirmations",
    )
      .bind(product.id, opening.id, opening.id)
      .first();
    expect(totals).toMatchObject({ batches: 1, movements: 1, confirmations: 1 });
    const completed = await audit('inventory.auto_lock_completed', product.id);
    expect(completed.after).toMatchObject({
      allocatedQuantity: 5,
      _audit: { causedByOperationId: failed.operationId, outcome: 'success' },
    });
    const movements = await env.DB.prepare(
      "SELECT id FROM inventory_movement WHERE reference_type='initial_import' AND reference_id=?",
    )
      .bind(opening.id)
      .all<{ id: number }>();
    expect(
      (await audit('inventory_movement.create', movements.results[0]!.id)).after,
    ).toMatchObject({ inventoryBatchId: batch!.id, referenceId: opening.id, quantity: 5 });
  });

  it('preserves merge migration and dedup identities and rejects same-count relation changes inside the batch', async () => {
    const root = await actor();
    const orgs = new OrganizationService(env.DB);
    const source = await orgs.create({
      ...context(),
      actor: root,
      type: 'university',
      name: `来源${crypto.randomUUID()}`,
    });
    const target = await orgs.create({
      ...context(),
      actor: root,
      type: 'university',
      name: `目标${crypto.randomUUID()}`,
    });
    const child = await orgs.create({
      ...context(),
      actor: root,
      type: 'university',
      name: `子级${crypto.randomUUID()}`,
      parentId: source.id,
    });
    await orgs.addAlias({ ...context(), actor: root, id: source.id, alias: '共同别名' });
    await orgs.addAlias({ ...context(), actor: root, id: target.id, alias: '共同别名' });
    await orgs.addAlias({ ...context(), actor: root, id: source.id, alias: '唯一别名' });
    const oldAliases = await env.DB.prepare(
      'SELECT id,alias FROM organization_alias WHERE organization_unit_id=? ORDER BY id',
    )
      .bind(source.id)
      .all<{ id: number; alias: string }>();
    const targetAlias = await env.DB.prepare(
      'SELECT id FROM organization_alias WHERE organization_unit_id=?',
    )
      .bind(target.id)
      .first<{ id: number }>();
    let preview = await orgs.mergePreview(source.id, target.id);
    const request = context();
    let injected = false;
    const raced = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!injected) {
          injected = true;
          await env.DB.prepare(
            "UPDATE organization_alias SET alias='新唯一别名',normalized_alias='新唯一别名' WHERE organization_unit_id=? AND alias='唯一别名'",
          )
            .bind(source.id)
            .run();
        }
        return env.DB.batch(statements);
      },
    } as unknown as D1Database;
    await expect(
      new OrganizationService(raced).merge({
        ...request,
        actor: root,
        sourceId: source.id,
        targetId: target.id,
        rowVersion: preview.sourceRowVersion,
        targetRowVersion: preview.targetRowVersion,
        previewHash: preview.previewHash,
        reason: '合并测试',
      }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await orgs.get(source.id)).archivedAt).toBeNull();
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id=?')
        .bind(request.requestId)
        .first(),
    ).toBeNull();
    const refreshed = await orgs.mergePreview(source.id, target.id);
    expect(refreshed.aliasCount).toBe(preview.aliasCount);
    expect(refreshed.previewHash).not.toBe(preview.previewHash);
    preview = refreshed;
    await orgs.merge({
      ...context(),
      actor: root,
      sourceId: source.id,
      targetId: target.id,
      rowVersion: preview.sourceRowVersion,
      targetRowVersion: preview.targetRowVersion,
      previewHash: preview.previewHash,
      reason: '合并测试',
    });
    const duplicate = oldAliases.results.find((row) => row.alias === '共同别名')!;
    const unique = oldAliases.results.find((row) => row.alias === '唯一别名')!;
    const removed = await audit('organization_alias.remove', duplicate.id);
    expect(removed.before.organizationUnitId).toBe(source.id);
    expect(removed.after).toMatchObject({ removed: true, mergedIntoAliasId: targetAlias!.id });
    const moved = await audit('organization_alias.move', unique.id);
    expect(moved.before.organizationUnitId).toBe(source.id);
    expect(moved.after).toMatchObject({
      id: unique.id,
      organizationUnitId: target.id,
      alias: '新唯一别名',
    });
    const childProof = await audit('organization_unit.move', child.id);
    expect(childProof.before).toMatchObject({ parentId: source.id, rowVersion: child.rowVersion });
    expect(childProof.after).toMatchObject({
      parentId: target.id,
      rowVersion: child.rowVersion + 1,
    });
    const mergeProof = await audit('organization.merge', target.id);
    expect(mergeProof.after.source).toMatchObject({
      id: source.id,
      archivedAt: now,
      rowVersion: source.rowVersion + 1,
    });
    expect(moved.after._audit.causedByOperationId).toBe(mergeProof.after._audit.operationId);
  });

  it('keeps exact opportunity relation identities, stage history and competitor changes in their business transaction', async () => {
    const root = await actor();
    const org = await new OrganizationService(env.DB).create({
      ...context(),
      actor: root,
      name: `关系机构${crypto.randomUUID()}`,
      type: 'university',
    });
    const contact = await new ContactService(env.DB).create({
      ...context(),
      actor: root,
      name: '关系联系人',
    });
    const product = await new ProductService(env.DB).create({
      ...context(),
      actor: root,
      brand: '关系品牌',
      model: crypto.randomUUID(),
      name: '关系产品',
    });
    const service = new OpportunityService(env.DB);
    let opportunity = await service.create({
      ...context(),
      actor: root,
      organizationUnitId: org.id,
      title: '关系审计商机',
    });
    const original = await audit('opportunity.create', opportunity.id);
    const history = await env.DB.prepare(
      'SELECT id FROM opportunity_stage_history WHERE opportunity_id=?',
    )
      .bind(opportunity.id)
      .first<{ id: number }>();
    expect(
      (await audit('opportunity_stage_history.create', history!.id)).after._audit
        .causedByOperationId,
    ).toBe(original.after._audit.operationId);
    opportunity = await service.replaceProducts({
      ...context(),
      actor: root,
      id: opportunity.id,
      rowVersion: opportunity.rowVersion,
      items: [
        { productId: product.id, quantity: 2, estimatedUnitPriceCents: 123, solutionRole: '核心' },
      ],
    });
    const line = await env.DB.prepare('SELECT id FROM opportunity_product WHERE opportunity_id=?')
      .bind(opportunity.id)
      .first<{ id: number }>();
    const proof = await audit('opportunity_product.create', line!.id);
    expect(proof.after).toMatchObject({
      id: line!.id,
      opportunityId: opportunity.id,
      productId: product.id,
      quantity: 2,
      estimatedUnitPriceCents: 123,
      solutionRole: '核心',
    });
    const failed = context();
    await expect(
      new OpportunityService(failingDb()).replaceProducts({
        ...failed,
        actor: root,
        id: opportunity.id,
        rowVersion: opportunity.rowVersion,
        items: [],
      }),
    ).rejects.toThrow();
    expect(
      await env.DB.prepare('SELECT id FROM opportunity_product WHERE id=?').bind(line!.id).first(),
    ).not.toBeNull();
    opportunity = await service.replaceProducts({
      ...context(),
      actor: root,
      id: opportunity.id,
      rowVersion: opportunity.rowVersion,
      items: [],
    });
    expect((await audit('opportunity_product.remove', line!.id)).before.quantity).toBe(2);
    opportunity = await service.replaceStakeholders({
      ...context(),
      actor: root,
      id: opportunity.id,
      rowVersion: opportunity.rowVersion,
      items: [{ contactId: contact.id, roles: ['user', 'decision_maker'], influenceLevel: 'high' }],
    });
    const relations = await env.DB.prepare(
      "SELECT entity_id,after_json FROM audit_log WHERE action='opportunity_stakeholder.create' AND json_extract(after_json,'$.opportunityId')=?",
    )
      .bind(opportunity.id)
      .all<{ entity_id: number | null; after_json: string }>();
    expect(relations.results).toHaveLength(2);
    expect(relations.results.every((row) => row.entity_id === null)).toBe(true);
    expect(relations.results.map((row) => JSON.parse(row.after_json).role).sort()).toEqual([
      'decision_maker',
      'user',
    ]);
    await service.addCompetitor({
      ...context(),
      actor: root,
      id: opportunity.id,
      competitorName: '  对手A  ',
      productText: '方案A',
      strengths: '优势A',
    });
    const competitor = await env.DB.prepare(
      'SELECT id FROM opportunity_competitor WHERE opportunity_id=?',
    )
      .bind(opportunity.id)
      .first<{ id: number }>();
    expect((await audit('opportunity_competitor.create', competitor!.id)).after).toMatchObject({
      id: competitor!.id,
      opportunityId: opportunity.id,
      competitorName: '对手A',
      strengths: '优势A',
    });
    await service.patchCompetitor({
      ...context(),
      actor: root,
      id: opportunity.id,
      competitorId: competitor!.id,
      productText: '方案B',
      weaknesses: '不足B',
    });
    const update = await audit('opportunity_competitor.update', competitor!.id);
    expect(update.before.productText).toBe('方案A');
    expect(update.after).toMatchObject({ productText: '方案B', weaknesses: '不足B' });
    await expect(
      new OpportunityService(failingDb()).deleteCompetitor({
        ...context(),
        actor: root,
        id: opportunity.id,
        competitorId: competitor!.id,
      }),
    ).rejects.toThrow();
    expect(
      await env.DB.prepare('SELECT id FROM opportunity_competitor WHERE id=?')
        .bind(competitor!.id)
        .first(),
    ).not.toBeNull();
    await service.deleteCompetitor({
      ...context(),
      actor: root,
      id: opportunity.id,
      competitorId: competitor!.id,
    });
    expect((await audit('opportunity_competitor.remove', competitor!.id)).before).toMatchObject({
      productText: '方案B',
      weaknesses: '不足B',
    });
  });

  it('audits only permitted notification changes, preserves no-ops, and rolls back state with evidence', async () => {
    const root = await actor();
    const other = await new AccountService(env.DB).create({
      ...context(),
      actor: root,
      username: `notify${crypto.randomUUID()}`,
      displayName: '通知接收人',
      temporaryPassword: 'AuditSecret123!',
      isAdmin: false,
    });
    const source = {
      accountId: root.id,
      requestId: crypto.randomUUID(),
      ipHash: null,
      createdAt: now,
    };
    const repo = new NotificationRepository(env.DB, source);
    const make = async (recipientAccountId: number, type: 'system' | 'task_due') => {
      const dedupKey = crypto.randomUUID();
      expect(
        await repo.create({
          recipientAccountId,
          type,
          title: '通知测试',
          message: '不复制通知正文到审计',
          entityType: 'system',
          entityId: null,
          dedupKey,
          remindAt: now,
          createdAt: now,
        }),
      ).toBe(true);
      const row = await env.DB.prepare('SELECT id FROM notification WHERE dedup_key = ?')
        .bind(dedupKey)
        .first<{ id: number }>();
      const proof = await audit('notification.create', row!.id);
      expect(proof.after).toMatchObject({
        id: row!.id,
        recipientAccountId,
        readAt: null,
        resolvedAt: null,
      });
      expect(proof.after.message).toBeUndefined();
      expect(
        await repo.create({
          recipientAccountId,
          type,
          title: '通知测试',
          message: '不复制通知正文到审计',
          entityType: 'system',
          entityId: null,
          dedupKey,
          remindAt: now,
          createdAt: now,
        }),
      ).toBe(false);
      return row!.id;
    };
    await env.DB.prepare(
      "INSERT INTO account_permission(account_id,module,can_view,updated_at,updated_by_account_id) VALUES (?,'work',1,?,?) ON CONFLICT(account_id,module) DO UPDATE SET can_view=1",
    )
      .bind(other.id, now, root.id)
      .run();
    const own = await make(other.id, 'system');
    const hidden = await make(other.id, 'task_due');
    const foreign = await make(root.id, 'system');
    await env.DB.prepare("DELETE FROM account_permission WHERE account_id = ? AND module = 'work'")
      .bind(other.id)
      .run();
    const changedSource = { ...source, accountId: other.id, requestId: crypto.randomUUID() };
    const recipient = new NotificationRepository(env.DB, changedSource);
    expect(
      await recipient.batchMarkRead(
        [own, own, ...Array.from({ length: 96 }, (_, index) => 900000 + index), hidden, foreign],
        other.id,
        false,
        now,
      ),
    ).toBe(1);
    expect(await recipient.batchMarkRead([own, hidden, foreign], other.id, false, now)).toBe(0);
    const rows = await env.DB.prepare(
      'SELECT entity_id,after_json FROM audit_log WHERE request_id = ?',
    )
      .bind(changedSource.requestId)
      .all<{ entity_id: number; after_json: string }>();
    expect(rows.results.map((r) => r.entity_id)).toEqual([own]);
    expect(JSON.parse(rows.results[0]!.after_json)._audit.actor).toEqual({
      kind: 'account',
      accountId: other.id,
    });
    const failedSource = { ...changedSource, requestId: crypto.randomUUID() };
    await expect(
      new NotificationRepository(failingDb(), failedSource).markUnread(own, other.id, false),
    ).rejects.toThrow();
    expect((await repo.findById(own))!.read_at).toBe(now);
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id = ?')
        .bind(failedSource.requestId)
        .first(),
    ).toBeNull();
    expect(await recipient.markUnread(own, other.id, false)).toBe(true);
    expect(await recipient.markUnread(own, other.id, false)).toBe(false);
    expect(await recipient.resolveById(own, now, '已处理')).toBe(true);
    expect(await recipient.resolveById(own, now, '重复')).toBe(false);
    expect((await audit('notification.resolve', own)).before).toMatchObject({ resolvedAt: null });
    expect((await audit('notification.resolve', own)).after).toMatchObject({ resolvedAt: now });
  });

  it('links manual cron actor, job phases and cleanup counts without storing runtime secrets', async () => {
    const root = await actor();
    const requestId = crypto.randomUUID();
    const runAt = '2026-10-16T02:17:53.000Z';
    await dispatchCronJobs(env, Date.parse(runAt), {
      accountId: root.id,
      requestId,
      ipHash: 'test-ip',
      createdAt: runAt,
    });
    const rows = await env.DB.prepare(
      'SELECT id,entity_id,action,after_json FROM audit_log WHERE request_id = ? ORDER BY id',
    )
      .bind(requestId)
      .all<{ id: number; entity_id: number; action: string; after_json: string }>();
    const trigger = rows.results.find((r) => r.action === 'cron.trigger')!;
    const triggerOperation = JSON.parse(trigger.after_json)._audit.operationId;
    const starts = rows.results.filter((r) => r.action === 'job_run.start');
    expect(starts).toHaveLength(7); // Includes the existing equipment maintenance reminder job.
    for (const start of starts) {
      const meta = JSON.parse(start.after_json)._audit;
      expect(meta.actor).toEqual({ kind: 'account', accountId: root.id });
      expect(meta.causedByOperationId).toBe(triggerOperation);
      const finish = rows.results.find(
        (r) => r.action === 'job_run.finish' && r.entity_id === start.entity_id,
      )!;
      const after = JSON.parse(finish.after_json);
      expect(after.id).toBe(start.entity_id);
      expect(after._audit).toMatchObject({
        jobRunId: start.entity_id,
        causedByOperationId: meta.operationId,
      });
      expect(after._audit.operationId).not.toBe(meta.operationId);
    }
    const cleanup = rows.results.filter((r) => r.action === 'maintenance.cleanup');
    expect(cleanup).toHaveLength(2);
    for (const item of cleanup) {
      const after = JSON.parse(item.after_json);
      expect(after.affectedCount).toBeTypeOf('number');
      expect(after._audit.jobRunId).toBe(item.entity_id);
      expect(after).not.toHaveProperty('token');
    }
    await dispatchCronJobs(env, Date.parse(runAt));
    expect(
      (await env.DB.prepare(
        "SELECT count(*) AS n FROM audit_log WHERE action = 'job_run.start' AND json_extract(after_json,'$.scheduledFor') = ?",
      )
        .bind(runAt)
        .first<{ n: number }>())!.n,
    ).toBe(starts.length);
  });

  it('keeps service creation, linked devices, automatic task and part evidence atomic', async () => {
    const root = await actor();
    const organization = await new OrganizationService(env.DB).create({
      ...context(),
      actor: root,
      name: `售后机构${crypto.randomUUID()}`,
      type: 'university',
    });
    const asset = await new AssetService(env.DB).create({
      ...context(),
      actor: root,
      sourceType: 'unknown',
      ownerOrganizationUnitId: organization.id,
      installedOrganizationUnitId: organization.id,
      brand: '审计品牌',
      model: crypto.randomUUID(),
    });
    const attempted = context();
    await expect(
      new ServiceCaseService(failingDb()).create({
        ...attempted,
        actor: root,
        assetIds: [asset.id],
        subject: '不可遗留售后',
      }),
    ).rejects.toThrow();
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id = ?')
        .bind(attempted.requestId)
        .first(),
    ).toBeNull();
    expect(
      await env.DB.prepare("SELECT id FROM task WHERE title = '售后：不可遗留售后'").first(),
    ).toBeNull();
    expect(
      await env.DB.prepare("SELECT id FROM service_case WHERE subject = '不可遗留售后'").first(),
    ).toBeNull();
    const service = new ServiceCaseService(env.DB);
    const created = await service.create({
      ...context(),
      actor: root,
      assetIds: [asset.id],
      subject: '售后证据',
      type: 'repair',
    });
    const proof = await audit('service_case.create', created.id);
    expect(proof.after).toMatchObject({ id: created.id, assetId: asset.id, status: 'new' });
    const task = await env.DB.prepare('SELECT id FROM task WHERE service_case_id = ?')
      .bind(created.id)
      .first<{ id: number }>();
    expect((await audit('task.create', task!.id)).after._audit.causedByOperationId).toBe(
      proof.after._audit.operationId,
    );
    const parts = await service.upsertPart({
      ...context(),
      actor: root,
      serviceCaseId: created.id,
      partName: '  测试配件  ',
      quantity: 2,
      unitPriceCents: 123,
    });
    const part = parts.items[0]!;
    expect((await audit('service_part.create', part.id)).after).toMatchObject({
      id: part.id,
      serviceCaseId: created.id,
      partName: '测试配件',
      quantity: 2,
      amountCents: 246,
    });
    const failedPart = context();
    await expect(
      new ServiceCaseService(failingDb()).upsertPart({
        ...failedPart,
        actor: root,
        serviceCaseId: created.id,
        partId: part.id,
        partName: '不能保存',
        quantity: 3,
        unitPriceCents: 123,
      }),
    ).rejects.toThrow();
    expect((await service.listParts(created.id)).items[0]!.amountCents).toBe(246);
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id = ?')
        .bind(failedPart.requestId)
        .first(),
    ).toBeNull();
    await service.deletePart({
      ...context(),
      actor: root,
      serviceCaseId: created.id,
      partId: part.id,
    });
    expect((await audit('service_part.delete', part.id)).before).toMatchObject({
      id: part.id,
      quantity: 2,
      amountCents: 246,
      serviceCaseId: created.id,
    });
    const otherAsset = await new AssetService(env.DB).create({
      ...context(),
      actor: root,
      sourceType: 'unknown',
      ownerOrganizationUnitId: organization.id,
      installedOrganizationUnitId: organization.id,
      brand: '审计品牌',
      model: crypto.randomUUID(),
      quantity: 3,
    });
    let current = await service.get(created.id);
    current = await service.putAssets({
      ...context(),
      actor: root,
      id: created.id,
      rowVersion: current.rowVersion,
      assetIds: [asset.id, otherAsset.id],
    });
    const relations = await env.DB.prepare(
      "SELECT before_json,after_json FROM audit_log WHERE action='service_case_asset.remove' AND json_extract(before_json,'$.serviceCaseId')=?",
    )
      .bind(created.id)
      .all<{ before_json: string; after_json: string }>();
    expect(relations.results.map((row) => JSON.parse(row.before_json).assetId)).toEqual([asset.id]);
    const actions = await service.createAction({
      ...context(),
      actor: root,
      serviceCaseId: created.id,
      rowVersion: current.rowVersion,
      actionAt: now,
      actionType: 'remote',
      description: ' 检查记录 ',
      result: '已检查',
      nextAction: '复查',
      createTask: { title: '售后处理后复查', dueAt: now },
    });
    const action = actions.items[0]!;
    const actionProof = await audit('service_action.create', action.id);
    expect(actionProof.after).toMatchObject({
      id: action.id,
      serviceCaseId: created.id,
      description: '检查记录',
      result: '已检查',
      nextAction: '复查',
      voidedAt: null,
    });
    const actionTask = await env.DB.prepare(
      "SELECT id FROM task WHERE service_case_id=? AND title='售后处理后复查'",
    )
      .bind(created.id)
      .first<{ id: number }>();
    expect((await audit('task.create', actionTask!.id)).after._audit.causedByOperationId).toBe(
      actionProof.after._audit.operationId,
    );
    current = await service.get(created.id);
    await service.voidAction({
      ...context(),
      actor: root,
      actionId: action.id,
      rowVersion: current.rowVersion,
      reason: '错误处理记录',
    });
    const voided = await audit('service_action.void', action.id);
    expect(voided.before.voidedAt).toBeNull();
    expect(voided.after).toMatchObject({ voidedAt: now, voidReason: '错误处理记录' });
    current = await service.get(created.id);
    current = await service.changeStatus({
      ...context(),
      actor: root,
      id: created.id,
      rowVersion: current.rowVersion,
      toStatus: 'in_progress',
    });
    current = await service.resolve({
      ...context(),
      actor: root,
      id: created.id,
      rowVersion: current.rowVersion,
      resolution: '已完成处理',
    });
    const failedClose = context();
    await expect(
      new ServiceCaseService(failingDb()).close({
        ...failedClose,
        actor: root,
        id: created.id,
        rowVersion: current.rowVersion,
        confirmedComplete: true,
      }),
    ).rejects.toThrow();
    expect((await service.get(created.id)).status).toBe('resolved');
    expect((await new AssetService(env.DB).get(asset.id, now)).lastServiceDate).toBeNull();
    await service.close({
      ...context(),
      actor: root,
      id: created.id,
      rowVersion: current.rowVersion,
      confirmedComplete: true,
    });
    const closeProof = await audit('service_case.close', created.id);
    for (const assetId of [asset.id, otherAsset.id]) {
      const summary = await audit('asset.service_summary', assetId);
      expect(summary.before.lastServiceDate).toBeNull();
      expect(summary.after).toMatchObject({ lastServiceDate: '2026-10-15' });
      expect(summary.after.rowVersion).toBe(summary.before.rowVersion + 1);
      expect(summary.after._audit.causedByOperationId).toBe(closeProof.after._audit.operationId);
      const history = await env.DB.prepare(
        "SELECT id FROM asset_history WHERE asset_id=? AND event_type='service_summary'",
      )
        .bind(assetId)
        .first<{ id: number }>();
      expect((await audit('asset_history.create', history!.id)).after.assetId).toBe(assetId);
    }
    const assets = new AssetService(env.DB);
    const beforeSplit = await assets.get(otherAsset.id, now);
    const failedSplit = context();
    await expect(
      new AssetService(failingDb()).split({
        ...failedSplit,
        actor: root,
        id: otherAsset.id,
        rowVersion: beforeSplit.rowVersion,
        quantities: [1, 2],
        reason: '拆分测试',
      }),
    ).rejects.toThrow();
    expect((await assets.get(otherAsset.id, now)).quantity).toBe(3);
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id=?')
        .bind(failedSplit.requestId)
        .first(),
    ).toBeNull();
    const split = await assets.split({
      ...context(),
      actor: root,
      id: otherAsset.id,
      rowVersion: beforeSplit.rowVersion,
      quantities: [1, 2],
      reason: '拆分测试',
    });
    expect(split.items.map((item) => item.quantity)).toEqual([1, 2]);
    const splitProof = await audit('asset.split', otherAsset.id);
    expect(splitProof.before.quantity).toBe(3);
    expect(splitProof.after.quantity).toBe(1);
    expect((await audit('asset.create', split.assetIds[1]!)).after._audit.causedByOperationId).toBe(
      splitProof.after._audit.operationId,
    );
    for (const assetId of split.assetIds) {
      const history = await env.DB.prepare(
        "SELECT id FROM asset_history WHERE asset_id=? AND event_type='correction'",
      )
        .bind(assetId)
        .first<{ id: number }>();
      expect(
        (await audit('asset_history.create', history!.id)).after._audit.causedByOperationId,
      ).toBe(splitProof.after._audit.operationId);
    }
  });
  it('distinguishes duplicate job slots from unexpected database failures', async () => {
    const jobs = new JobRunRepository(env.DB, {
      accountId: null,
      createdAt: now,
      requestId: crypto.randomUUID(),
      ipHash: null,
    });
    const name = `audit-test-${crypto.randomUUID()}`;
    expect(await jobs.tryStart(name, now, now)).toBeGreaterThan(0);
    expect(await jobs.tryStart(name, now, now)).toBeNull();
    const databaseError = new Error('D1_ERROR: no such table: job_run');
    const broken = {
      batch: async () => {
        throw databaseError;
      },
      prepare: () => ({
        bind: () => ({
          run: async () => {
            throw databaseError;
          },
        }),
      }),
    } as unknown as D1Database;
    await expect(
      new JobRunRepository(broken, {
        accountId: null,
        createdAt: now,
        requestId: crypto.randomUUID(),
        ipHash: null,
      }).tryStart(name, now, now),
    ).rejects.toBe(databaseError);
  });
  it('inserts final IDs and metadata, filters nested secrets and contact snapshots, hides metadata in list diffs', async () => {
    const account = await actor();
    const created = await new AccountService(env.DB).create({
      ...context(),
      actor: account,
      username: `a${crypto.randomUUID()}`,
      displayName: '新账号',
      temporaryPassword: 'NeverLogThis123!',
      isAdmin: false,
    });
    const record = await audit('account.create', created.id);
    expect(record.after).toMatchObject({
      rowVersion: 1,
      requiresCredentialChange: true,
      credentialChanged: true,
      _audit: {
        schemaVersion: 1,
        actor: { kind: 'account', accountId: account.id },
        primaryEntity: { entityType: 'account', entityId: created.id },
      },
    });
    const statement = auditStatement({
      accountId: account.id,
      action: 'test.clean',
      entityType: 'account',
      entityId: created.id,
      after: {
        name: '合法名称',
        phone: '13800000000',
        nested: {
          privateKey: 'private-value',
          contactSnapshot: '姓名 13800000000',
          email: 'secret@example.test',
          value: '安全内容',
        },
      },
      createdAt: now,
      ...context(),
    });
    await env.DB.prepare(statement.sql)
      .bind(...statement.params)
      .run();
    const clean = await audit('test.clean', created.id);
    expect(JSON.stringify(clean.after)).not.toMatch(
      /13800000000|private-value|secret@example|NeverLogThis/,
    );
    expect(clean.after.nested).toEqual({ value: '安全内容' });
    const listed = await new AuditService(env.DB).list({ action: 'test.clean', limit: 20 });
    expect(listed.items[0]?.diffs.some((diff) => diff.field.startsWith('_audit'))).toBe(false);
  });

  it('keeps topic mutation, version and audit atomic, including zero-hit guard and database failures', async () => {
    const account = await actor();
    const id = await new ResearchTopicService(env.DB).create({
      ...context(),
      actor: account,
      name: `方向${crypto.randomUUID()}`,
    });
    expect((await audit('research_topic.create', id)).after._audit.primaryEntity.entityId).toBe(id);
    await expect(
      new ResearchTopicService(failingDb()).patch({
        ...context(),
        actor: account,
        id,
        name: '不可保存',
        rowVersion: 1,
      }),
    ).rejects.toThrow();
    const row = await env.DB.prepare('SELECT name, row_version FROM research_topic WHERE id = ?')
      .bind(id)
      .first<{ name: string; row_version: number }>();
    expect(row!.row_version).toBe(1);
    expect(row!.name).not.toBe('不可保存');
    const guarded = guardedAuditStatement({
      accountId: account.id,
      action: 'test.guard',
      entityType: 'research_topic',
      entityId: id,
      before: { rowVersion: 999 },
      after: { rowVersion: 1000 },
      ...context(),
      createdAt: now,
      guards: [{ table: 'research_topic', id, expectedRowVersion: 999 }],
    });
    await expect(
      runGuardedBatch(env.DB, [
        env.DB.prepare('UPDATE research_topic SET name = ? WHERE id = ?').bind('必须回滚', id),
        env.DB.prepare(guarded.sql).bind(...guarded.params),
      ]),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect(
      (await env.DB.prepare('SELECT name FROM research_topic WHERE id = ?')
        .bind(id)
        .first<{ name: string }>())!.name,
    ).toBe(row!.name);
    expect(
      await env.DB.prepare(
        "SELECT id FROM audit_log WHERE action IN ('research_topic.update', 'test.guard') AND entity_id = ?",
      )
        .bind(id)
        .first(),
    ).toBeNull();
    await new ResearchTopicService(env.DB).patch({
      ...context(),
      actor: account,
      id,
      name: '已保存',
      rowVersion: 1,
    });
    expect(await audit('research_topic.update', id)).toMatchObject({
      before: { rowVersion: 1 },
      after: { name: '已保存', rowVersion: 2 },
    });
  });

  it('links only actually revoked sessions to the security operation and never stores credentials', async () => {
    const root = await actor();
    const created = await new AccountService(env.DB).create({
      ...context(),
      actor: root,
      username: `s${crypto.randomUUID()}`,
      temporaryPassword: 'SessionSecret123!',
      isAdmin: false,
    });
    const auth = new AuthService(env.DB);
    await auth.login({
      username: created.username,
      password: 'SessionSecret123!',
      now,
      requestId: crypto.randomUUID(),
      ip: '127.0.0.1',
      pepper: 'test',
    });
    const current = (await new AccountRepository(env.DB).findById(created.id))!;
    await new AccountService(env.DB).resetPassword({
      ...context(),
      actor: root,
      id: created.id,
      temporaryPassword: 'NewSecret123!',
      rowVersion: current.row_version,
    });
    const reset = await audit('account.reset_password', created.id);
    const revoked = await env.DB.prepare(
      "SELECT a.after_json FROM audit_log a JOIN session s ON a.entity_type = 'session' AND a.entity_id = s.id WHERE a.action = 'session.revoke' AND s.account_id = ?",
    )
      .bind(created.id)
      .all<{ after_json: string }>();
    expect(revoked.results).toHaveLength(1);
    expect(JSON.parse(revoked.results[0]!.after_json)._audit.causedByOperationId).toBe(
      reset.after._audit.operationId,
    );
    expect(revoked.results[0]!.after_json).not.toMatch(
      /SessionSecret|NewSecret|token_hash|password_hash/,
    );
  });

  it('stores stable SHA-256 digests without serializing sensitive input to audit', async () => {
    const first = await auditInputDigest({ z: [2, { value: true }], phone: '13800000000' });
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(first).toBe(await auditInputDigest({ phone: '13800000000', z: [2, { value: true }] }));
    expect(first).not.toBe(
      await auditInputDigest({ phone: '13900000000', z: [2, { value: true }] }),
    );
    await expect(auditInputDigest({ invalid: Number.NaN })).rejects.toThrow();
  });

  it('records actual supplier relation identities and rolls back product and relation changes together', async () => {
    const root = await actor();
    const suppliers = new SupplierService(env.DB);
    const first = await suppliers.create({
      ...context(),
      actor: root,
      data: { name: `供应甲${crypto.randomUUID()}`, countryRegion: 'CN', defaultCurrency: 'CNY' },
    });
    const second = await suppliers.create({
      ...context(),
      actor: root,
      data: { name: `供应乙${crypto.randomUUID()}`, countryRegion: 'CN', defaultCurrency: 'CNY' },
    });
    const product = await new ProductService(env.DB).create({
      ...context(),
      actor: root,
      brand: crypto.randomUUID(),
      model: crypto.randomUUID(),
      name: '仪器',
      description: '  描述  ',
      inventoryMode: 'batch',
      unit: '台',
      createsCustomerAsset: false,
      suppliers: [{ supplierId: first.id, isDefault: true, remark: '  关系说明  ' }],
    });
    expect((await audit('product.create', product.id)).after).toMatchObject({
      description: '描述',
      inventoryMode: 'batch',
      unit: '台',
      createsCustomerAsset: false,
      rowVersion: 1,
    });
    const firstLink = product.suppliers[0]!;
    expect((await audit('product_supplier.create', firstLink.id)).after).toMatchObject({
      id: firstLink.id,
      productId: product.id,
      supplierId: first.id,
      isDefault: 1,
      remark: '关系说明',
    });
    const failureContext = context();
    await expect(
      new ProductService(failingDb()).patch({
        ...failureContext,
        actor: root,
        id: product.id,
        rowVersion: product.rowVersion,
        description: '不能保存',
        suppliers: [{ supplierId: second.id, isDefault: true }],
      }),
    ).rejects.toThrow();
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id = ?')
        .bind(failureContext.requestId)
        .first(),
    ).toBeNull();
    expect((await new ProductService(env.DB).get(product.id)).suppliers.map((s) => s.id)).toEqual([
      firstLink.id,
    ]);
    const changed = await new ProductService(env.DB).patch({
      ...context(),
      actor: root,
      id: product.id,
      rowVersion: product.rowVersion,
      suppliers: [{ supplierId: second.id, isDefault: true }],
    });
    expect((await audit('product_supplier.remove', firstLink.id)).before).toMatchObject({
      id: firstLink.id,
      productId: product.id,
      supplierId: first.id,
    });
    const secondLink = changed.suppliers[0]!;
    expect((await audit('product_supplier.create', secondLink.id)).after.id).toBe(secondLink.id);
    const newLinks = await suppliers.setProductSuppliers({
      ...context(),
      actor: root,
      productId: product.id,
      data: {
        suppliers: [
          {
            supplierId: second.id,
            isDefault: true,
            supplierProductCode: 'CODE-01',
            remark: '保留说明',
          },
        ],
      },
    });
    expect((await audit('product_supplier.remove', secondLink.id)).before.id).toBe(secondLink.id);
    expect(
      (await audit('product_supplier.create', newLinks[0]!.id)).after.supplierProductCode,
    ).toBe('CODE-01');
    const current = await new ProductService(env.DB).get(product.id);
    const legacy = await new ProductService(env.DB).patch({
      ...context(),
      actor: root,
      id: product.id,
      rowVersion: current.rowVersion,
      supplierId: second.id,
    });
    expect(legacy.suppliers[0]).toMatchObject({
      id: newLinks[0]!.id,
      remark: '保留说明',
      supplierProductCode: 'CODE-01',
      isDefault: true,
    });
  });

  it('refuses a stale product batch after another supplier entry changed the same product', async () => {
    const root = await actor();
    const product = await new ProductService(env.DB).create({
      ...context(),
      actor: root,
      brand: crypto.randomUUID(),
      model: crypto.randomUUID(),
    });
    let injected = false;
    const db = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!injected) {
          injected = true;
          await new SupplierService(env.DB).setProductSuppliers({
            ...context(),
            actor: root,
            productId: product.id,
            data: { suppliers: [] },
          });
        }
        return env.DB.batch(statements);
      },
    } as unknown as D1Database;
    const attempt = context();
    await expect(
      new ProductService(db).patch({
        ...attempt,
        actor: root,
        id: product.id,
        rowVersion: product.rowVersion,
        description: '过期编辑',
      }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id = ?')
        .bind(attempt.requestId)
        .first(),
    ).toBeNull();
    expect((await new ProductService(env.DB).get(product.id)).description).toBeNull();
  });

  it('commits activity, automatic task and derived contact dates together, with real IDs and parent operation', async () => {
    const root = await actor();
    const organization = await new OrganizationService(env.DB).create({
      ...context(),
      actor: root,
      name: `审计机构${crypto.randomUUID()}`,
      type: 'university',
    });
    const contact = await new ContactService(env.DB).create({
      ...context(),
      actor: root,
      name: '测试联系人',
      affiliation: { organizationUnitId: organization.id },
      phone: '13800002222',
    });
    const failed = context();
    await expect(
      new ActivityService(failingDb()).createActivity({
        ...failed,
        actor: root,
        contactId: contact.id,
        organizationUnitId: organization.id,
        subject: '整体回滚',
        createTask: { title: '不能遗留的待办' },
      }),
    ).rejects.toThrow();
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id = ?')
        .bind(failed.requestId)
        .first(),
    ).toBeNull();
    expect(
      await env.DB.prepare("SELECT id FROM task WHERE title = '不能遗留的待办'").first(),
    ).toBeNull();
    expect(
      await env.DB.prepare("SELECT id FROM activity WHERE subject = '整体回滚'").first(),
    ).toBeNull();
    const activity = await new ActivityService(env.DB).createActivity({
      ...context(),
      actor: root,
      contactId: contact.id,
      organizationUnitId: organization.id,
      subject: '安全联动',
      createTask: { title: '配套待办' },
    });
    const primary = await audit('activity.create', activity.id);
    const task = await env.DB.prepare('SELECT id FROM task WHERE source_activity_id = ?')
      .bind(activity.id)
      .first<{ id: number }>();
    expect(task).not.toBeNull();
    expect((await audit('task.create', task!.id)).after).toMatchObject({
      sourceActivityId: activity.id,
      title: '配套待办',
      _audit: { causedByOperationId: primary.after._audit.operationId },
    });
    const summary = await audit('contact.activity_summary', contact.id);
    expect(summary).toMatchObject({
      before: { lastContactAt: null },
      after: {
        lastContactAt: now,
        _audit: { causedByOperationId: primary.after._audit.operationId },
      },
    });
    expect((await new ContactService(env.DB).get(contact.id)).lastContactAt).toBe(now);
  });

  it('rolls back contract number allocation together with the failed contract and audit', async () => {
    const root = await actor();
    const before = await env.DB.prepare(
      "SELECT last_seq FROM business_number_counter WHERE document_type = 'contract' AND business_date = '2026-10-15'",
    ).first();
    const attempted = context();
    await expect(
      new ContractService(failingDb()).create({
        ...attempted,
        actor: root,
        title: '不能遗留的合同',
        amountCents: 100,
      }),
    ).rejects.toThrow();
    expect(
      await env.DB.prepare(
        "SELECT last_seq FROM business_number_counter WHERE document_type = 'contract' AND business_date = '2026-10-15'",
      ).first(),
    ).toEqual(before);
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id = ?')
        .bind(attempted.requestId)
        .first(),
    ).toBeNull();
    expect(
      await env.DB.prepare("SELECT id FROM contract WHERE title = '不能遗留的合同'").first(),
    ).toBeNull();
  });

  it('records the receipt ID, preserves saved completion notes, and rejects settlement changes within the completion batch', async () => {
    const root = await actor();
    const contracts = new ContractService(env.DB);
    const created = await contracts.create({
      ...context(),
      actor: root,
      title: '原子完成合同',
      amountCents: 100,
    });
    const signed = await contracts.sign({
      ...context(),
      actor: root,
      id: created.id,
      rowVersion: created.rowVersion,
      signDate: '2026-10-15',
    });
    const performing = await contracts.startPerformance({
      ...context(),
      actor: root,
      id: created.id,
      rowVersion: signed.rowVersion,
    });
    const noted = await contracts.patch({
      ...context(),
      actor: root,
      id: created.id,
      rowVersion: performing.rowVersion,
      completionNote: '原说明应保留',
    });
    const payments = new PaymentService(env.DB);
    const { items: installments } = await payments.listInstallments(created.id, now);
    const receipt = await payments.registerReceipt({
      ...context(),
      actor: root,
      installmentId: installments[0]!.id,
      amountCents: 100,
      receivedDate: '2026-10-15',
      method: 'bank_transfer',
      idempotencyKey: crypto.randomUUID(),
    });
    expect((await audit('payment_receipt.create', receipt.id)).after).toMatchObject({
      id: receipt.id,
      paymentInstallmentId: installments[0]!.id,
      contractId: created.id,
      amountCents: 100,
    });
    let injected = false;
    const db = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!injected) {
          injected = true;
          await env.DB.prepare(
            'UPDATE payment_receipt SET voided_at = ?, voided_by_account_id = ?, void_reason = ? WHERE id = ?',
          )
            .bind(now, root.id, '并发故障模拟', receipt.id)
            .run();
        }
        return env.DB.batch(statements);
      },
    } as unknown as D1Database;
    const attempt = context();
    await expect(
      new ContractService(db).complete({
        ...attempt,
        actor: root,
        id: created.id,
        rowVersion: noted.rowVersion,
      }),
    ).rejects.toMatchObject({ code: 'STALE_WRITE' });
    expect((await contracts.get(created.id)).status).toBe('performing');
    expect(
      await env.DB.prepare('SELECT id FROM audit_log WHERE request_id = ?')
        .bind(attempt.requestId)
        .first(),
    ).toBeNull();
    await env.DB.prepare(
      'UPDATE payment_receipt SET voided_at = NULL, voided_by_account_id = NULL, void_reason = NULL WHERE id = ?',
    )
      .bind(receipt.id)
      .run();
    const completed = await contracts.complete({
      ...context(),
      actor: root,
      id: created.id,
      rowVersion: noted.rowVersion,
    });
    expect(completed.completionNote).toBe('原说明应保留');
    const proof = await audit('contract.complete', created.id);
    expect(proof.before).toMatchObject({
      status: 'performing',
      rowVersion: noted.rowVersion,
      completionNote: '原说明应保留',
    });
    expect(proof.after).toMatchObject({
      status: 'completed',
      rowVersion: noted.rowVersion + 1,
      completionNote: '原说明应保留',
    });
    // 合同完成后，到款纠错必须先撤完成（与操作记录撤回一致），再冲正到款。
    const completionAudit = await env.DB.prepare(
      "SELECT id FROM audit_log WHERE action='contract.complete' AND entity_id=? ORDER BY id DESC LIMIT 1",
    )
      .bind(created.id)
      .first<{ id: number }>();
    await new ContractUndoService(env.DB).execute(completionAudit!.id, {
      ...context(),
      actor: root,
      rowVersion: completed.rowVersion,
      reason: '撤回完成以修正到款证据',
      idempotencyKey: crypto.randomUUID(),
    });
    const reversal = await payments.reverseReceipt({
      ...context(),
      actor: root,
      receiptId: receipt.id,
      receivedDate: '2026-10-15',
      reason: '测试冲正证据',
    });
    expect((await audit('payment_receipt.reverse', reversal.id)).after).toMatchObject({
      id: reversal.id,
      reversalOfReceiptId: receipt.id,
      amountCents: 100,
    });
  });
});
