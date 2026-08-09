import type { MapEdge, MapNode } from '../services/api';

/**
 * Top-down auto-layout for a decision diagram.
 *
 * The root decision sits at the top; each dependency level sits one row
 * below the decision it feeds; data inputs sit beneath the deepest decision
 * row. Dependency edges run child → parent (the input feeds the decision),
 * so depth is walked against the arrows. Pure over the canvas data, because
 * layout is a claim about the *shape* of the reasoning and has to be
 * testable without a canvas.
 */
const COLUMN_W = 220;
const ROW_H = 150;
const TOP = 40;

export interface Placed {
  id: string;
  x: number;
  y: number;
}

export function layoutDecisionTree(nodes: MapNode[], edges: MapEdge[]): Placed[] {
  const decisions = nodes.filter(
    (node) => node.kind === 'decision' && node.subtype === 'decision'
  );
  const inputs = nodes.filter(
    (node) => node.kind === 'decision' && node.subtype === 'input'
  );

  // feeds: source feeds target — depth flows down from what nothing feeds.
  const parentOf = new Map<string, string>();
  for (const edge of edges) {
    parentOf.set(edge.source_node_id, edge.target_node_id);
  }
  const decisionIds = new Set(decisions.map((node) => node.id));

  const depthOf = (id: string): number => {
    let depth = 0;
    let current = parentOf.get(id);
    let guard = 0;
    while (current && decisionIds.has(current) && guard < 50) {
      depth += 1;
      current = parentOf.get(current);
      guard += 1;
    }
    return depth;
  };

  const byDepth = new Map<number, MapNode[]>();
  let deepest = 0;
  for (const node of decisions) {
    const depth = decisionIds.has(parentOf.get(node.id) ?? '')
      ? depthOf(node.id)
      : depthOf(node.id);
    byDepth.set(depth, [...(byDepth.get(depth) ?? []), node]);
    deepest = Math.max(deepest, depth);
  }

  const placed: Placed[] = [];
  for (const [depth, row] of byDepth) {
    row.sort((a, b) => a.order_index - b.order_index || a.id.localeCompare(b.id));
    const width = row.length * COLUMN_W;
    row.forEach((node, index) => {
      placed.push({
        id: node.id,
        x: index * COLUMN_W - width / 2 + COLUMN_W / 2,
        y: TOP + depth * ROW_H,
      });
    });
  }

  // Inputs sit beneath everything, grouped under the decision they feed.
  const inputRowY = TOP + (deepest + 1) * ROW_H;
  const placedById = new Map(placed.map((entry) => [entry.id, entry]));
  const grouped = new Map<string, MapNode[]>();
  for (const input of inputs) {
    const feeds = parentOf.get(input.id) ?? '';
    grouped.set(feeds, [...(grouped.get(feeds) ?? []), input]);
  }
  for (const [feeds, brood] of grouped) {
    brood.sort((a, b) => a.order_index - b.order_index || a.id.localeCompare(b.id));
    const anchor = placedById.get(feeds)?.x ?? 0;
    const width = brood.length * COLUMN_W;
    brood.forEach((node, index) => {
      placed.push({
        id: node.id,
        x: anchor + index * COLUMN_W - width / 2 + COLUMN_W / 2,
        y: inputRowY,
      });
    });
  }

  return placed;
}
