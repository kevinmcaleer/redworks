import type { Edge, Node } from '@xyflow/react';

/**
 * The editing operations that make a large diagram fast to work on.
 *
 * All pure functions over nodes and edges, so each rule can be tested without a
 * canvas and the editor stays a thin layer of gestures over them.
 */

// ------------------------------------------------------------- numbering

export interface ActivityNumber {
  nodeId: string;
  number: string;
  duplicate: boolean;
  custom: boolean;
}

function isActivity(node: Node): boolean {
  return (node.type ?? '').startsWith('activity/');
}

function isStart(node: Node): boolean {
  return (node.type ?? '').startsWith('event/start_');
}

/**
 * Number every activity, flagging any number claimed twice.
 *
 * Walked from the start event so the number says where in the *process*
 * something is, not where on the canvas it was dropped. Mirrors
 * `backend/app/services/numbering.py`; the server is the authority and this
 * exists so the diagram can show numbers without a round trip per keystroke.
 */
export function numberActivities(nodes: Node[], edges: Edge[]): ActivityNumber[] {
  const activities = new Map(nodes.filter(isActivity).map((n) => [n.id, n]));
  const successors = new Map<string, string[]>();
  for (const edge of edges) {
    successors.set(edge.source, [...(successors.get(edge.source) ?? []), edge.target]);
  }

  const ordered: Node[] = [];
  const seen = new Set<string>();

  const walk = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const activity = activities.get(id);
    if (activity) ordered.push(activity);
    for (const next of successors.get(id) ?? []) walk(next);
  };

  for (const start of nodes.filter(isStart)) walk(start.id);
  // Work the flow never reaches is still work, and still needs something to
  // call it.
  for (const [id, node] of activities) if (!seen.has(id)) ordered.push(node);

  let position = 0;
  const assigned = ordered.map((node) => {
    const custom = String((node.data as { customNumber?: unknown }).customNumber ?? '').trim();
    if (custom) return { node, number: custom, custom: true };
    // Derived numbers count only the activities that take one, so a custom
    // "3a" leaves no hole in the sequence around it.
    position += 1;
    return { node, number: String(position), custom: false };
  });

  const counts = new Map<string, number>();
  for (const entry of assigned) {
    counts.set(entry.number, (counts.get(entry.number) ?? 0) + 1);
  }

  return assigned.map((entry) => ({
    nodeId: entry.node.id,
    number: entry.number,
    duplicate: (counts.get(entry.number) ?? 0) > 1,
    custom: entry.custom,
  }));
}

/** Write the computed numbers onto the nodes, for the renderer to show. */
export function withNumbers(
  nodes: Node[],
  edges: Edge[],
  show: boolean
): Node[] {
  if (!show) {
    return nodes.map((node) =>
      (node.data as { number?: unknown }).number === undefined
        ? node
        : { ...node, data: { ...node.data, number: undefined, numberClash: undefined } }
    );
  }

  const byId = new Map(numberActivities(nodes, edges).map((n) => [n.nodeId, n]));
  return nodes.map((node) => {
    const entry = byId.get(node.id);
    if (!entry) return node;
    return {
      ...node,
      data: { ...node.data, number: entry.number, numberClash: entry.duplicate },
    };
  });
}

export function setCustomNumber(nodes: Node[], nodeId: string, value: string): Node[] {
  const cleaned = value.trim();
  return nodes.map((node) => {
    if (node.id !== nodeId) return node;
    const { customNumber: _old, ...rest } = node.data as Record<string, unknown>;
    return { ...node, data: cleaned ? { ...rest, customNumber: cleaned } : rest };
  });
}

// ------------------------------------------------------- copy and paste

export interface Clipboard {
  nodes: Node[];
  edges: Edge[];
}

const CLIPBOARD_KEY = 'redworks:clipboard';

/**
 * Copy a selection, keeping only the edges wholly inside it.
 *
 * An edge with one end outside the selection describes a relationship to
 * something that is not being copied, so pasting it would invent a connection
 * to whatever happened to be nearby.
 *
 * Stored in sessionStorage rather than a module variable because the selection
 * has to survive navigating to another blueprint — which unmounts everything.
 */
