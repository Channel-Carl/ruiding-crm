import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  RELATION_ENTITY_TYPES,
  type RelationEntityType,
  type RelationGraph,
  type RelationQuery,
} from '@ruiding/shared';
import {
  RelationsRepository,
  type NeighborRow,
  type RelationAccess,
} from '../../api/src/db/repositories/relations.repository';
import { RelationsService } from '../../api/src/modules/relations/relations.service';
import { ENTITIES, LINKS } from '../../api/src/modules/relations/relation-definitions';

const NOW = '2026-10-22T00:00:00.000Z';
const admin = { id: 9800, isAdmin: 1 };
const access: RelationAccess = {
  types: new Set(RELATION_ENTITY_TYPES),
  actorId: admin.id,
  buyer: true,
  notifications: ['system', 'task_due'],
};
const query = (id: number, history = false, page = 1): RelationQuery => ({
  type: 'task',
  id: String(id),
  history,
  scope: 'chain',
  page,
});

beforeAll(async () => {
  await env.DB.prepare(
    `INSERT INTO account
    (id,username,username_normalized,password_algorithm,password_iterations,password_salt,password_hash,display_name,is_admin,is_active,must_change_password,password_changed_at,created_at,updated_at)
    VALUES (9800,'batch-relations','batch-relations','pbkdf2-sha256',1000,'salt','hash','批量联查测试',1,1,0,?,?,?)`,
  )
    .bind(NOW, NOW, NOW)
    .run();
  await env.DB.prepare(
    `INSERT INTO organization_unit
    (id,type,name,normalized_name,created_at,updated_at) VALUES (9800,'university','测试机构','测试机构',?,?)`,
  )
    .bind(NOW, NOW)
    .run();
  await env.DB.prepare(
    `INSERT INTO contact (id,name,created_at,updated_at) VALUES (9800,'测试联系人',?,?)`,
  )
    .bind(NOW, NOW)
    .run();
  const tasks: Array<{ id: number; parent: number | null }> = [{ id: 10000, parent: null }];
  for (let index = 1; index <= 30; index++) {
    tasks.push({ id: 10000 + index, parent: 10000 });
    for (let child = 1; child <= 6; child++)
      tasks.push({ id: 11000 + index * 10 + child, parent: 10000 + index });
  }
  for (let index = 0; index < 12; index++)
    tasks.push({ id: 30000 + index, parent: index === 0 ? null : 29999 + index });
  tasks.push({ id: 40000, parent: null });
  for (let index = 1; index <= 20; index++) tasks.push({ id: 40000 + index, parent: 40000 });
  for (let start = 0; start < tasks.length; start += 50)
    await env.DB.batch(
      tasks.slice(start, start + 50).map(({ id, parent }) =>
        env.DB.prepare(
          `INSERT INTO task
        (id,title,assignee_account_id,due_at,parent_task_id,organization_unit_id,contact_id,created_by_account_id,created_at,updated_at,archived_at)
        VALUES (?,'测试待办',9800,?,?,?, ?,9800,?,?,?)`,
        ).bind(
          id,
          NOW,
          parent,
          id === 10000 ? 9800 : null,
          id === 10000 ? 9800 : null,
          NOW,
          NOW,
          id === 10030 ? NOW : null,
        ),
      ),
    );
  for (let start = 0; start < tasks.length; start += 50)
    await env.DB.batch(
      tasks.slice(start, start + 50).map(({ id, parent }) =>
        env.DB.prepare(
          `INSERT INTO opportunity
          (id,title,organization_unit_id,owner_account_id,previous_opportunity_id,win_probability,source,created_at,updated_at,archived_at)
          VALUES (?,'测试商机',9800,9800,?,10,'other',?,?,?)`,
        ).bind(id, parent, NOW, NOW, id === 10030 ? NOW : null),
      ),
    );
  for (let index = 0; index < 12; index++)
    await env.DB.prepare(
      `INSERT INTO audit_log
      (account_id,action,entity_type,entity_id,request_id,created_at)
      VALUES (9800,'task.updated','task',10000,?,?)`,
    )
      .bind(`batch-audit-${index}`, NOW)
      .run();
  await env.DB.prepare(
    `INSERT INTO contract
    (id,contract_no,title,status,sign_date,amount_cents,owner_account_id,created_by_account_id,created_at,updated_at)
    VALUES (9800,'RD261022001','月份联查测试','signed','2026-10-22',100,9800,9800,?,?)`,
  )
    .bind(NOW, NOW)
    .run();
});

