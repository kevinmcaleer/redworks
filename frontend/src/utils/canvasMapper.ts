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
import { clampToGrid, DEFAULT_GRID, gridLastColumn } from './diagramGrid';

/**
 * Height of one swimlane band on the canvas.
 *
 * Lane membership is derived from a node's y position rather than stored
 * separately, so dragging a node into a band is the act of assigning it.
 * Roadmap 06 (#26) replaces this with the full Blueworks constrained grid and
 * participant coupling; until then, bands are the honest minimum.
 */
export const LANE_HEIGHT = 180;

/**
 * How wide a lane band is when there is no grid to measure against.
 *
 * A band should be as wide as the diagram: the milestone columns plus the two
 * event columns bracketing them. It used to be a flat 2400, which made every
 * band far wider than its contents — and since fit-to-view frames the widest
 * thing on the canvas, that pushed the actual diagram off the left edge.
 */
export const LANE_WIDTH = 2400;

export function laneWidth(
  grid: { column_width: number } | undefined,
  milestoneCount: number
): number {
  if (!grid) return LANE_WIDTH;
  return (milestoneCount + 2) * grid.column_width;
}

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
 * Whether a node is part of the grid the diagram is drawn on rather than part
 * of the process.
 *
 * Milestone columns are painted as React Flow nodes because that is how you get
 * something behind the canvas that pans and zooms with it. They are decoration
 * derived from the milestones, so a save must not send them back as elements.
 */