export function copySelection(nodes: Node[], edges: Edge[]): Clipboard {
  const selected = nodes.filter((node) => node.selected);
  const ids = new Set(selected.map((node) => node.id));
  const inside = edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));

  const clipboard: Clipboard = { nodes: selected, edges: inside };
  try {
    sessionStorage.setItem(CLIPBOARD_KEY, JSON.stringify(clipboard));
  } catch {
    // A full or disabled sessionStorage is not a reason to fail the copy; it
    // just means the paste has to happen in this blueprint.
  }
  return clipboard;
}

export function readClipboard(): Clipboard | null {
  try {
    const raw = sessionStorage.getItem(CLIPBOARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Clipboard;
    return Array.isArray(parsed.nodes) ? parsed : null;
  } catch {
    return null;
  }
}

export function clipboardSize(clipboard: Clipboard | null): number {
  return clipboard?.nodes.length ?? 0;
}

/**
 * Paste a copied selection onto a flow line.
 *
 * The line is split and the pasted fragment spliced in: source → first pasted
 * → … → last pasted → target. "First" and "last" are the ends of the fragment
 * — the node nothing inside points at, and the one that points at nothing —
 * because that is what it means to insert a piece of process into a sequence.
 *
 * Everything is copied: new ids, but the same types, labels, participants,
 * markers and numbers. A paste that dropped properties would be a paste of the
 * shapes only.
 */
export function pasteOnEdge(
  nodes: Node[],
  edges: Edge[],
  edgeId: string,
  clipboard: Clipboard,
  makeId: (original: string) => string
): { nodes: Node[]; edges: Edge[]; rejected?: string } {
  const edge = edges.find((e) => e.id === edgeId);
  if (!edge) return { nodes, edges, rejected: 'That flow line is not on this map.' };
  if (!clipboard.nodes.length) {
    return { nodes, edges, rejected: 'Nothing has been copied yet.' };
  }

  const source = nodes.find((n) => n.id === edge.source);
  const target = nodes.find((n) => n.id === edge.target);
  if (!source || !target) {
    return { nodes, edges, rejected: 'That flow line has an end missing.' };
  }

  const idFor = new Map(clipboard.nodes.map((node) => [node.id, makeId(node.id)]));
  const anchor = {
    x: (source.position.x + target.position.x) / 2,
    y: (source.position.y + target.position.y) / 2,
  };
  const origin = clipboard.nodes.reduce(
    (least, node) => ({
      x: Math.min(least.x, node.position.x),
      y: Math.min(least.y, node.position.y),
    }),
    { x: Infinity, y: Infinity }
  );

  const pasted = clipboard.nodes.map((node) => ({
    ...node,
    id: idFor.get(node.id)!,
    selected: false,
    // Kept in the shape it was copied in, moved as a group to the insertion
    // point — a paste that rearranged the fragment would not be a copy.
    position: {
      x: anchor.x + (node.position.x - origin.x),
      y: anchor.y + (node.position.y - origin.y),
    },
    data: remapAttachment(node.data, idFor),
  }));

  const pastedEdges = clipboard.edges.map((inner) => ({
    ...inner,
    id: makeId(inner.id),
    source: idFor.get(inner.source)!,
    target: idFor.get(inner.target)!,
  }));

  const incoming = new Set(pastedEdges.map((e) => e.target));
  const outgoing = new Set(pastedEdges.map((e) => e.source));
  const head = pasted.find((node) => !incoming.has(node.id)) ?? pasted[0];
  const tail = pasted.find((node) => !outgoing.has(node.id)) ?? pasted[pasted.length - 1];

  return {
    nodes: [...nodes, ...pasted],
    edges: [
      ...edges.filter((e) => e.id !== edgeId),
      ...pastedEdges,
      { ...edge, id: `${edgeId}-in`, target: head.id },
      { id: `${edgeId}-out`, source: tail.id, target: edge.target, type: edge.type },
    ],
  };
}

/** An attachment inside the copied fragment follows it; one outside is dropped. */
function remapAttachment(
  data: Record<string, unknown> | undefined,
  idFor: Map<string, string>
): Record<string, unknown> {
  const source = { ...(data ?? {}) };
  const attached = source.attachedToNodeId;
  if (typeof attached !== 'string') return source;

  const moved = idFor.get(attached);
  if (moved) return { ...source, attachedToNodeId: moved };
  delete source.attachedToNodeId;
  return source;
}

// --------------------------------------------------------- docking points

export const DOCKING_POINTS = ['left', 'right', 'top', 'bottom'] as const;
export type DockingPoint = (typeof DOCKING_POINTS)[number];

/** Move one end of a flow line to a different point on its element. */
export function dockEdge(
  edges: Edge[],
  edgeId: string,
  end: 'source' | 'target',
  point: DockingPoint
): Edge[] {
  return edges.map((edge) =>
    edge.id === edgeId
      ? { ...edge, [end === 'source' ? 'sourceHandle' : 'targetHandle']: point }
      : edge
  );
}

/**
 * Straighten a fanned set of lines between the same pair of elements.
 *
 * Lines that share both ends dock to the same points, so they run parallel
 * instead of splaying. Blueworks calls this Align Parallel Flows, and it is the
 * one tidy-up that a constrained layout cannot do for you: which side a line
 * leaves from is a choice, not a consequence of position.
 */
export function alignParallelFlows(edges: Edge[]): Edge[] {
  const groups = new Map<string, Edge[]>();
  for (const edge of edges) {
    const key = `${edge.source}->${edge.target}`;
    groups.set(key, [...(groups.get(key) ?? []), edge]);
  }

  const aligned = new Map<string, Edge>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // The first line's docking is taken as the intended one: it is the one the
    // modeller placed before the others fanned out from it.
    const [first] = group;
    for (const edge of group) {
      aligned.set(edge.id, {
        ...edge,
        sourceHandle: first.sourceHandle ?? 'right',
        targetHandle: first.targetHandle ?? 'left',
      });
    }
  }

  return edges.map((edge) => aligned.get(edge.id) ?? edge);
}