/** Unbatched reference: preserve the old registry order, then slice once across all relations. */
async function referenceNeighbors(
  type: RelationEntityType,
  id: string,
  history: boolean,
  page: number,
  limit: number,
  permissions = access,
  rootHistorical = false,
) {
  const visible = (entityType: RelationEntityType) => ({
    sql: `SELECT * FROM (${ENTITIES[entityType].sql}) n WHERE
      (n.recipient_id IS NULL OR n.recipient_id = ?)
      ${entityType === 'notification' ? `AND n.status IN (${permissions.notifications.map(() => '?').join(',')})` : ''}`,
    params: [
      permissions.actorId,
      ...(entityType === 'notification' ? permissions.notifications : []),
    ],
  });
  const rows: NeighborRow[] = [];
  for (const [index, link] of LINKS.entries()) {
    if (
      (link.source !== type && link.target !== type) ||
      !permissions.types.has(link.source) ||
      !permissions.types.has(link.target) ||
      (link.buyer && !permissions.buyer) ||
      (permissions.contractView === false &&
        (link.source === 'contract' || link.target === 'contract') &&
        !(link.source === 'payment_installment' && link.target === 'contract'))
    )
      continue;
    const source = visible(link.source);
    const target = visible(link.target);
    const direction = [
      ...(link.source === type ? ['e.source_id = ?'] : []),
      ...(link.target === type ? ['e.target_id = ?'] : []),
    ];
    const root = type === 'monthly_profit' ? id : Number(id);
    const result = await env.DB.prepare(
      `SELECT e.*, '${link.source}' AS source_type,
      '${link.target}' AS target_type, ${index} AS definition
      FROM (${link.sql}) e JOIN (${source.sql}) s ON s.id = e.source_id
      JOIN (${target.sql}) t ON t.id = e.target_id
      WHERE (${direction.join(' OR ')}) ${
        history
          ? ''
          : `AND e.history = 0
        AND (s.history = 0 ${rootHistorical && link.source === type ? 'OR e.source_id = ?' : ''})
        AND (t.history = 0 ${rootHistorical && link.target === type ? 'OR e.target_id = ?' : ''})`
      }
      ORDER BY source_id, target_id, relation_id`,
    )
      .bind(
        ...source.params,
        ...target.params,
        ...direction.map(() => root),
        ...(!history
          ? [
              ...(rootHistorical && link.source === type ? [root] : []),
              ...(rootHistorical && link.target === type ? [root] : []),
            ]
          : []),
      )
      .all<NeighborRow>();
    rows.push(...result.results);
  }
  return {
    rows: rows.slice((page - 1) * limit, page * limit),
    hasMore: rows.length > page * limit,
  };
}

