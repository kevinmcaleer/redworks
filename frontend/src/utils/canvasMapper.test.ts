import { describe, it, expect } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { Canvas, CanvasSaveResult } from '../services/api';
import type { NodeChange } from '@xyflow/react';
import {
  applySaveResult,
  isLaneNode,
  isUserEdit,
  LANE_HEIGHT,
  laneIndexForY,
  laneNodeId,
  LANE_WIDTH,
  laneWidth,
  toFlow,
  toSavePayload,
} from './canvasMapper';
import { columnX, DEFAULT_GRID, laneTop } from './diagramGrid';

const stamps = { created_at: '2026-08-02T00:00:00Z', updated_at: '2026-08-02T00:00:00Z' };

function canvas(overrides: Partial<Canvas> = {}): Canvas {
  return {
    map_id: 'map-1',
    version: 3,
    grid: DEFAULT_GRID,
    swimlanes: [],
    milestones: [],
    nodes: [],
    edges: [],
    ...overrides,
  };
}

function apiNode(id: string, over: Partial<Canvas['nodes'][0]> = {}): Canvas['nodes'][0] {
  return {
    id,
    map_id: 'map-1',
    swimlane_id: null,
    milestone_id: null,
    parent_node_id: null,
    attached_to_node_id: null,
    linked_map_id: null,
    kind: 'activity' as const,
    subtype: 'normal',
    label: `Node ${id}`,
    description: null,
    participant: null,
    position_x: 10,
    position_y: 20,
    width: null,
    height: null,
    order_index: 0,
    pinned: false,
    custom_number: null,
    color: null,
    data: {},
    ...stamps,
    ...over,
  };
}

describe('laneIndexForY', () => {
  it('returns -1 when there are no lanes', () => {
    expect(laneIndexForY(0, 0)).toBe(-1);
  });

  it('maps a y coordinate to its band', () => {
    expect(laneIndexForY(0, 3)).toBe(0);
    expect(laneIndexForY(LANE_HEIGHT - 1, 3)).toBe(0);
    expect(laneIndexForY(LANE_HEIGHT, 3)).toBe(1);
    expect(laneIndexForY(LANE_HEIGHT * 2 + 5, 3)).toBe(2);
  });

  it('clamps above and below the available bands', () => {
    expect(laneIndexForY(-500, 2)).toBe(0);
    expect(laneIndexForY(LANE_HEIGHT * 99, 2)).toBe(1);
  });
});

describe('isUserEdit', () => {
  // Regression: React Flow measures nodes on mount, which used to mark a
  // freshly loaded map dirty and autosave it for no reason.
  it('ignores the mount-time dimensions measurement', () => {
    const change = {
      type: 'dimensions',
      id: 'n1',
      dimensions: { width: 100, height: 40 },
    } as unknown as NodeChange;

    expect(isUserEdit(change)).toBe(false);
  });

  it('ignores selection', () => {
    expect(isUserEdit({ type: 'select', id: 'n1', selected: true } as NodeChange)).toBe(false);
  });

  it('ignores a position change mid-drag, but takes it at drag end', () => {
    const dragging = {
      type: 'position',
      id: 'n1',
      position: { x: 1, y: 2 },
      dragging: true,
    } as NodeChange;
    const dropped = { ...dragging, dragging: false } as NodeChange;

    expect(isUserEdit(dragging)).toBe(false);
    expect(isUserEdit(dropped)).toBe(true);
  });

  it.each(['add', 'remove', 'replace'])('treats %s as an edit', (type) => {
    expect(isUserEdit({ type, id: 'n1' } as unknown as NodeChange)).toBe(true);
  });
});

