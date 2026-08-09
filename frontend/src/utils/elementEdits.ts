import type { Edge, Node } from '@xyflow/react';
import { isActivityType, isBoundaryType, MAX_BOUNDARY_EVENTS } from '../components/nodes';

/**
 * Edits over the element vocabulary, as pure functions.
 *
 * The same rules the server enforces are applied here first, so a refusal is
 * immediate and explained rather than arriving as a 422 after a save. The
 * server is still the authority — these are a courtesy, not a substitute.
 */

export interface EditResult {
  nodes: Node[];
  /**
   * Omitted when the edit does not touch the flow lines.
   *
   * An empty array cannot mean both "no edges" and "edges unchanged", and an
   * edit that meant the first while the caller read the second would delete
   * the whole flow.
   */
  edges?: Edge[];
  /** Set when the edit was refused, for the editor to say out loud. */
  rejected?: string;
}

function dataOf(node: Node): Record<string, unknown> {
  return (node.data ?? {}) as Record<string, unknown>;
}

export function attachedTo(node: Node): string | null {
  const value = dataOf(node).attachedToNodeId;
  return typeof value === 'string' ? value : null;
}

export function boundaryCount(nodes: Node[], activityId: string): number {
  return nodes.filter((node) => attachedTo(node) === activityId).length;
}

/**
 * Change an element's type in place.
 *
 * Only within its own kind — an activity becomes another sort of activity, not
 * a gateway. Converting across kinds would silently change what the element
 * *is* while keeping its connections, and a gateway with one outgoing path is
 * not a gateway.
 */
export function changeType(nodes: Node[], nodeId: string, type: string): EditResult {
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) return { nodes, rejected: 'That element is not on this map.' };

  if ((node.type ?? '').split('/')[0] !== type.split('/')[0]) {
    return {
      nodes,
      rejected: 'An element can only be changed into another of its own kind.',
    };
  }

  return { nodes: nodes.map((n) => (n.id === nodeId ? { ...n, type } : n)) };
}

/**
 * Paint (or unpaint) elements with a classification colour.
 *
 * Several at once, because colouring is how a claim like "these five are the
 * expensive ones" gets made — one element at a time would make the common
 * case the tedious one. The legend is what explains the colour; this only
 * applies it.
 */
export function setColor(
  nodes: Node[],
  nodeIds: string[],
  color: string | null
): Node[] {
  const wanted = new Set(nodeIds);
  return nodes.map((node) =>
    wanted.has(node.id)
      ? { ...node, data: { ...node.data, color } }
      : node
  );
}

/**
 * Set or clear a loop marker.
 *
 * Only activities loop. A gateway that repeated would be a loop in the flow,
 * which is drawn with an edge rather than written on the element.
 */
export function setLoopMarker(
  nodes: Node[],
  nodeId: string,
  marker: 'simple' | 'multi_instance' | null
): EditResult {
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) return { nodes, rejected: 'That element is not on this map.' };
  if (!isActivityType(node.type)) {
    return { nodes, rejected: 'Only an activity can carry a loop marker.' };
  }

  return {
    nodes: nodes.map((n) => {
      if (n.id !== nodeId) return n;
      const { loop: _loop, ...rest } = dataOf(n);
      return { ...n, data: marker ? { ...rest, loop: marker } : rest };
    }),
  };
}

/** Who a message event exchanges with, outside the process. */
export function setExternalParticipant(
  nodes: Node[],
  nodeId: string,
  name: string
): EditResult {
  const cleaned = name.trim();
  return {
    nodes: nodes.map((n) => {
      if (n.id !== nodeId) return n;
      const { external_participant: _party, ...rest } = dataOf(n);
      return {
        ...n,
        data: cleaned ? { ...rest, external_participant: cleaned } : rest,
      };
    }),
  };
}

/** Toggle whether a boundary event stops the work it sits on. */
export function toggleInterrupting(nodes: Node[], nodeId: string): EditResult {
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) return { nodes, rejected: 'That element is not on this map.' };

  if (node.type === 'event/boundary_error') {
    return {
      nodes,
      rejected:
        'An error boundary event always interrupts: an error is the work having failed.',
    };
  }

  return {
    nodes: nodes.map((n) =>
      n.id === nodeId
        ? { ...n, data: { ...dataOf(n), interrupting: dataOf(n).interrupting === false } }
        : n
    ),
  };
}

/** Where a boundary event sits relative to the activity it is attached to. */
export const BOUNDARY_OFFSET = { x: 46, y: 26 };