/** Original queue consumption is the oracle for budget admission and `more` ordering. */
async function referenceGraph(input: RelationQuery): Promise<RelationGraph> {
  const repo = new RelationsRepository(env.DB, access);
  const root = (await repo.nodes(input.type, [input.id], true))[0]!;
  const nodes = new Map([[root.key, root]]);
  const edges = new Map<string, RelationGraph['edges'][number]>();
  const more = new Map<string, number>();
  const queue = [{ node: root, depth: 0, page: input.page }];
  const visited = new Set<string>();
  while (queue.length) {
    const current = queue.shift()!;
    if (visited.has(current.node.key)) continue;
    visited.add(current.node.key);
    const result = await referenceNeighbors(
      current.node.type,
      current.node.id,
      input.history,
      current.page,
      20,
      access,
      current.node.history,
    );
    if (result.hasMore) more.set(current.node.key, current.page + 1);
    const refs = new Map<RelationEntityType, Set<string>>();
    for (const row of result.rows)
      for (const [type, id] of [
        [row.source_type, row.source_id],
        [row.target_type, row.target_id],
      ] as const) {
        if (nodes.has(`${type}:${id}`)) continue;
        if (!refs.has(type)) refs.set(type, new Set());
        refs.get(type)!.add(String(id));
      }
    const loaded = await Promise.all(
      [...refs].map(([type, ids]) => repo.nodes(type, [...ids], input.history)),
    );
    for (const node of loaded.flat()) {
      if (nodes.size >= 100 && !nodes.has(node.key)) more.set(current.node.key, current.page);
      else nodes.set(node.key, node);
    }
    for (const row of result.rows) {
      const source = `${row.source_type}:${row.source_id}`;
      const target = `${row.target_type}:${row.target_id}`;
      if (!nodes.has(source) || !nodes.has(target)) continue;
      const key = `${row.definition}:${row.relation_id}`;
      edges.set(key, {
        key,
        source,
        target,
        label: row.label,
        evidence: row.evidence,
        history: row.history === 1 || nodes.get(source)!.history || nodes.get(target)!.history,
      });
      for (const key of [source, target]) {
        if (visited.has(key) || queue.some((item) => item.node.key === key)) continue;
        const node = nodes.get(key)!;
        if (
          input.scope === 'neighbors' ||
          ENTITIES[node.type].hub ||
          ENTITIES[node.type].leaf ||
          current.depth >= 7 ||
          nodes.size >= 100
        )
          more.set(key, more.get(key) ?? 1);
        else queue.push({ node, depth: current.depth + 1, page: 1 });
      }
    }
    if (visited.size >= 100) {
      for (const item of queue) more.set(item.node.key, item.page);
      break;
    }
  }
  return {
    root: root.key,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    more: [...more].map(([key, page]) => ({ key, page })),
    includeHistory: input.history,
  };
}