describe('toFlow', () => {
  it('returns just the version for an empty canvas', () => {
    const flow = toFlow(canvas());

    expect(flow.nodes).toEqual([]);
    expect(flow.edges).toEqual([]);
    expect(flow.version).toBe(3);
  });

  it('converts nodes to React Flow shape', () => {
    const flow = toFlow(
      canvas({ nodes: [apiNode('n1', { position_x: 5, position_y: 7, label: 'Review' })] })
    );

    expect(flow.nodes[0]).toMatchObject({
      id: 'n1',
      type: 'activity/normal',
      position: { x: 5, y: 7 },
      data: { label: 'Review' },
    });
  });

  it('preserves a node’s data payload alongside its label', () => {
    const flow = toFlow(canvas({ nodes: [apiNode('n1', { data: { colour: 'red' } })] }));

    expect(flow.nodes[0].data).toMatchObject({ colour: 'red', label: 'Node n1' });
  });

  it('carries the outline fields the diagram does not draw', () => {
    /**
     * The diagram has no idea what a milestone is, but its save replaces the
     * whole map. Dropping these would move every activity out of its milestone
     * the first time anyone opened the diagram view.
     */
    const flow = toFlow(
      canvas({
        milestones: [
          {
            id: 'm1',
            map_id: 'map-1',
            name: 'Capture',
            color: null,
            order_index: 0,
            ...stamps,
          },
        ],
        nodes: [apiNode('n1', { milestone_id: 'm1', parent_node_id: null, order_index: 2 })],
      })
    );

    expect(flow.milestones).toHaveLength(1);
    expect(flow.nodes[0].data).toMatchObject({ milestoneId: 'm1', orderIndex: 2 });

    const payload = toSavePayload(flow.nodes, flow.edges, flow.version, flow.milestones);
    expect(payload.milestones).toEqual([
      { local_id: 'm1', name: 'Capture', color: null, order_index: 0 },
    ]);
    expect(payload.nodes[0].milestone_local_id).toBe('m1');
    expect(payload.nodes[0].order_index).toBe(2);
  });

  it('drops a reference to something the payload does not carry', () => {
    /**
     * References are by local id within the payload, and the server rejects
     * the whole save over one it cannot resolve.
     */
    const flow = toFlow(
      canvas({ nodes: [apiNode('n1', { milestone_id: 'deleted-milestone' })] })
    );

    const payload = toSavePayload(flow.nodes, flow.edges, flow.version, flow.milestones);

    expect(payload.nodes[0].milestone_local_id).toBeNull();
  });

  it('renders a null label as an empty string', () => {
    const flow = toFlow(canvas({ nodes: [apiNode('n1', { label: null })] }));

    expect(flow.nodes[0].data.label).toBe('');
  });

  it('orders lanes by order_index and stacks them into bands', () => {
    const flow = toFlow(
      canvas({
        swimlanes: [
          { id: 'b', map_id: 'map-1', name: 'Second', role: null, color: null, order_index: 1, ...stamps },
          { id: 'a', map_id: 'map-1', name: 'First', role: null, color: null, order_index: 0, ...stamps },
        ],
      })
    );

    expect(flow.nodes.map((n) => n.data.label)).toEqual(['First', 'Second']);
    expect(flow.nodes[0].position.y).toBe(0);
    expect(flow.nodes[1].position.y).toBe(LANE_HEIGHT);
  });

  it('puts lanes before elements so they paint behind', () => {
    const flow = toFlow(
      canvas({
        swimlanes: [
          { id: 'a', map_id: 'map-1', name: 'Lane', role: null, color: null, order_index: 0, ...stamps },
        ],
        nodes: [apiNode('n1')],
      })
    );

    expect(isLaneNode(flow.nodes[0])).toBe(true);
    expect(isLaneNode(flow.nodes[1])).toBe(false);
  });

  it('converts edges, keeping labels', () => {
    const flow = toFlow(
      canvas({
        edges: [
          {
            id: 'e1',
            map_id: 'map-1',
            source_node_id: 'n1',
            target_node_id: 'n2',
            label: 'Yes',
            edge_type: 'default',
            waypoints: [],
            source_handle: null,
            target_handle: null,
            ...stamps,
          },
        ],
      })
    );

    expect(flow.edges[0]).toMatchObject({ id: 'e1', source: 'n1', target: 'n2', label: 'Yes' });
  });
});

