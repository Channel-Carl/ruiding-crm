import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { RELATION_ENTITY_TYPES, relationQuerySchema } from '@ruiding/shared';
import { RelationsService } from '../../api/src/modules/relations/relations.service';
import { RelationsRepository } from '../../api/src/db/repositories/relations.repository';
import { app } from '../../api/src/app';

const NOW = '2026-10-15T00:00:00.000Z';
const admin = { id: 9300, isAdmin: 1 };
const viewer = { id: 9301, isAdmin: 0 };
const paymentViewer = { id: 9302, isAdmin: 0 };
const service = () => new RelationsService(env.DB);
const query = (type: string, id: string | number, history = false, scope = 'chain', page = 1) =>
  relationQuerySchema.parse({ type, id: String(id), history: String(history), scope, page });
async function run(sql: string, ...args: (string | number | null)[]) {
  await env.DB.prepare(sql)
    .bind(...args)
    .run();
}

beforeAll(async () => {
  for (const actor of [admin, viewer, paymentViewer])
    await run(
      `INSERT INTO account
    (id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
    VALUES (?,?,?,'pbkdf2-sha256',1000,'test-salt','test-hash','联查测试人员',?,1,0,?,?,?)`,
      actor.id,
      `relations-${actor.id}`,
      `relations-${actor.id}`,
      actor.isAdmin,
      NOW,
      NOW,
      NOW,
    );
  for (const id of [1, 2, 3])
    await run(
      `INSERT INTO organization_unit (id,type,name,normalized_name,created_at,updated_at) VALUES (?,'university',?,?,?,?)`,
      id,
      `联查机构${id}`,
      `联查机构${id}`,
      NOW,
      NOW,
    );
  await run(
    `INSERT INTO contact (id,name,created_at,updated_at) VALUES (1,'联查老师',?,?)`,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO contact_affiliation (contact_id,organization_unit_id,is_primary,start_date,end_date,created_at,updated_at) VALUES (1,1,1,'2026-01-01',NULL,?,?),(1,3,0,'2024-01-01','2025-01-01',?,?)`,
    NOW,
    NOW,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO product (id,brand,brand_normalized,model,model_normalized,name,category,inventory_mode,created_at,updated_at) VALUES (1,'TEST','test','R1','r1','联查产品','测试','batch',?,?)`,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO supplier (id,name,normalized_name,created_at,updated_at) VALUES (1,'联查供应商','联查供应商',?,?)`,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO contract (id,contract_no,title,status,amount_cents,owner_account_id,created_by_account_id,sign_date,created_at,updated_at) VALUES (1,'RD261015001','联查合同','performing',10000,9300,9300,'2026-10-15',?,?),(2,'RD261015002','同品但未发货的合同','completed',10000,9300,9300,'2026-10-15',?,?)`,
    NOW,
    NOW,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO contract_party (contract_id,organization_unit_id,role,name_snapshot,created_at,updated_at) VALUES (1,1,'buyer','买方快照',?,?),(1,2,'end_user','使用方快照',?,?)`,
    NOW,
    NOW,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO contract_item (id,contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at) VALUES (1,1,1,1,'TEST','R1','明细',3,100,300,?,?),(2,2,1,1,'TEST','R1','同品明细',1,100,100,?,?)`,
    NOW,
    NOW,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO purchase_order (id,order_no,supplier_id,status,owner_account_id,created_at,updated_at) VALUES (1,'PO-REL-1',1,'ordered',9300,?,?)`,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO purchase_order_item (id,purchase_order_id,product_id,ordered_quantity,unit_price_cents,total_price_cents,created_at,updated_at) VALUES (1,1,1,10,100,1000,?,?)`,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO goods_receipt (id,receipt_no,purchase_order_id,receipt_date,status,received_by_account_id,created_at,updated_at) VALUES (1,'GR-REL-1',1,'2026-10-15','confirmed',9300,?,?),(2,'GR-REL-2',1,'2026-10-15','confirmed',9300,?,?)`,
    NOW,
    NOW,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO goods_receipt_item (id,goods_receipt_id,purchase_order_item_id,quantity,inventory_mode,created_at,updated_at) VALUES (1,1,1,5,'batch',?,?),(2,2,1,5,'batch',?,?)`,
    NOW,
    NOW,
    NOW,
    NOW,
  );
  for (const id of [1, 2])
    await run(
      `INSERT INTO inventory_batch (id,batch_no,product_id,supplier_id,receipt_item_id,on_hand_quantity,allocated_quantity,inbound_date,created_at,updated_at) VALUES (?,?,1,1,1,4,0,'2026-10-15',?,?)`,
      id,
      `B-REL-${id}`,
      NOW,
      NOW,
    );
  await run(
    `INSERT INTO delivery_order (id,delivery_no,contract_id,status,shipped_date,created_at,updated_at) VALUES (1,'DO-REL-1',1,'shipped','2026-10-15',?,?)`,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO delivery_item (id,delivery_order_id,contract_item_id,inventory_batch_id,quantity,created_at,updated_at) VALUES (1,1,1,1,3,?,?)`,
    NOW,
    NOW,
  );
  for (const [batchId, receiptId, quantity] of [
    [1, 1, 5],
    [1, 2, 5],
    [2, 1, 5],
  ])
    await run(
      `INSERT INTO inventory_movement (movement_type,inventory_batch_id,quantity,from_custody_status,to_custody_status,reference_type,reference_id,created_by_account_id,created_at) VALUES ('receipt',?,?,'supplier','company','goods_receipt',?,9300,?)`,
      batchId!,
      quantity!,
      receiptId!,
      NOW,
    );
  for (const batchId of [1, 2])
    await run(
      `INSERT INTO inventory_movement (movement_type,inventory_batch_id,quantity,from_custody_status,to_custody_status,reference_type,reference_id,created_by_account_id,created_at) VALUES ('issue',?,1,'company','customer','delivery_order',1,9300,?)`,
      batchId,
      NOW,
    );
  await run(
    `INSERT INTO supply_allocation (contract_item_id,allocation_source_type,inventory_batch_id,allocated_quantity,status,created_at,updated_at) VALUES (1,'on_hand_batch',1,1,'released',?,?)`,
    NOW,
    NOW,
  );
  await run(
    `INSERT INTO payment_installment (id,contract_id,seq_no,name,due_date,amount_cents,created_at,updated_at) VALUES (1,1,1,'首款','2026-10-15',10000,?,?)`,
    NOW,
    NOW,
  );
});

describe('全局联查', () => {
  it('all registered entity and reverse-relation queries compile against current migrations', async () => {
    const repo = new RelationsRepository(env.DB, {
      types: new Set(RELATION_ENTITY_TYPES),
      actorId: admin.id,
      buyer: true,
      notifications: ['system'],
    });
    for (const type of RELATION_ENTITY_TYPES) {
      const id = type === 'monthly_profit' ? '2026-10' : '1';
      await repo.nodes(type, [id], true);
      await repo.neighbors(type, id, false, 1, 20);
    }
  });
  it('expands the main supply chain and both actual FIFO batches without pulling unrelated same-product contracts', async () => {
    const graph = await service().graph(query('contract', 1), admin);
    const keys = graph.nodes.map((n) => n.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'purchase_order:1',
        'goods_receipt:1',
        'goods_receipt:2',
        'inventory_batch:1',
        'inventory_batch:2',
        'delivery_order:1',
        'supplier:1',
        'product:1',
        'payment_installment:1',
      ]),
    );
    expect(keys).not.toContain('contract:2');
    expect(graph.edges.filter((e) => e.label === '实际出库')).toHaveLength(2);
    expect(graph.edges.some((e) => e.label === '已释放占用')).toBe(false);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('shows historical relations only when requested and preserves completed business records', async () => {
    const current = await service().graph(query('contact', 1), admin);
    expect(current.nodes.some((n) => n.key === 'organization_unit:3')).toBe(false);
    const history = await service().graph(query('contact', 1, true), admin);
    expect(history.edges.some((e) => e.history && e.target === 'organization_unit:3')).toBe(true);
    expect((await service().graph(query('contract', 2), admin)).nodes[0]?.history).toBe(false);
    expect(
      (await service().graph(query('contract', 1, true), admin)).edges.some(
        (e) => e.label === '已释放占用',
      ),
    ).toBe(true);
  });
  it('filters module access and buyer relationships on the server, including graph counts', async () => {
    await run(
      `INSERT INTO account_permission (account_id,module,can_view,can_edit,can_archive,can_view_contract_buyer,updated_at,updated_by_account_id) VALUES (9301,'contract',1,0,0,0,?,9300),(9301,'customer_map',1,0,0,0,?,9300)`,
      NOW,
      NOW,
    );
    const graph = await service().graph(query('contract', 1), viewer);
    expect(
      graph.nodes.some(
        (n) =>
          n.type === 'purchase_order' ||
          n.type === 'inventory_batch' ||
          n.type === 'delivery_order' ||
          n.type === 'payment_installment',
      ),
    ).toBe(false);
    expect(graph.edges.some((e) => e.label === '买方')).toBe(false);
    expect(graph.edges.some((e) => e.label === '实际使用方')).toBe(true);
    expect(JSON.stringify(graph)).not.toContain('10000');
    await expect(service().graph(query('supplier', 1), viewer)).rejects.toThrow('没有查看');
  });
  it('paginates high-degree relations without silently dropping the remaining records', async () => {
    for (let id = 10; id < 37; id++)
      await run(
        `INSERT INTO contract_item (id,contract_id,seq_no,product_id,brand_snapshot,model_snapshot,description,quantity,unit_price_cents,amount_cents,created_at,updated_at) VALUES (?,2,?,1,'TEST','R1','分页明细',1,100,100,?,?)`,
        id,
        id,
        NOW,
        NOW,
      );
    const first = await service().graph(query('product', 1, false, 'neighbors', 1), admin);
    expect(first.more.some((m) => m.key === 'product:1' && m.page === 2)).toBe(true);
    const second = await service().graph(query('product', 1, false, 'neighbors', 2), admin);
    const firstKeys = new Set(first.edges.map((e) => e.key));
    expect(second.edges.every((e) => !firstKeys.has(e.key))).toBe(true);
    expect(second.edges.length).toBeGreaterThan(0);
  });
  it('rejects forged entity types/identifiers and requires login', async () => {
    expect(relationQuerySchema.safeParse({ type: 'account', id: '1' }).success).toBe(false);
    expect(relationQuerySchema.safeParse({ type: 'contract', id: '1 OR 1=1' }).success).toBe(false);
    expect(relationQuerySchema.safeParse({ type: 'monthly_profit', id: '2026-99' }).success).toBe(
      false,
    );
    const response = await app.request(
      'https://localhost/api/v1/relations?type=contract&id=1',
      {},
      env,
    );
    expect(response.status).toBe(401);
  });
  it('allows the payment-only contract view without exposing other contract relationships', async () => {
    await run(
      `INSERT INTO account_permission (account_id,module,can_view,can_edit,can_archive,updated_at,updated_by_account_id) VALUES (9302,'payment',1,0,0,?,9300)`,
      NOW,
    );
    const graph = await service().graph(query('contract', 1), paymentViewer);
    expect(graph.nodes.map((n) => n.key).sort()).toEqual(['contract:1', 'payment_installment:1']);
    expect(graph.edges).toHaveLength(1);
  });
  it('follows all assets of a multi-device service case, including different contracts', async () => {
    for (const id of [1, 2])
      await run(
        `INSERT INTO asset (id,source_type,contract_item_id,product_id,brand,brand_normalized,model,model_normalized,owner_organization_unit_id,installed_organization_unit_id,created_at,updated_at) VALUES (?,'our_contract',?,1,'TEST','test','R1','r1',2,2,?,?)`,
        id,
        id,
        NOW,
        NOW,
      );
    await run(
      `INSERT INTO service_case (id,case_no,asset_id,type,subject,problem_description,owner_account_id,reported_at,created_at,updated_at) VALUES (1,'SV261015001',1,'repair','多设备售后','测试',9300,?,?,?)`,
      NOW,
      NOW,
      NOW,
    );
    await run(
      `INSERT INTO service_case_asset (service_case_id,asset_id,seq_no,created_at) VALUES (1,1,1,?),(1,2,2,?)`,
      NOW,
      NOW,
    );
    const graph = await service().graph(query('service_case', 1), admin);
    expect(graph.nodes.map((n) => n.key)).toEqual(
      expect.arrayContaining(['asset:1', 'asset:2', 'contract:1', 'contract:2']),
    );
  });
  it('keeps notifications private and follows current module permissions', async () => {
    await run(
      `INSERT INTO notification (recipient_account_id,type,title,message,entity_type,entity_id,dedup_key,remind_at,created_at) VALUES (9300,'system','私人系统提醒','测试','system',NULL,'relations-admin',?,?),(9301,'warranty_expiry','设备提醒','测试','asset',1,'relations-viewer',?,?)`,
      NOW,
      NOW,
      NOW,
      NOW,
    );
    await expect(service().graph(query('notification', 1), viewer)).rejects.toThrow(
      '不存在或不可见',
    );
    await expect(service().graph(query('notification', 2), viewer)).rejects.toThrow(
      '不存在或不可见',
    );
  });
  it('keeps the issue movements of a reversed delivery in history rather than current stock relations', async () => {
    await run("UPDATE delivery_order SET status = 'reversed' WHERE id = 1");
    try {
      const current = await service().graph(query('inventory_batch', 1), admin);
      expect(current.nodes.some((node) => node.key === 'delivery_order:1')).toBe(false);
      expect(
        current.nodes.some(
          (node) => node.type === 'inventory_movement' && node.label.includes('issue'),
        ),
      ).toBe(false);
      const history = await service().graph(query('inventory_batch', 1, true), admin);
      expect(history.nodes.some((node) => node.key === 'delivery_order:1' && node.history)).toBe(
        true,
      );
      expect(
        history.nodes.some(
          (node) =>
            node.type === 'inventory_movement' && node.history && node.label.includes('issue'),
        ),
      ).toBe(true);
    } finally {
      await run("UPDATE delivery_order SET status = 'shipped' WHERE id = 1");
    }
  });
});
