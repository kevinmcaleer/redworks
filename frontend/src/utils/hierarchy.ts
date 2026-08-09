import type { Edge, Node } from '@xyflow/react';

/**
 * Process hierarchy on the canvas, as pure functions.
 *
 * Two ways down a level, and they are not the same thing:
 *
 * * A **subprocess** holds its detail in this map — the steps are nodes with a
 *   parent, which is the same nesting the outline writes when you press Tab.
 *   It can be drawn shut, and then the level above reads as one step.
 * * A **linked process** points at another blueprint. It is called rather than
 *   contained, so the same child can be called from several parents and the
 *   way back up depends on how you came down.
 *
 * The refusal rules mirror `backend/app/services/hierarchy.py`, so a selection
 * that cannot become a subprocess is told so immediately rather than after a
 * round trip. The server remains the authority.
 */

function dataOf(node: Node): Record<string, unknown> {
  return (node.data ?? {}) as Record<string, unknown>;
}

export function parentOf(node: Node): string | null {
  const parent = dataOf(node).parentNodeId;
  return typeof parent === 'string' ? parent : null;
}

export function linkedMapOf(node: Node): string | null {
  const linked = dataOf(node).linkedMapId;
  return typeof linked === 'string' && linked ? linked : null;
}

/** The name of a linked process that has since been deleted, if any. */
export function lostLinkOf(node: Node): string | null {
  const lost = dataOf(node).linked_map_deleted;
  return typeof lost === 'string' && lost ? lost : null;
}

export function isCollapsed(node: Node): boolean {
  return dataOf(node).collapsed === true;
}

export function childrenOf(nodes: Node[], parentId: string): Node[] {
  return nodes.filter((node) => parentOf(node) === parentId);
}

export function descendantsOf(nodes: Node[], parentId: string): Node[] {
  const children = childrenOf(nodes, parentId);
  return children.flatMap((child) => [child, ...descendantsOf(nodes, child.id)]);
}

export function hasChildren(nodes: Node[], nodeId: string): boolean {
  return nodes.some((node) => parentOf(node) === nodeId);
}

/**
 * Everything inside a subprocess that is drawn shut.
 *
 * Mirrors `hidden_by_collapse` in the backend service. Collapsing says "read
 * this as one step", so the steps inside are out of the picture rather than
 * merely undrawn — including for the Mermaid export.
 */
export function hiddenByCollapse(nodes: Node[]): Set<string> {
  const hidden = new Set<string>();
  for (const node of nodes) {
    if (!isCollapsed(node)) continue;
    for (const inside of descendantsOf(nodes, node.id)) hidden.add(inside.id);
  }
  return hidden;
}

/** Draw a subprocess shut, or open it again. */
export function toggleCollapsed(nodes: Node[], nodeId: string): Node[] {
  return nodes.map((node) =>
    node.id === nodeId
      ? { ...node, data: { ...node.data, collapsed: !isCollapsed(node) } }
      : node
  );
}

// -------------------------------------------------- converting a selection

function edgesInside(edges: Edge[], ids: Set<string>): Edge[] {
  return edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));
}

function isOneRun(ids: Set<string>, inside: Edge[]): boolean {
  const neighbours = new Map<string, string[]>();
  for (const id of ids) neighbours.set(id, []);
  for (const edge of inside) {
    neighbours.get(edge.source)!.push(edge.target);
    neighbours.get(edge.target)!.push(edge.source);
  }

  const first = [...ids][0];
  const seen = new Set([first]);
  const queue = [first];
  while (queue.length) {
    for (const next of neighbours.get(queue.pop()!) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen.size === ids.size;
}

/**
 * Why this selection cannot become a subprocess, if it cannot.
 *
 * A subprocess is a piece of process you could cut out and run on its own, so
 * it has to be one connected run with a single way in and a single way out.
 * The message names which of those failed, because the person who made the
 * selection is the only one who can fix it.
 *
 * Takes only the edges: the server's version also checks that every id is on
 * the map, which cannot fail here because the selection came off the canvas.
 */
export function subprocessRefusal(edges: Edge[], selection: string[]): string | null {
  const ids = new Set(selection);
  if (ids.size < 2) return 'Select at least two elements to make a subprocess.';

  if (!isOneRun(ids, edgesInside(edges, ids))) {
    return 'Those elements are not joined up. A subprocess has to be one connected run of work.';
  }

  const entries = new Set(
    edges.filter((e) => ids.has(e.target) && !ids.has(e.source)).map((e) => e.target)
  );
  if (entries.size > 1) {
    return 'The flow enters that selection in more than one place, so there is no single first step.';
  }

  const exits = new Set(
    edges.filter((e) => ids.has(e.source) && !ids.has(e.target)).map((e) => e.source)
  );
  if (exits.size > 1) {
    return 'The flow leaves that selection in more than one place, so there is no single last step.';
  }

  return null;
}

export function selectedIds(nodes: Node[]): string[] {
  return nodes.filter((node) => node.selected).map((node) => node.id);
}

// ------------------------------------------------------- linked processes

/** Point a step at another blueprint. */
export function linkProcess(nodes: Node[], nodeId: string, mapId: string): Node[] {
  return nodes.map((node) => {
    if (node.id !== nodeId) return node;
    // The lost-link flag goes when a new target is chosen: it recorded that a
    // link was broken, and it no longer is.
    const { linked_map_deleted: _lost, ...rest } = node.data as Record<string, unknown>;
    return {
      ...node,
      type: 'activity/subprocess',
      data: { ...rest, linkedMapId: mapId },
    };
  });
}

/**
 * Stop calling another process.
 *
 * The step stays a subprocess. Someone who linked it said this work has a
 * level underneath; unlinking says only that the level is no longer over
 * there, and demoting it to a plain task would be a second decision they did
 * not make.
 */
export function unlinkProcess(nodes: Node[], nodeId: string): Node[] {
  return nodes.map((node) => {
    if (node.id !== nodeId) return node;
    const { linkedMapId: _linked, linked_map_deleted: _lost, ...rest } =
      node.data as Record<string, unknown>;
    return { ...node, data: rest };
  });
}