describe('toSavePayload', () => {
  const lane = (id: string, y: number, label: string): Node => ({
    id: laneNodeId(id),
    type: 'swimlane',
    position: { x: 0, y },
    data: { label, color: null, role: null, orderIndex: 0 },
  });

  const task = (id: string, y: number): Node => ({
    id,
    type: 'task',
    position: { x: 100, y },
    data: { label: `Task ${id}` },
  });

  it('separates lanes from elements', () => {
    const payload = toSavePayload([lane('l1', 0, 'Ops'), task('n1', 10)], [], 1);

    expect(payload.swimlanes).toHaveLength(1);
    expect(payload.nodes).toHaveLength(1);
    expect(payload.nodes[0].local_id).toBe('n1');
  });

  it('sends the current client id as the local id', () => {
    const payload = toSavePayload([task('n1', 0)], [], 1);

    expect(payload.nodes[0].local_id).toBe('n1');
  });

  it('renumbers lane order_index from their vertical position', () => {
    const payload = toSavePayload(
      [lane('b', LANE_HEIGHT, 'Second'), lane('a', 0, 'First')],
      [],
      1
    );

    expect(payload.swimlanes.map((l) => [l.name, l.order_index])).toEqual([
      ['First', 0],
      ['Second', 1],
    ]);
  });

  it('assigns a node to the lane it sits in', () => {
    const payload = toSavePayload(
      [lane('a', 0, 'First'), lane('b', LANE_HEIGHT, 'Second'), task('n1', LANE_HEIGHT + 20)],
      [],
      1
    );

    expect(payload.nodes[0].swimlane_local_id).toBe(laneNodeId('b'));
  });

  it('leaves a node unassigned when there are no lanes', () => {
    const payload = toSavePayload([task('n1', 0)], [], 1);

    expect(payload.nodes[0].swimlane_local_id).toBeNull();
  });

  it('separates the label from the rest of the data payload', () => {
    const node: Node = {
      id: 'n1',
      type: 'task',
      position: { x: 0, y: 0 },
      data: { label: 'Review', colour: 'red' },
    };

    const payload = toSavePayload([node], [], 1);

    expect(payload.nodes[0].label).toBe('Review');
    expect(payload.nodes[0].data).toEqual({ colour: 'red' });
  });

  it('carries the version through', () => {
    expect(toSavePayload([], [], 7).version).toBe(7);
  });

  it('maps edges to local ids', () => {
    const edge: Edge = { id: 'e1', source: 'n1', target: 'n2', label: 'Yes' };

    const payload = toSavePayload([task('n1', 0), task('n2', 0)], [edge], 1);

    expect(payload.edges[0]).toMatchObject({
      local_id: 'e1',
      source_local_id: 'n1',
      target_local_id: 'n2',
      label: 'Yes',
      edge_type: 'default',
    });
  });

  it('falls back to a generated lane name when the label is empty', () => {
    const unnamed: Node = {
      id: laneNodeId('x'),
      type: 'swimlane',
      position: { x: 0, y: 0 },
      data: { label: '' },
    };

    expect(toSavePayload([unnamed], [], 1).swimlanes[0].name).toBe('Lane 1');
  });
});

describe('applySaveResult', () => {
  const result: CanvasSaveResult = {
    map_id: 'map-1',
    version: 4,
    swimlane_ids: { [laneNodeId('old-lane')]: 'server-lane' },
    milestone_ids: {},
    node_ids: { 'new-abc': 'server-node-1', n2: 'server-node-2' },
    edge_ids: { 'new-edge': 'server-edge' },
  };

  it('rewrites node ids to the server’s', () => {
    const nodes: Node[] = [
      { id: 'new-abc', type: 'task', position: { x: 0, y: 0 }, data: {} },
    ];

    expect(applySaveResult(nodes, [], result).nodes[0].id).toBe('server-node-1');
  });

  it('rewrites lane ids, keeping the lane prefix', () => {
    const nodes: Node[] = [
      { id: laneNodeId('old-lane'), type: 'swimlane', position: { x: 0, y: 0 }, data: {} },
    ];

    expect(applySaveResult(nodes, [], result).nodes[0].id).toBe(laneNodeId('server-lane'));
  });

  it('rewrites an edge and both of its endpoints', () => {
    const edges: Edge[] = [{ id: 'new-edge', source: 'new-abc', target: 'n2' }];

    expect(applySaveResult([], edges, result).edges[0]).toMatchObject({
      id: 'server-edge',
      source: 'server-node-1',
      target: 'server-node-2',
    });
  });

  it('leaves ids the server did not mention untouched', () => {
    const nodes: Node[] = [
      { id: 'unmapped', type: 'task', position: { x: 0, y: 0 }, data: {} },
    ];

    expect(applySaveResult(nodes, [], result).nodes[0].id).toBe('unmapped');
  });

  it('preserves everything except the id', () => {
    const nodes: Node[] = [
      { id: 'n2', type: 'decision', position: { x: 9, y: 8 }, data: { label: 'Ok?' } },
    ];

    expect(applySaveResult(nodes, [], result).nodes[0]).toMatchObject({
      type: 'decision',
      position: { x: 9, y: 8 },
      data: { label: 'Ok?' },
    });
  });
});

