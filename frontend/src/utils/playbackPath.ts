import type { AnalyzeAttribute, MapEdge, MapNode } from '../services/api';

/**
 * Playback paths: inference, branch switching, pruning, accumulation.
 *
 * Pure functions over the canvas data, because authoring happens at click
 * speed and the rules — what a connected path is, what switching a branch
 * re-infers, what a run has accumulated — must be testable without a canvas.
 */

/** Forward adjacency: node id -> the ids its edges lead to, in edge order. */
export function successors(edges: MapEdge[]): Map<string, string[]> {
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    next.set(edge.source_node_id, [
      ...(next.get(edge.source_node_id) ?? []),
      edge.target_node_id,
    ]);
  }
  return next;
}

/**
 * The shortest connected path from start to end, following flow direction.
 *
 * Breadth-first, so the inferred path is the most direct telling of the
 * story; an author who wants the scenic route clicks it out by hand.
 */
export function inferPath(
  edges: MapEdge[],
  startId: string,
  endId: string
): string[] | null {
  if (startId === endId) return [startId];
  const next = successors(edges);
  const cameFrom = new Map<string, string>();
  const queue = [startId];
  const seen = new Set([startId]);

  while (queue.length) {
    const current = queue.shift()!;
    for (const target of next.get(current) ?? []) {
      if (seen.has(target)) continue;
      seen.add(target);
      cameFrom.set(target, current);
      if (target === endId) {
        const path = [endId];
        let step = endId;
        while (step !== startId) {
          step = cameFrom.get(step)!;
          path.unshift(step);
        }
        return path;
      }
      queue.push(target);
    }
  }
  return null;
}

/**
 * Extend a path by one clicked element.
 *
 * Allowed when the path is empty, or when an edge connects the current end to
 * the clicked element — a playback is a walk, not a set of highlights.
 */
export function extendPath(
  path: string[],
  nodeId: string,
  edges: MapEdge[]
): string[] | null {
  if (path.includes(nodeId)) return null;
  if (path.length === 0) return [nodeId];
  const last = path[path.length - 1];
  const connected = edges.some(
    (edge) => edge.source_node_id === last && edge.target_node_id === nodeId
  );
  return connected ? [...path, nodeId] : null;
}

/** Remove one element; the walk keeps its order around the gap. */
export function prunePath(path: string[], nodeId: string): string[] {
  return path.filter((step) => step !== nodeId);
}

/**
 * Switch which way the path goes at an exclusive gateway.
 *
 * Everything up to the gateway is kept; the downstream is re-inferred from
 * the chosen branch to wherever the path was heading. Null when no route
 * exists that way — the click is refused rather than the path corrupted.
 */
export function switchBranch(
  path: string[],
  gatewayId: string,
  branchTargetId: string,
  edges: MapEdge[]
): string[] | null {
  const at = path.indexOf(gatewayId);
  if (at === -1) return null;
  const connected = edges.some(
    (edge) =>
      edge.source_node_id === gatewayId && edge.target_node_id === branchTargetId
  );
  if (!connected) return null;

  const destination = path[path.length - 1];
  if (destination === gatewayId) return [...path, branchTargetId];

  const downstream = inferPath(edges, branchTargetId, destination);
  if (downstream === null) return [...path.slice(0, at + 1), branchTargetId];
  return [...path.slice(0, at + 1), ...downstream];
}

/**
 * Basic subprocess descent: a step with children expands to itself followed
 * by its children in outline order, depth-first.
 */
export function expandSubprocesses(steps: string[], nodes: MapNode[]): string[] {
  const children = new Map<string, MapNode[]>();
  for (const node of nodes) {
    if (node.parent_node_id) {
      children.set(node.parent_node_id, [
        ...(children.get(node.parent_node_id) ?? []),
        node,
      ]);
    }
  }
  for (const brood of children.values()) {
    brood.sort((a, b) => a.order_index - b.order_index);
  }

  const walk = (id: string): string[] => [
    id,
    ...(children.get(id) ?? []).flatMap((child) => walk(child.id)),
  ];
  return steps.flatMap(walk);
}

/**
 * What the run has accumulated over the stepped elements so far.
 *
 * Sums every numeric attribute across exactly the stepped ids — the number a
 * stakeholder sees grow as the story advances.
 */
export function accumulate(
  stepped: string[],
  attributes: AnalyzeAttribute[]
): { key: string; label: string; value_type: string; total: number }[] {
  const steppedSet = new Set(stepped);
  const totals: { key: string; label: string; value_type: string; total: number }[] = [];

  for (const attribute of attributes) {
    if (attribute.total === null) continue;
    const total = attribute.values
      .filter((entry) => steppedSet.has(entry.node_id) && entry.value !== null)
      .reduce((sum, entry) => sum + (entry.value as number), 0);
    if (total > 0) {
      totals.push({
        key: attribute.key,
        label: attribute.label,
        value_type: attribute.value_type,
        total,
      });
    }
  }
  return totals;
}
