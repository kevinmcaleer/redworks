import type { Edge, EdgeChange, Node, NodeChange } from '@xyflow/react';
import type {
  Canvas,
  CanvasSaveRequest,
  CanvasSaveResult,
  MapEdge,
  MapNode,
  Milestone,
  Swimlane,
} from '../services/api';
import { flowType, splitFlowType } from '../components/nodes';

/**
 * Height of one swimlane band on the canvas.
 *
 * Lane membership is derived from a node's y position rather than stored
 * separately, so dragging a node into a band is the act of assigning it.
 * Roadmap 06 (#26) replaces this with the full Blueworks constrained grid and
 * participant coupling; until then, bands are the honest minimum.
 */
export const LANE_HEIGHT = 180;
export const LANE_WIDTH = 2400;

export type SwimlaneNodeData = {
  label: string;
  color: string | null;
  role: string | null;
  orderIndex: number;
};

export function laneNodeId(swimlaneId: string): string {
  return `lane:${swimlaneId}`;
}

export function isLaneNode(node: Node): boolean {
  return node.type === 'swimlane';
}

/**
 * Whether a React Flow change is something the user actually did.
 *
 * `dimensions` fires when React Flow measures nodes on mount and `select` on a
 * click; treating either as an edit marks a freshly loaded map dirty and
 * autosaves it, bumping the version for nothing. `position` is only an edit
 * once the drag ends, so dragging a node saves once rather than per frame.
 */
export function isUserEdit(change: NodeChange | EdgeChange): boolean {
  switch (change.type) {
    case 'add':
    case 'remove':
    case 'replace':
      return true;
    case 'position':
      return change.dragging === false;
    default:
      return false;
  }
}

/** Which lane a y coordinate falls into, clamped to the available bands. */
export function laneIndexForY(y: number, laneCount: number): number {
  if (laneCount === 0) return -1;
  const index = Math.floor(y / LANE_HEIGHT);
  return Math.min(Math.max(index, 0), laneCount - 1);
}

function laneToNode(lane: Swimlane, index: number): Node {
  return {
    id: laneNodeId(lane.id),
    type: 'swimlane',
    position: { x: 0, y: index * LANE_HEIGHT },
    draggable: false,
    selectable: true,
    deletable: true,
    zIndex: -1,
    style: { width: LANE_WIDTH, height: LANE_HEIGHT },
    data: {
      label: lane.name,
      color: lane.color,
      role: lane.role,
      orderIndex: lane.order_index,
    } satisfies SwimlaneNodeData,
  };
}

function apiNodeToFlow(node: MapNode): Node {
  return {
    id: node.id,
    type: flowType(node.kind, node.subtype),
    position: { x: node.position_x, y: node.position_y },
    data: {
      ...node.data,
      label: node.label ?? '',
      // Carried through the canvas untouched. The diagram does not show the
      // outline, but it saves the whole map, so dropping these would move
      // every activity out of its milestone the first time anyone opened the
      // diagram view.
      milestoneId: node.milestone_id,
      parentNodeId: node.parent_node_id,
      orderIndex: node.order_index,
    },
    ...(node.width != null && node.height != null
      ? { width: node.width, height: node.height }
      : {}),
  };
}

function apiEdgeToFlow(edge: MapEdge): Edge {
  return {
    id: edge.id,
    source: edge.source_node_id,
    target: edge.target_node_id,
    ...(edge.label ? { label: edge.label } : {}),
    data: { edgeType: edge.edge_type },
  };
}

export interface FlowCanvas {
  nodes: Node[];
  edges: Edge[];
  /**
   * Milestones are not drawn on the diagram, but the diagram's save is a full
   * replace of the map. They ride along so that saving the diagram does not
   * delete the discovery map.
   */
  milestones: Milestone[];
  version: number;
}

/** Server canvas -> React Flow. Lanes come first so they paint behind. */
export function toFlow(canvas: Canvas): FlowCanvas {
  const lanes = [...canvas.swimlanes].sort((a, b) => a.order_index - b.order_index);
  return {
    version: canvas.version,
    milestones: canvas.milestones ?? [],
    nodes: [...lanes.map(laneToNode), ...canvas.nodes.map(apiNodeToFlow)],
    edges: canvas.edges.map(apiEdgeToFlow),
  };
}