describe('bringing strays back on load', () => {
  const lane = (id: string, order: number) => ({
    id,
    map_id: 'map-1',
    name: `Lane ${order}`,
    role: null,
    color: null,
    order_index: order,
    ...stamps,
  });
  const milestone = (id: string, order: number) => ({
    id,
    map_id: 'map-1',
    name: `Stage ${order}`,
    color: null,
    order_index: order,
    ...stamps,
  });

  function loaded(x: number, y: number) {
    const flow = toFlow(
      canvas({
        swimlanes: [lane('l1', 0), lane('l2', 1)],
        milestones: [milestone('m1', 0), milestone('m2', 1)],
        nodes: [apiNode('n1', { position_x: x, position_y: y })],
      })
    );
    return flow.nodes.find((node) => node.id === 'n1')!;
  }

  it('keeps an element that reaches past the milestones, and widens the grid instead', () => {
    /**
     * Placement was unbounded to the right before this, so existing maps hold
     * activities beyond their milestones — and a map with no milestones at all
     * is ordinary. Yanking them back to the milestone edge would collapse a
     * real layout and then save it, which is worse than the sprawl. The grid
     * grows to contain them instead, and the viewport grows with it.
     */
    const far = 40 * DEFAULT_GRID.column_width;

    expect(loaded(far, 0).position.x).toBe(far);
  });

  it('pulls one below the last lane back into it', () => {
    const node = loaded(columnX(1, DEFAULT_GRID), 99999);

    expect(node.position.y).toBe(laneTop(1, DEFAULT_GRID));
  });

  it('leaves an element that is already in the grid untouched', () => {
    const at = { x: columnX(1, DEFAULT_GRID), y: laneTop(1, DEFAULT_GRID) };

    const node = loaded(at.x, at.y);

    expect(node.position).toEqual(at);
  });
});

describe('lane band width', () => {
  it('is as wide as the grid, not an arbitrary constant', () => {
    /**
     * Fit-to-view frames the widest thing on the canvas. A band wider than the
     * diagram pushed the diagram itself off the left edge.
     */
    expect(laneWidth(DEFAULT_GRID, 3)).toBe(5 * DEFAULT_GRID.column_width);
  });

  it('leaves room for the event columns at either end', () => {
    expect(laneWidth(DEFAULT_GRID, 0)).toBe(2 * DEFAULT_GRID.column_width);
  });

  it('falls back when there is no grid to measure against', () => {
    expect(laneWidth(undefined, 3)).toBe(LANE_WIDTH);
  });

  it('sizes the bands it builds from the canvas it was given', () => {
    const flow = toFlow(
      canvas({
        swimlanes: [
          { id: 'a', map_id: 'map-1', name: 'Ops', role: null, color: null, order_index: 0, ...stamps },
        ],
        milestones: [
          { id: 'm1', map_id: 'map-1', name: 'Capture', color: null, order_index: 0, ...stamps },
        ],
      })
    );

    expect(flow.nodes[0].style?.width).toBe(3 * DEFAULT_GRID.column_width);
  });
});

describe('reading a node’s lane on save', () => {
  it('uses the grid’s lane height, not the default', () => {
    /**
     * Bands grow to hold their fullest cell. Assuming 180 put every node below
     * the first over-height band into the wrong participant's lane — silently,
     * on every save.
     */
    const tall = { ...DEFAULT_GRID, lane_height: 340 };

    // y = 400 is inside the second band when bands are 340 tall, and inside
    // the third when they are 180.
    expect(laneIndexForY(400, 3, tall.lane_height)).toBe(1);
    expect(laneIndexForY(400, 3)).toBe(2);
  });

  it('assigns the lane the node is actually sitting in', () => {
    const tall = { ...DEFAULT_GRID, lane_height: 340 };
    const lanes: Node[] = [0, 1, 2].map((index) => ({
      id: laneNodeId(`l${index}`),
      type: 'swimlane',
      position: { x: 0, y: index * tall.lane_height },
      data: { label: `Lane ${index}`, color: null, role: null, orderIndex: index },
    }));
    const activity: Node = {
      id: 'a',
      type: 'activity/normal',
      position: { x: 310, y: 400 },
      data: { label: 'Ask the warehouse' },
    };

    const payload = toSavePayload([...lanes, activity], [], 1, [], tall);

    expect(payload.nodes[0].swimlane_local_id).toBe(laneNodeId('l1'));
  });
});