function countedDatabase() {
  const statements: string[] = [];
  let maxBindings = 0;
  const db = new Proxy(env.DB, {
    get(target, key) {
      if (key === 'prepare')
        return (sql: string) => {
          statements.push(sql);
          return new Proxy(target.prepare(sql), {
            get(statement, method) {
              if (method === 'bind')
                return (...values: unknown[]) => {
                  maxBindings = Math.max(maxBindings, values.length);
                  return statement.bind(...values);
                };
              const value = Reflect.get(statement, method);
              return typeof value === 'function' ? value.bind(statement) : value;
            },
          });
        };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { db, statements, maxBindings: () => maxBindings };
}

describe('联查按层批量读取', () => {
  it('matches the unbatched traversal at the node budget and preserves all admission/order/more decisions', async () => {
    for (const history of [false, true]) {
      const input: RelationQuery = { ...query(10000, history), type: 'opportunity' };
      const expected = await referenceGraph(input);
      const measured = countedDatabase();
      const result = await new RelationsService(measured.db).graph(input, admin);
      expect(result).toEqual(expected);
      expect(result.nodes).toHaveLength(100);
      expect(result.more.length).toBeGreaterThan(0);
      expect(measured.statements.length).toBeLessThan(25);
      expect(measured.maxBindings()).toBeLessThanOrEqual(100);
      expect(measured.statements.some((sql) => sql.includes('COUNT(*)'))).toBe(false);
    }
  }, 30_000);

  it('keeps later-page boundaries across registry groups, including the exact final page', async () => {
    const repo = new RelationsRepository(env.DB, access);
    for (const page of [1, 2, 3, 4, 10000]) {
      expect(await repo.neighbors('task', '10000', true, page, 20)).toEqual(
        await referenceNeighbors('task', '10000', true, page, 20),
      );
    }
    for (const page of [2, 3])
      expect(await new RelationsService(env.DB).graph(query(10000, true, page), admin)).toEqual(
        await referenceGraph(query(10000, true, page)),
      );
    const exactPage = await repo.neighbors('task', '40000', false, 1, 20);
    expect(exactPage.rows).toHaveLength(20);
    expect(exactPage.hasMore).toBe(false);
    expect(await repo.neighbors('task', '40000', false, 2, 20)).toEqual({
      rows: [],
      hasMore: false,
    });
  });

  it('batches more than one binding chunk and keeps forward/reverse self-relations separate per root', async () => {
    const ids = [
      '10000',
      ...Array.from({ length: 29 }, (_, i) => String(10001 + i)),
      ...Array.from({ length: 15 }, (_, i) => String(11011 + i)),
    ];
    const measured = countedDatabase();
    const pages = await new RelationsRepository(measured.db, access).neighborsMany(
      'task',
      ids,
      false,
      1,
      20,
    );
    for (const id of ids)
      expect(pages.get(id)).toEqual(await referenceNeighbors('task', id, false, 1, 20));
    expect(measured.statements.length).toBeLessThan(10);
    expect(measured.maxBindings()).toBeLessThanOrEqual(100);
    expect(measured.statements.some((sql) => sql.includes('COUNT(*)'))).toBe(false);
  });

  it('preserves the historical root exception without admitting other archived nodes', async () => {
    await env.DB.prepare('UPDATE task SET archived_at = ? WHERE id = 10000').bind(NOW).run();
    const result = await new RelationsService(env.DB).graph(query(10000), admin);
    expect(result).toEqual(await referenceGraph(query(10000)));
    expect(result.nodes[0]?.history).toBe(true);
    expect(result.nodes.some((node) => node.key === 'task:10030')).toBe(false);
    expect(result.edges.length).toBeGreaterThan(0);
  });

  it('keeps the widest relation registry within compound-select and binding limits', async () => {
    const measured = countedDatabase();
    const ids = Array.from({ length: 45 }, (_, index) => String(index + 1));
    const result = await new RelationsRepository(measured.db, access).neighborsMany(
      'audit_log',
      ids,
      false,
      1,
      20,
    );
    for (const id of ids.slice(0, 2))
      expect(result.get(id)).toEqual(await referenceNeighbors('audit_log', id, false, 1, 20));
    expect(result.size).toBe(ids.length);
    expect(measured.maxBindings()).toBeLessThanOrEqual(100);
  });

  it('preserves the depth boundary and text month identities', async () => {
    const input: RelationQuery = { ...query(30000), type: 'opportunity' };
    const result = await new RelationsService(env.DB).graph(input, admin);
    expect(result).toEqual(await referenceGraph(input));
    expect(result.nodes.filter((node) => node.type === 'opportunity')).toHaveLength(9);
    expect(result.nodes.some((node) => node.key === 'opportunity:30009')).toBe(false);
    const repo = new RelationsRepository(env.DB, access);
    const pages = await repo.neighborsMany('monthly_profit', ['2026-10', '2026-11'], false, 1, 20);
    for (const id of ['2026-10', '2026-11'])
      expect(pages.get(id)).toEqual(await referenceNeighbors('monthly_profit', id, false, 1, 20));
  });

  it('keeps request-scoped node reuse below the bind limit and does not reuse hidden/missing nodes across visibility modes', async () => {
    const measured = countedDatabase();
    const repo = new RelationsRepository(measured.db, access);
    const ids = Array.from({ length: 120 }, (_, i) => String(10000 + i));
    await repo.nodes('task', ids, false);
    const afterFirst = measured.statements.length;
    expect(afterFirst).toBe(2);
    expect(await repo.nodes('task', ['10030'], false)).toEqual([]);
    await repo.nodes('task', ids.slice().reverse(), false);
    expect(measured.statements).toHaveLength(afterFirst);
    expect((await repo.nodes('task', ['10030'], true))[0]?.history).toBe(true);
    expect(measured.maxBindings()).toBeLessThanOrEqual(100);
  });
});
