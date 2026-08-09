import type { Node } from '@xyflow/react';
import type { GridGeometry, Swimlane } from '../services/api';
import { isLaneNode, laneNodeId, laneWidth, type SwimlaneNodeData } from './canvasMapper';
import { laneTop } from './diagramGrid';

/**
 * Edits that move an activity between lanes, in either direction.
 *
 * The coupling is the point: a lane *is* a participant, so the two can never be
 * separately true. Dragging into a lane rewrites the Participant, and typing a
 * Participant moves the activity into that lane — creating it if it is a name
 * nobody has used yet.
 *
 * Pure functions over the flow graph, so each direction can be tested without a
 * canvas and neither can quietly diverge from the other.
 */

export interface LaneMove {
  nodes: Node[];
  /** The lane the activity ended up in, whether it existed before or not. */
  laneId: string;
}

function laneNodes(nodes: Node[]): Node[] {
  return nodes.filter(isLaneNode).sort((a, b) => a.position.y - b.position.y);
}

/** The lanes as the canvas holds them, in display order. */
export function laneNames(nodes: Node[]): string[] {
  return laneNodes(nodes).map(
    (lane) => ((lane.data as Partial<SwimlaneNodeData>).label ?? '').trim()
  ).filter(Boolean);
}

/** Every participant currently in use, for the type-ahead. */
export function knownParticipants(nodes: Node[]): string[] {
  const names = new Set<string>();
  for (const node of nodes) {
    if (isLaneNode(node)) continue;
    const participant = (node.data as { participant?: unknown }).participant;
    if (typeof participant === 'string' && participant.trim()) {
      names.add(participant.trim());
    }
  }
  for (const name of laneNames(nodes)) names.add(name);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * Drag direction: an activity landed in a lane, so it is now theirs.
 *
 * The lane's name becomes the participant, because a lane the user dropped
 * into is a statement about who does the work.
 */
export function assignLaneByDrop(
  nodes: Node[],
  nodeId: string,
  laneIndex: number
): Node[] {
  const lanes = laneNodes(nodes);
  const lane = lanes[laneIndex];
  if (!lane) return nodes;

  const participant = ((lane.data as Partial<SwimlaneNodeData>).label ?? '').trim();

  return nodes.map((node) =>
    node.id === nodeId
      ? { ...node, data: { ...node.data, participant, swimlaneId: lane.id } }
      : node
  );
}

/**
 * Typing direction: a participant was named, so the activity moves to their
 * lane — created at the bottom if this is the first time anyone has said it.
 */
export function assignParticipant(
  nodes: Node[],
  nodeId: string,
  participant: string,
  grid: GridGeometry
): LaneMove {
  const cleaned = participant.trim();
  const lanes = laneNodes(nodes);
  const existing = lanes.find(
    (lane) => ((lane.data as Partial<SwimlaneNodeData>).label ?? '').trim() === cleaned
  );

  let next = nodes;
  let lane = existing;

  if (!lane && cleaned) {
    lane = {
      id: laneNodeId(`new-${cleaned}-${lanes.length}`),
      type: 'swimlane',
      position: { x: 0, y: lanes.length * grid.lane_height },
      draggable: false,
      selectable: true,
      deletable: true,
      zIndex: -1,
      style: { width: laneWidth(grid, 0), height: grid.lane_height },
      data: {
        label: cleaned,
        color: null,
        role: null,
        orderIndex: lanes.length,
      } satisfies SwimlaneNodeData,
    };
    // Lanes paint behind, so a new one goes at the front of the list.
    next = [lane, ...nodes];
  }

  const laneIndex = lane ? laneNodes(next).findIndex((l) => l.id === lane!.id) : -1;

  return {
    laneId: lane?.id ?? '',
    nodes: next.map((node) =>
      node.id === nodeId
        ? {
            ...node,
            data: { ...node.data, participant: cleaned, swimlaneId: lane?.id ?? null },
            // Moving lanes means moving row; the column is unchanged because
            // when it happens has not changed, only who does it.
            position:
              laneIndex >= 0
                ? { x: node.position.x, y: laneTop(laneIndex, grid) }
                : node.position,
          }
        : node
    ),
  };
}

/** Toggle the pin, which is what Reset Layout respects. */
export function togglePin(nodes: Node[], nodeId: string): Node[] {
  return nodes.map((node) =>
    node.id === nodeId
      ? { ...node, data: { ...node.data, pinned: !(node.data as { pinned?: boolean }).pinned } }
      : node
  );
}

/** The lane bands as the API knows them, for anything that needs the records. */
export function lanesFromNodes(nodes: Node[], mapId: string): Swimlane[] {
  const stamp = new Date(0).toISOString();
  return laneNodes(nodes).map((lane, index) => ({
    id: lane.id,
    map_id: mapId,
    name: ((lane.data as Partial<SwimlaneNodeData>).label ?? '').trim(),
    role: null,
    color: (lane.data as Partial<SwimlaneNodeData>).color ?? null,
    order_index: index,
    created_at: stamp,
    updated_at: stamp,
  }));
}