/**
 * Attach a boundary event to an activity.
 *
 * Refused past three, because an activity ringed with exceptions has stopped
 * communicating — which is the whole point of the map.
 */
export function addBoundaryEvent(
  nodes: Node[],
  activityId: string,
  type: string,
  newId: string
): EditResult {
  const host = nodes.find((n) => n.id === activityId);
  if (!host) return { nodes, rejected: 'That activity is not on this map.' };
  if (!isActivityType(host.type)) {
    return {
      nodes,
      rejected:
        'A boundary event can only be attached to an activity — "while this is happening" only means something for work.',
    };
  }

  const existing = boundaryCount(nodes, activityId);
  if (existing >= MAX_BOUNDARY_EVENTS) {
    return {
      nodes,
      rejected: `An activity carries at most ${MAX_BOUNDARY_EVENTS} boundary events.`,
    };
  }

  // Spaced along the activity's bottom edge, which is where BPMN puts them and
  // where they do not cover the label.
  const event: Node = {
    id: newId,
    type,
    position: {
      x: host.position.x + BOUNDARY_OFFSET.x * existing,
      y: host.position.y + BOUNDARY_OFFSET.y,
    },
    data: { label: '', attachedToNodeId: activityId, interrupting: true },
  };

  return { nodes: [...nodes, event] };
}

/**
 * Splice an element into a flow line.
 *
 * The line becomes two: source → new → target. Labels stay on the first half,
 * because a label on a flow line describes the condition that led out of the
 * source, and inserting something after that has not changed the condition.
 */
export function insertOnEdge(
  nodes: Node[],
  edges: Edge[],
  edgeId: string,
  type: string,
  newId: string,
  label: string
): EditResult {
  const edge = edges.find((e) => e.id === edgeId);
  if (!edge) return { nodes, edges, rejected: 'That flow line is not on this map.' };

  const source = nodes.find((n) => n.id === edge.source);
  const target = nodes.find((n) => n.id === edge.target);
  if (!source || !target) {
    return { nodes, edges, rejected: 'That flow line has an end missing.' };
  }

  const inserted: Node = {
    id: newId,
    type,
    position: {
      x: (source.position.x + target.position.x) / 2,
      y: (source.position.y + target.position.y) / 2,
    },
    data: { label },
  };

  const rest = edges.filter((e) => e.id !== edgeId);
  return {
    nodes: [...nodes, inserted],
    edges: [
      ...rest,
      { ...edge, id: `${edgeId}-in`, target: newId },
      {
        id: `${edgeId}-out`,
        source: newId,
        target: edge.target,
        type: edge.type,
      },
    ],
  };
}

/**
 * The two paths a new gateway branches into.
 *
 * Inserting a gateway with no outgoing paths would be inserting a question
 * nobody answers, so it arrives with Yes and No already on it. The labels are
 * a starting point and are editable — plenty of decisions are not yes/no.
 */
export const GATEWAY_BRANCHES = ['Yes', 'No'] as const;

export function withGatewayBranches(
  nodes: Node[],
  edges: Edge[],
  gatewayId: string,
  makeId: (index: number) => string,
  spacing = 120
): EditResult {
  const gateway = nodes.find((n) => n.id === gatewayId);
  if (!gateway) return { nodes, edges, rejected: 'That gateway is not on this map.' };

  const created: Node[] = [];
  const branches: Edge[] = [];

  GATEWAY_BRANCHES.forEach((label, index) => {
    const id = makeId(index);
    created.push({
      id,
      type: 'activity/normal',
      position: {
        x: gateway.position.x + 220,
        y: gateway.position.y + (index - 0.5) * spacing,
      },
      data: { label: '' },
    });
    branches.push({
      id: `${gatewayId}-branch-${index}`,
      source: gatewayId,
      target: id,
      label,
      type: 'smoothstep',
    });
  });

  return { nodes: [...nodes, ...created], edges: [...edges, ...branches] };
}

/** Rename a flow line, which is how a branch condition is edited. */
export function relabelEdge(edges: Edge[], edgeId: string, label: string): Edge[] {
  return edges.map((edge) =>
    edge.id === edgeId ? { ...edge, label: label.trim() } : edge
  );
}

/** Whether adding this element would break the one-normal-start rule. */
export function wouldBreakStartRule(nodes: Node[], type: string): boolean {
  if (type !== 'event/start_normal') return false;
  return nodes.some((node) => node.type === 'event/start_normal');
}

export { isBoundaryType };