// ---------------------------------------------------------- annotations

export const ANNOTATION_SIZE = { width: 180, height: 80 };

export function newAnnotation(
  id: string,
  at: { x: number; y: number },
  attachedToNodeId?: string
): Node {
  return {
    id,
    type: 'annotation/text',
    position: at,
    width: ANNOTATION_SIZE.width,
    height: ANNOTATION_SIZE.height,
    data: {
      label: '',
      ...(attachedToNodeId ? { attachedToNodeId } : {}),
    },
  };
}

export function isAnnotation(node: Node): boolean {
  return node.type === 'annotation/text';
}

/**
 * Write a note's text.
 *
 * Blank is allowed: emptying a note is how you get back to the placeholder,
 * and deleting it is a separate decision.
 */
export function writeNote(nodes: Node[], nodeId: string, text: string): Node[] {
  return nodes.map((node) =>
    node.id === nodeId ? { ...node, data: { ...node.data, label: text.trim() } } : node
  );
}

// ------------------------------------------------------- resize to fit

/** Roughly how wide a label needs to be, in pixels. */
export const CHARACTER_WIDTH = 7;
export const LABEL_PADDING = 24;
export const MIN_WIDTH = 160;

/**
 * Widen every element whose label does not fit.
 *
 * A clipped label is the most common way a diagram stops being readable, and
 * fixing them one at a time on a fifty-element map is nobody's idea of
 * modelling. Only widens: narrowing elements to their text would make the grid
 * ragged, and the grid is what keeps the diagram legible.
 */
export function resizeNamesToFit(nodes: Node[]): Node[] {
  return nodes.map((node) => {
    const label = String((node.data as { label?: unknown }).label ?? '');
    if (!label) return node;

    const needed = Math.max(MIN_WIDTH, label.length * CHARACTER_WIDTH + LABEL_PADDING);
    const current = node.width ?? MIN_WIDTH;
    if (needed <= current) return node;

    return { ...node, width: needed };
  });
}

/** How many elements have a label wider than they are. */
export function clippedCount(nodes: Node[]): number {
  return nodes.filter((node) => {
    const label = String((node.data as { label?: unknown }).label ?? '');
    if (!label) return false;
    const needed = Math.max(MIN_WIDTH, label.length * CHARACTER_WIDTH + LABEL_PADDING);
    return needed > (node.width ?? MIN_WIDTH);
  }).length;
}
