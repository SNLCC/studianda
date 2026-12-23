import type { ArgumentRouteEdge, ArgumentRouteNode } from '@studianda/shared';

/**
 * 论证路线图结构规则（P3 收口；确定性校验，不判断语义是否成立）。
 * - 边组语义只接受 SEQ（先后）/ AND（需同时）/ OR（可选路径）；缺省视为 SEQ。
 * - 图必须是有向无环图（DAG）：AND/OR/SEQ 边都参与环检测；环会被拒绝，不自动改写。
 * - 这里只提供“结构允许与禁止”，不声称某个 AND/OR 在语义上成立；模型给出的候选仍需人工发布。
 */

export const ARGUMENT_ROUTE_EDGE_GROUPS = ['SEQ', 'AND', 'OR'] as const;
export type ArgumentRouteEdgeGroup = (typeof ARGUMENT_ROUTE_EDGE_GROUPS)[number];

/** 归一化边的组语义：缺省/空 → SEQ；不认识的自由字符串 → null（该边丢弃）。 */
export function normalizeRouteEdgeGroup(value: unknown): ArgumentRouteEdgeGroup | null {
  if (value === undefined || value === null) return 'SEQ';
  const raw = String(value).trim();
  if (!raw) return 'SEQ';
  const upper = raw.toUpperCase();
  return (ARGUMENT_ROUTE_EDGE_GROUPS as readonly string[]).includes(upper) ? (upper as ArgumentRouteEdgeGroup) : null;
}

/** 返回一个环的节点 id 路径（首尾相同）；无环返回 null。 */
export function findRouteCycle(
  nodes: Array<Pick<ArgumentRouteNode, 'id'>>,
  edges: Array<Pick<ArgumentRouteEdge, 'from' | 'to'>>
): string[] | null {
  const ids = nodes.map((node) => node.id);
  const idSet = new Set(ids);
  const adjacency = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const edge of edges) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to) || edge.from === edge.to) continue;
    adjacency.get(edge.from)!.push(edge.to);
  }
  // 三色 DFS：0 未访问，1 当前路径，2 已完成。
  const color = new Map<string, number>(ids.map((id) => [id, 0]));
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    color.set(id, 1);
    stack.push(id);
    for (const next of adjacency.get(id) ?? []) {
      if (color.get(next) === 0) {
        const found = visit(next);
        if (found) return found;
      } else if (color.get(next) === 1) {
        const start = stack.indexOf(next);
        return [...stack.slice(start), next];
      }
    }
    stack.pop();
    color.set(id, 2);
    return null;
  };
  for (const id of ids) {
    if (color.get(id) === 0) {
      const cycle = visit(id);
      if (cycle) return cycle;
    }
  }
  return null;
}

export interface RouteGraphValidation {
  valid: boolean;
  errors: string[];
  cycle?: string[];
}

/** 校验路线图（结构层）：返回全部问题，不抛出。 */
export function validateRouteGraph(
  nodes: Array<Pick<ArgumentRouteNode, 'id'>>,
  edges: Array<Pick<ArgumentRouteEdge, 'from' | 'to'> & { groupType?: string }>
): RouteGraphValidation {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const node of nodes) {
    if (!node.id) errors.push('路线节点缺少 id');
    else if (ids.has(node.id)) errors.push(`路线节点 id 重复：${node.id}`);
    ids.add(node.id);
  }
  for (const edge of edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) {
      errors.push(`路线边端点不存在：${edge.from || '（空）'} → ${edge.to || '（空）'}`);
    } else if (edge.from === edge.to) {
      errors.push(`路线边不能自环：${edge.from}`);
    }
    if (normalizeRouteEdgeGroup(edge.groupType) === null) {
      errors.push(`路线边组语义不合法：${edge.from} → ${edge.to}（${String(edge.groupType)}）；仅允许 SEQ/AND/OR`);
    }
  }
  const cycle = findRouteCycle(nodes, edges);
  if (cycle) errors.push(`路线图存在环：${cycle.join(' → ')}（路线必须为无环图）`);
  return { valid: errors.length === 0, errors, ...(cycle ? { cycle } : {}) };
}
