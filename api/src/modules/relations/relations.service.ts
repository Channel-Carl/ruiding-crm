import {
  RELATION_ENTITY_TYPES,
  type RelationEntityType,
  type RelationGraph,
  type RelationQuery,
  type RelationNode,
  type RelationEdge,
} from '@ruiding/shared';
import {
  RelationsRepository,
  type NeighborPage,
  type RelationAccess,
} from '../../db/repositories/relations.repository';
import { loadContractFieldAccess } from '../../middleware/session';
import { AppError } from '../../lib/errors';
import { ENTITIES } from './relation-definitions';

const PAGE_SIZE = 20;
const MAX_NODES = 100;
const MAX_DEPTH = 8;

export class RelationsService {
  constructor(private readonly db: D1Database) {}

  private async access(actor: { id: number; isAdmin: number }): Promise<RelationAccess> {
    const rows =
      actor.isAdmin === 1
        ? []
        : (
            await this.db
              .prepare(
                'SELECT module FROM account_permission WHERE account_id = ? AND can_view = 1',
              )
              .bind(actor.id)
              .all<{ module: string }>()
          ).results;
    const modules = new Set(rows.map((row) => row.module));
    const types = new Set(
      RELATION_ENTITY_TYPES.filter((type) => {
        const def = ENTITIES[type];
        return (
          actor.isAdmin === 1 ||
          (!def.admin && (!def.modules.length || def.modules.some((module) => modules.has(module))))
        );
      }),
    );
    const fields = await loadContractFieldAccess(this.db, actor);
    const notifications = ['system'];
    for (const [kind, module] of [
      ['warranty_expiry', 'asset'],
      ['maintenance_due', 'asset'],
      ['payment_overdue', 'payment'],
      ['task_due', 'work'],
      ['opportunity_stale', 'opportunity'],
      ['opportunity_no_next_action', 'opportunity'],
      ['service_schedule', 'service'],
    ])
      if (
        actor.isAdmin === 1 ||
        modules.has(module!) ||
        (module === 'opportunity' && modules.has('research'))
      )
        notifications.push(kind!);
    if (modules.has('payment')) types.add('contract');
    return {
      types,
      actorId: actor.id,
      buyer: fields.buyer,
      notifications,
      contractView: actor.isAdmin === 1 || modules.has('contract'),
    };
  }

  async graph(
    query: RelationQuery,
    actor: { id: number; isAdmin: number },
  ): Promise<RelationGraph> {
    const access = await this.access(actor);
    if (!access.types.has(query.type)) throw new AppError('FORBIDDEN', '没有查看此业务对象的权限');
    const repo = new RelationsRepository(this.db, access);
    const root = (await repo.nodes(query.type, [query.id], true))[0];
    if (!root) throw new AppError('NOT_FOUND', '业务对象不存在或不可见');
    const nodes = new Map<string, RelationNode>([[root.key, root]]);
    const edges = new Map<string, RelationEdge>();
    const more = new Map<string, number>();
    const queue = [{ node: root, depth: 0, page: query.page }];
    const visited = new Set<string>();
    while (queue.length) {
      // Fetch one breadth-first layer together, but consume it in the original queue
      // order: node-budget admission, edge order and `more` must remain unchanged.
      const layer = queue.filter((item) => item.depth === queue[0]!.depth);
      const groups = new Map<string, typeof layer>();
      for (const item of layer) {
        const key = `${item.node.type}:${item.page}:${item.node.history}`;
        const group = groups.get(key) ?? [];
        group.push(item);
        groups.set(key, group);
      }
      const neighbors = new Map<string, NeighborPage>();
      await Promise.all(
        [...groups.values()].map(async (group) => {
          const first = group[0]!;
          const pages = await repo.neighborsMany(
            first.node.type,
            group.map((item) => item.node.id),
            query.history,
            first.page,
            PAGE_SIZE,
            first.node.history,
          );
          for (const item of group) neighbors.set(item.node.key, pages.get(item.node.id)!);
        }),
      );
      const layerRefs = new Map<RelationEntityType, Set<string>>();
      for (const result of neighbors.values())
        for (const row of result.rows)
          for (const [type, id] of [
            [row.source_type, row.source_id],
            [row.target_type, row.target_id],
          ] as const) {
            if (nodes.has(`${type}:${id}`)) continue;
            if (!layerRefs.has(type)) layerRefs.set(type, new Set());
            layerRefs.get(type)!.add(String(id));
          }
      await Promise.all(
        [...layerRefs].map(([type, ids]) => repo.nodes(type, [...ids], query.history)),
      );
      for (let index = 0; index < layer.length; index++) {
        const current = queue.shift()!;
        if (visited.has(current.node.key)) continue;
        visited.add(current.node.key);
        const result = neighbors.get(current.node.key)!;
        if (result.hasMore) more.set(current.node.key, current.page + 1);
        const refs = new Map<RelationEntityType, Set<string>>();
        for (const row of result.rows) {
          for (const [type, id] of [
            [row.source_type, row.source_id],
            [row.target_type, row.target_id],
          ] as const) {
            if (nodes.has(`${type}:${id}`)) continue;
            if (!refs.has(type)) refs.set(type, new Set());
            refs.get(type)!.add(String(id));
          }
        }
        const loaded = await Promise.all(
          [...refs].map(([type, ids]) => repo.nodes(type, [...ids], query.history)),
        );
        for (const node of loaded.flat()) {
          if (nodes.size >= MAX_NODES && !nodes.has(node.key)) {
            more.set(current.node.key, current.page);
            continue;
          }
          nodes.set(node.key, node);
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
            history: row.history === 1 || nodes.get(source)!.history || nodes.get(target)!.history,
            evidence: row.evidence,
          });
          for (const key of [source, target]) {
            if (visited.has(key) || queue.some((item) => item.node.key === key)) continue;
            const node = nodes.get(key)!;
            const definition = ENTITIES[node.type];
            if (
              query.scope === 'neighbors' ||
              definition.hub ||
              definition.leaf ||
              current.depth >= MAX_DEPTH - 1 ||
              nodes.size >= MAX_NODES
            ) {
              more.set(key, more.get(key) ?? 1);
            } else queue.push({ node, depth: current.depth + 1, page: 1 });
          }
        }
        // Queries are bounded even for a dense graph. Remaining nodes stay expandable.
        if (visited.size >= MAX_NODES) {
          queue.forEach((item) => more.set(item.node.key, item.page));
          queue.length = 0;
          break;
        }
      }
    }
    return {
      root: root.key,
      nodes: [...nodes.values()],
      edges: [...edges.values()],
      more: [...more].map(([key, page]) => ({ key, page })),
      includeHistory: query.history,
    };
  }
}