export function isGridNode(node: Node): boolean {
  return node.type === 'swimlane' || node.type === 'milestone-column';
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

/**
 * Which lane a y coordinate falls into, clamped to the available bands.
 *
 * `laneHeight` is not optional in spirit: bands grow to hold their fullest
 * cell, so assuming the default silently reassigns every node below the first
 * over-height band to the wrong participant. The default exists only for the
 * pre-diagram canvas, which has no grid.
 */
export function laneIndexForY(
  y: number,
  laneCount: number,
  laneHeight = LANE_HEIGHT
): number {
  if (laneCount === 0) return -1;
  const index = Math.floor(y / laneHeight);
  return Math.min(Math.max(index, 0), laneCount - 1);
}

function laneToNode(
  lane: Swimlane,
  index: number,
  laneHeight = LANE_HEIGHT,
  width = LANE_WIDTH
): Node {
  return {
    id: laneNodeId(lane.id),
    type: 'swimlane',
    position: { x: 0, y: index * laneHeight },
    draggable: false,
    selectable: true,
    deletable: true,
    zIndex: -1,
    style: { width, height: laneHeight },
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
      // Read and written by the diagram: the lane an activity belongs to is
      // derived from its participant, and a pin survives Reset Layout.
      participant: node.participant ?? '',
      customNumber: node.custom_number ?? '',
      // The analysis colour the legend explains (Roadmap 13).
      color: node.color ?? null,
      swimlaneId: node.swimlane_id,
      pinned: node.pinned,
      // The activity a boundary event sits on. Carried in data because React
      // Flow has no notion of one node belonging to another.
      attachedToNodeId: node.attached_to_node_id,
      // The process this step calls. Carried — and sent back — because the
      // canvas save replaces the whole map: a link left out of the payload
      // would be cleared by the act of saving anything else.
      linkedMapId: node.linked_map_id,
      // How many problems are recorded against it, so the element can be
      // marked. Read-only: the count is the server's, derived from the
      // problems themselves, and is never sent back.
      problemCount: node.problem_count ?? 0,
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
    ...(edge.source_handle ? { sourceHandle: edge.source_handle } : {}),
    ...(edge.target_handle ? { targetHandle: edge.target_handle } : {}),
    // Orthogonal rather than the default curve. On a lane-and-column grid a
    // bezier cuts diagonally across bands it has nothing to do with, which
    // reads as a connection to whatever it passes over.
    type: 'smoothstep',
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
  // The server reports the geometry it lays out on, so the bands land exactly
  // where the nodes were placed rather than a few pixels off.
  const laneHeight = canvas.grid?.lane_height ?? LANE_HEIGHT;
  // A canvas can arrive without geometry; the rest of this function has always
  // defended against that and the grid maths must too.
  const grid = canvas.grid ?? DEFAULT_GRID;
  const milestoneCount = (canvas.milestones ?? []).length;
  // The edge is the milestones or the work, whichever reaches further, so a
  // map whose activities outrun its milestones keeps its layout.
  const lastColumn = gridLastColumn(
    milestoneCount,
    canvas.nodes.map((node) => ({ x: node.position_x })),
    grid
  );
  const width = (lastColumn + 1) * grid.column_width;
  // Anything outside the grid is brought back on load. A node stranded past
  // the edge — left behind when its milestone was deleted, say — would
  // otherwise sit where the bounded viewport cannot reach, which reads as the
  // element having vanished.
  const clamp = (node: Node): Node => ({
    ...node,
    position: clampToGrid(node.position, lanes.length, lastColumn, grid),
  });
  return {
    version: canvas.version,
    milestones: canvas.milestones ?? [],
    nodes: [
      ...lanes.map((lane, index) => laneToNode(lane, index, laneHeight, width)),
      ...canvas.nodes.map(apiNodeToFlow).map(clamp),
    ],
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
  milestones: Milestone[] = [],
  grid?: { lane_height: number }
): CanvasSaveRequest {
  const laneNodes = nodes
    .filter(isLaneNode)
    .sort((a, b) => a.position.y - b.position.y);
  // Grid decoration is not part of the process and must not be saved as if it
  // were: a milestone column sent as a node would come back as an activity.
  const elementNodes = nodes.filter((n) => !isGridNode(n));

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
      const {
        label,
        milestoneId,
        parentNodeId,
        orderIndex,
        participant,
        customNumber,
        color,
        // Numbers computed for display are derived, so they are never sent back.
        number: _number,
        numberClash: _numberClash,
        // Analyze overlays are lenses, not content.
        analyzeRatio: _analyzeRatio,
        analyzeDisplay: _analyzeDisplay,
        // Pulled out but not sent: the lane is derived from the node's
        // position, so writing the remembered id into `data` as well would
        // leave two answers to one question.
        swimlaneId: _swimlaneId,
        pinned,
        attachedToNodeId,
        linkedMapId,
        problemCount: _problemCount,
        ...rest
      } = node.data as {
        label?: unknown;
        milestoneId?: unknown;
        parentNodeId?: unknown;
        orderIndex?: unknown;
        participant?: unknown;
        customNumber?: unknown;
        color?: unknown;
        number?: unknown;
        numberClash?: unknown;
        analyzeRatio?: unknown;
        analyzeDisplay?: unknown;
        swimlaneId?: unknown;
        pinned?: unknown;
        attachedToNodeId?: unknown;
        linkedMapId?: unknown;
        problemCount?: unknown;
      };
      const laneIndex = laneIndexForY(
        node.position.y,
        laneLocalIds.length,
        grid?.lane_height ?? LANE_HEIGHT
      );
      const milestoneRef =
        typeof milestoneId === 'string' && knownMilestones.has(milestoneId)
          ? milestoneId
          : null;
      const parentRef =
        typeof parentNodeId === 'string' && presentNodes.has(parentNodeId)
          ? parentNodeId
          : null;
      // A boundary event whose activity has been deleted is no longer a
      // boundary event; sending the dangling reference would 422 the save.
      const attachedRef =
        typeof attachedToNodeId === 'string' && presentNodes.has(attachedToNodeId)
          ? attachedToNodeId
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
        participant:
          typeof participant === 'string' && participant.trim() ? participant.trim() : null,
        pinned: pinned === true,
        custom_number:
          typeof customNumber === 'string' && customNumber.trim()
            ? customNumber.trim()
            : null,
        color: typeof color === 'string' && color ? color : null,
        // The lane a node sits in still wins over the one it remembers: a
        // dragged node has physically moved, and the two must not disagree.
        swimlane_local_id: laneIndex >= 0 ? laneLocalIds[laneIndex] : null,
        milestone_local_id: milestoneRef,
        parent_local_id: parentRef,
        attached_to_local_id: attachedRef,
        linked_map_id: typeof linkedMapId === 'string' ? linkedMapId : null,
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
      source_handle: edge.sourceHandle ?? null,
      target_handle: edge.targetHandle ?? null,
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