/**
 * React Flow -> a full-replace save payload.
 *
 * Every element sends its current client id as `local_id`; the server returns
 * the ids it assigned so the caller can reconcile with `applySaveResult`.
 * A node's lane is whichever band its y position sits in.
 */
export function toSavePayload(
  nodes: Node[],
  edges: Edge[],
  version: number,
  milestones: Milestone[] = []
): CanvasSaveRequest {
  const laneNodes = nodes
    .filter(isLaneNode)
    .sort((a, b) => a.position.y - b.position.y);
  const elementNodes = nodes.filter((n) => !isLaneNode(n));

  const laneLocalIds = laneNodes.map((lane) => lane.id);
  // References are by local id within this payload, so anything the payload
  // does not carry has to be dropped rather than sent dangling — the server
  // rejects the whole save over one unresolvable reference.
  const knownMilestones = new Set(milestones.map((m) => m.id));
  const presentNodes = new Set(elementNodes.map((n) => n.id));

  return {
    version,
    swimlanes: laneNodes.map((lane, index) => {
      const data = lane.data as Partial<SwimlaneNodeData>;
      return {
        local_id: lane.id,
        name: data.label || `Lane ${index + 1}`,
        role: data.role ?? null,
        color: data.color ?? null,
        order_index: index,
      };
    }),
    milestones: milestones.map((milestone, index) => ({
      local_id: milestone.id,
      name: milestone.name,
      color: milestone.color,
      order_index: milestone.order_index ?? index,
    })),
    nodes: elementNodes.map((node) => {
      const { label, milestoneId, parentNodeId, orderIndex, ...rest } =
        node.data as {
          label?: unknown;
          milestoneId?: unknown;
          parentNodeId?: unknown;
          orderIndex?: unknown;
        };
      const laneIndex = laneIndexForY(node.position.y, laneLocalIds.length);
      const milestoneRef =
        typeof milestoneId === 'string' && knownMilestones.has(milestoneId)
          ? milestoneId
          : null;
      const parentRef =
        typeof parentNodeId === 'string' && presentNodes.has(parentNodeId)
          ? parentNodeId
          : null;
      return {
        local_id: node.id,
        ...splitFlowType(node.type),
        label: typeof label === 'string' ? label : null,
        position_x: node.position.x,
        position_y: node.position.y,
        width: node.width ?? null,
        height: node.height ?? null,
        order_index: typeof orderIndex === 'number' ? orderIndex : 0,
        swimlane_local_id: laneIndex >= 0 ? laneLocalIds[laneIndex] : null,
        milestone_local_id: milestoneRef,
        parent_local_id: parentRef,
        data: rest as Record<string, unknown>,
      };
    }),
    edges: edges.map((edge) => ({
      local_id: edge.id,
      source_local_id: edge.source,
      target_local_id: edge.target,
      label: typeof edge.label === 'string' ? edge.label : null,
      edge_type:
        ((edge.data as { edgeType?: string } | undefined)?.edgeType) || 'default',
    })),
  };
}

/**
 * Rewrite client ids to the ids the server assigned.
 *
 * A full-replace save issues fresh ids for everything, so without this the
 * canvas would drift from the database and the next reload would look like a
 * different graph.
 */
export function applySaveResult(
  nodes: Node[],
  edges: Edge[],
  result: CanvasSaveResult
): { nodes: Node[]; edges: Edge[] } {
  const idFor = (localId: string): string =>
    result.node_ids[localId] ??
    (result.swimlane_ids[localId] ? laneNodeId(result.swimlane_ids[localId]) : localId);

  return {
    nodes: nodes.map((node) => ({ ...node, id: idFor(node.id) })),
    edges: edges.map((edge) => ({
      ...edge,
      id: result.edge_ids[edge.id] ?? edge.id,
      source: idFor(edge.source),
      target: idFor(edge.target),
    })),
  };
}
