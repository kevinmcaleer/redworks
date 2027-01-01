/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
  cleanup,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// The real fit maths, from the package the mocked @xyflow/react re-exports it
// from — the tests must predict what the editor asks for, not restate it.
import { getViewportForBounds } from '@xyflow/system';
import { DEFAULT_GRID } from '../utils/diagramGrid';
import type { ReactNode } from 'react';

/**
 * Pan/zoom conversion React Flow would normally apply. Chosen so a hardcoded
 * `clientX - 250` offset can never coincidentally produce the same answer
 * (issue #8).
 */
const screenToFlowPosition = vi.fn(({ x, y }: { x: number; y: number }) => ({
  x: (x - 40) / 2,
  y: (y - 15) / 2,
}));

/** What the editor asked the viewport to become — the initial fit lands here. */
const setViewport = vi.fn();

/** The viewport the editor believes it has; tests move it per scenario. */
let mockViewport = { x: 0, y: 0, zoom: 1 };
const getViewport = vi.fn(() => ({ ...mockViewport }));

// React Flow renders a real canvas with viewport measurement, which jsdom
// cannot provide. Only the drop plumbing and node list matter here.
type FlowNode = {
  id: string;
  type?: string;
  position?: { x: number; y: number };
  data?: { label?: string };
  extent?: [[number, number], [number, number]];
};

/**
 * Handed to the tests so a drag can be simulated. React Flow calls these with
 * the node at its dropped position; jsdom has no pointer physics, so the tests
 * supply that position directly.
 */
const flowHandlers: {
  onNodeDragStart?: (e: unknown, node: FlowNode) => void;
  onNodeDrag?: (e: unknown, node: FlowNode) => void;
  onNodeDragStop?: (e: unknown, node: FlowNode) => void;
  onNodeClick?: (e: unknown, node: FlowNode) => void;
  onNodeDoubleClick?: (e: unknown, node: FlowNode) => void;
  onNodeContextMenu?: (e: unknown, node: FlowNode) => void;
  onNodesChange?: (changes: { id: string; type: string; selected?: boolean }[]) => void;
  onEdgeContextMenu?: (e: unknown, edge: { id: string }) => void;
  onEdgeDoubleClick?: (e: unknown, edge: { id: string; label?: string }) => void;
  onPaneContextMenu?: (e: unknown) => void;
  onInit?: () => void;
  onConnectEnd?: (e: unknown, state: unknown) => void;
} = {};

/** The pane size the mocked store reports. */
const PANE_WIDTH = 800;
const PANE_HEIGHT = 600;

/** The bounds React Flow was handed — the canvas's edges. */
const flowExtents: {
  translateExtent?: [[number, number], [number, number]];
  nodeExtent?: [[number, number], [number, number]];
  minZoom?: number;
  maxZoom?: number;
  elevateNodesOnSelect?: boolean;
} = {};

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    children,
    nodes,
    onNodeDragStart,
    onNodeDrag,
    onNodeDragStop,
    onNodeClick,
    onNodeDoubleClick,
    onNodeContextMenu,
    onNodesChange,
    onEdgeContextMenu,
    onEdgeDoubleClick,
    onPaneContextMenu,
    onInit,
    onConnectEnd,
    translateExtent,
    nodeExtent,
    minZoom,
    maxZoom,
    elevateNodesOnSelect,
  }: {
    children?: ReactNode;
    nodes?: FlowNode[];
    onNodeDragStart?: (e: unknown, node: FlowNode) => void;
    onNodeDrag?: (e: unknown, node: FlowNode) => void;
    onNodeDragStop?: (e: unknown, node: FlowNode) => void;
    onNodeClick?: (e: unknown, node: FlowNode) => void;
    onNodeDoubleClick?: (e: unknown, node: FlowNode) => void;
    onNodeContextMenu?: (e: unknown, node: FlowNode) => void;
    onNodesChange?: (changes: { id: string; type: string; selected?: boolean }[]) => void;
    onEdgeContextMenu?: (e: unknown, edge: { id: string }) => void;
    onEdgeDoubleClick?: (e: unknown, edge: { id: string; label?: string }) => void;
    onPaneContextMenu?: (e: unknown) => void;
    onInit?: () => void;
    onConnectEnd?: (e: unknown, state: unknown) => void;
    translateExtent?: [[number, number], [number, number]];
    nodeExtent?: [[number, number], [number, number]];
    minZoom?: number;
    maxZoom?: number;
    elevateNodesOnSelect?: boolean;
  }) => {
    flowExtents.translateExtent = translateExtent;
    flowExtents.nodeExtent = nodeExtent;
    flowExtents.minZoom = minZoom;
    flowExtents.maxZoom = maxZoom;
    flowExtents.elevateNodesOnSelect = elevateNodesOnSelect;
    flowHandlers.onInit = onInit;
    flowHandlers.onNodeDragStart = onNodeDragStart;
    flowHandlers.onNodeDrag = onNodeDrag;
    flowHandlers.onNodeDragStop = onNodeDragStop;
    flowHandlers.onNodeClick = onNodeClick;
    flowHandlers.onNodeDoubleClick = onNodeDoubleClick;
    flowHandlers.onNodeContextMenu = onNodeContextMenu;
    flowHandlers.onNodesChange = onNodesChange;
    flowHandlers.onEdgeContextMenu = onEdgeContextMenu;
    flowHandlers.onEdgeDoubleClick = onEdgeDoubleClick;
    flowHandlers.onPaneContextMenu = onPaneContextMenu;
    flowHandlers.onConnectEnd = onConnectEnd;
    return (
      // The class is what the palette-drop hit test looks for under the
      // pointer, exactly as the real component carries it.
      <div data-testid="canvas" className="react-flow">
        <ul data-testid="node-list">
          {(nodes ?? []).map((n) => (
            <li
              key={n.id}
              data-type={n.type}
              data-x={n.position?.x}
              data-y={n.position?.y}
              data-extent={n.extent ? String(n.extent) : undefined}
            >
              {n.data?.label ?? n.id}
            </li>
          ))}
        </ul>
        {children}
      </div>
    );
  },
  ReactFlowProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
  useReactFlow: () => ({ screenToFlowPosition, setViewport, getViewport }),
  // The pane's measured size, which the real store supplies. A fixed size
  // keeps the band-covering maths deterministic here.
  useStore: (selector: (state: { width: number; height: number }) => unknown) =>
    selector({ width: PANE_WIDTH, height: PANE_HEIGHT }),
  getViewportForBounds,
  Controls: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ControlButton: ({
    children,
    onClick,
    title,
  }: {
    children?: ReactNode;
    onClick?: () => void;
    title?: string;
  }) => (
    <button type="button" title={title} onClick={onClick}>
      {children}
    </button>
  ),
  Background: () => null,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
  BackgroundVariant: { Dots: 'dots' },
  // Only selection is modelled: it is the one change these tests make through
  // React Flow rather than through a handler of ours, and Make-a-subprocess
  // reads it.
  applyNodeChanges: (
    changes: { id: string; type: string; selected?: boolean }[],
    nodes: FlowNode[]
  ) =>
    nodes.map((node) => {
      const change = changes.find((c) => c.id === node.id && c.type === 'select');
      return change ? { ...node, selected: change.selected } : node;
    }),
  applyEdgeChanges: (_c: unknown, edges: unknown) => edges,
  addEdge: (
    connection: { source: string; target: string },
    edges: { source: string; target: string }[]
  ) => [...edges, { id: `edge-${connection.source}-${connection.target}`, ...connection }],
}));

// The dialog has its own tests; here only which target it is opened for matters.
vi.mock('../components/details/DetailsDialog', () => ({
  default: ({ targetKind, targetId }: { targetKind: string; targetId: string }) => (
    <div data-testid="details-dialog">{`${targetKind}:${targetId}`}</div>
  ),
}));

vi.mock('mermaid', () => ({
  default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) },
}));

const get = vi.fn();
const getCanvas = vi.fn();
const saveCanvas = vi.fn();

class FakeApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
  get isConflict() {
    return this.status === 409;
  }
  get isNotFound() {
    return this.status === 404;
  }
}

const resetLayout = vi.fn();
const updateMap = vi.fn();
const convertToSubprocess = vi.fn();
const listMaps = vi.fn();

vi.mock('../services/api', () => ({
  ApiError: FakeApiError,
  mapsApi: {
    get: (...a: unknown[]) => get(...a),
    getCanvas: (...a: unknown[]) => getCanvas(...a),
    saveCanvas: (...a: unknown[]) => saveCanvas(...a),
    resetLayout: (...a: unknown[]) => resetLayout(...a),
    update: (...a: unknown[]) => updateMap(...a),
    convertToSubprocess: (...a: unknown[]) => convertToSubprocess(...a),
    list: (...a: unknown[]) => listMaps(...a),
  },
  // The editor reads the legend so its palette can say what colours mean.
  legendsApi: {
    forMap: () => Promise.resolve(null),
  },
}));

const { default: MapEditor } = await import('./MapEditor');

const theMap = {
  id: 'm1',
  organization_id: 'o1',
  team_id: null,
  parent_map_id: null,
  created_by: 'u1',
  name: 'Order Fulfilment',
  description: null,
  version: 1,
  status: 'draft',
  diagram_generated_at: null,
  show_numbering: false,
  created_at: '2026-08-02T00:00:00Z',
  updated_at: '2026-08-02T00:00:00Z',
};

const GRID = {
  column_width: 260,
  lane_height: 180,
  node_width: 160,
  node_height: 60,
  stack_spacing: 80,
  event_size: 40,
};

function canvas(over: Record<string, unknown> = {}) {
  return {
    map_id: 'm1',
    version: 1,
    grid: GRID,
    swimlanes: [],
    milestones: [],
    nodes: [],
    edges: [],
    ...over,
  };
}

function apiNode(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    map_id: 'm1',
    swimlane_id: null,
    milestone_id: null,
    parent_node_id: null,
    linked_map_id: null,
    kind: 'activity',
    subtype: 'normal',
    label: id,
    description: null,
    participant: null,
    position_x: 0,
    position_y: 0,
    width: null,
    height: null,
    order_index: 0,
    pinned: false,
    custom_number: null,
    data: {},
    created_at: '',
    updated_at: '',
    ...over,
  };
}

function apiLane(id: string, name: string, order_index: number) {
  return {
    id,
    map_id: 'm1',
    name,
    role: null,
    color: null,
    order_index,
    created_at: '',
    updated_at: '',
  };
}

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/maps/m1']}>
      <Routes>
        <Route path="/maps/:mapId" element={<MapEditor />} />
      </Routes>
    </MemoryRouter>
  );
}

/**
 * jsdom does not implement PointerEvent, so fireEvent would fall back to a
 * plain Event and silently discard clientX/clientY from the init dict. They
 * have to be defined on the event object directly.
 */
function pointerEvent(target: Document | Element, type: string, x: number, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clientX', { value: x });
  Object.defineProperty(event, 'clientY', { value: y });
  Object.defineProperty(event, 'button', { value: 0 });
  fireEvent(target, event);
}

/**
 * The palette drag as the pointer performs it: press a chip, move past the
 * click threshold, release at the drop point. jsdom has no layout, so what
 * the browser would find under the release point is supplied directly.
 */
function dropNode(type: string, clientX: number, clientY: number, over?: Element) {
  document.elementFromPoint = () => over ?? screen.getByTestId('canvas');
  pointerEvent(screen.getByTestId(`palette-${type}`), 'pointerdown', 0, 0);
  pointerEvent(document, 'pointermove', clientX, clientY);
  pointerEvent(document, 'pointerup', clientX, clientY);
}

beforeEach(() => {
  // The editor must keep working where `crypto.randomUUID` does not exist —
  // any plain-HTTP origin that is not localhost — so every add-element flow
  // here runs without it (issue: Add swimlane blanked the page there).
  vi.stubGlobal('crypto', { randomUUID: undefined });
  screenToFlowPosition.mockClear();
  setViewport.mockClear();
  getViewport.mockClear();
  mockViewport = { x: 0, y: 0, zoom: 1 };
  get.mockReset().mockResolvedValue(theMap);
  getCanvas.mockReset().mockResolvedValue(canvas());
  saveCanvas.mockReset().mockResolvedValue({
    map_id: 'm1',
    version: 2,
    swimlane_ids: {},
    milestone_ids: {},
    node_ids: {},
    edge_ids: {},
  });
  resetLayout.mockReset().mockResolvedValue(theMap);
  updateMap.mockReset().mockResolvedValue(theMap);
  convertToSubprocess.mockReset().mockResolvedValue({ id: 'sub' });
  listMaps.mockReset().mockResolvedValue([
    theMap,
    { ...theMap, id: 'm2', name: 'Credit check' },
  ]);
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  // Spies on window.prompt and friends are per-test; without this they stack
  // up and a later test sees calls an earlier one made.
  vi.restoreAllMocks();
});

async function renderLoaded() {
  const view = renderEditor();
  await screen.findByTestId('canvas');
  return view;
}

describe('MapEditor loading', () => {
  it('shows a spinner while the canvas loads', () => {
    getCanvas.mockReturnValue(new Promise(() => {}));

    renderEditor();

    expect(screen.getByText(/loading canvas/i)).toBeTruthy();
  });

  it('loads the canvas for the route’s map id', async () => {
    await renderLoaded();

    expect(getCanvas).toHaveBeenCalledWith('m1');
  });

  it('shows the map name in the toolbar', async () => {
    await renderLoaded();

    expect(screen.getByText('Order Fulfilment')).toBeTruthy();
  });

  it('renders nodes returned by the API instead of demo data', async () => {
    getCanvas.mockResolvedValue(
      canvas({
        nodes: [
          {
            id: 'n1',
            map_id: 'm1',
            swimlane_id: null,
            linked_map_id: null,
            type: 'task',
            label: 'Persisted Task',
            description: null,
            position_x: 0,
            position_y: 0,
            width: null,
            height: null,
            data: {},
            created_at: '',
            updated_at: '',
          },
        ],
      })
    );

    await renderLoaded();

    expect(screen.getByText('Persisted Task')).toBeTruthy();
    // The old hardcoded fixture must be gone.
    expect(screen.queryByText('Review Request')).toBeNull();
  });

  it('offers a retry when loading fails', async () => {
    getCanvas.mockRejectedValueOnce(new Error('Map not found'));

    renderEditor();

    expect(await screen.findByText(/map not found/i)).toBeTruthy();

    getCanvas.mockResolvedValue(canvas());
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    await screen.findByTestId('canvas');
  });
});

describe('MapEditor drag and drop', () => {
  // Issue #8 — the drop handler previously used a hardcoded offset.
  it('converts the drop point through the viewport transform', async () => {
    await renderLoaded();

    dropNode('activity/normal', 500, 300);

    expect(screenToFlowPosition).toHaveBeenCalledWith({ x: 500, y: 300 });
  });

  it('does not apply a hardcoded offset', async () => {
    await renderLoaded();

    dropNode('activity/normal', 500, 300);

    const [received] = screenToFlowPosition.mock.calls[0];
    expect(received.x).not.toBe(500 - 250);
    expect(received.y).not.toBe(300 - 100);
  });

  it('adds the dropped node to the canvas', async () => {
    await renderLoaded();

    dropNode('activity/decision', 500, 300);

    // Scoped to the canvas: the palette carries the same labels.
    const list = within(screen.getByTestId('node-list'));
    expect(await list.findByText('Decision')).toBeTruthy();
  });

  it('ignores a release outside the canvas', async () => {
    /**
     * The drag ends wherever the pointer happens to be, and letting go over
     * the toolbar or a side panel is an abandoned drag — not an insert
     * hidden behind whatever the pointer was over.
     */
    await renderLoaded();

    dropNode('activity/normal', 500, 300, document.body);

    expect(screenToFlowPosition).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('node-list')).queryByText('Task')).toBeNull();
  });

  it('treats a press without movement as a click, not a drop', async () => {
    await renderLoaded();

    pointerEvent(screen.getByTestId('palette-activity/normal'), 'pointerdown', 0, 0);
    pointerEvent(document, 'pointerup', 0, 0);

    expect(screenToFlowPosition).not.toHaveBeenCalled();
  });
});

describe('drawing a connection', () => {
  const pair = () =>
    canvas({
      swimlanes: [apiLane('l1', 'Ops', 0)],
      nodes: [
        apiNode('a', { label: 'First', swimlane_id: 'l1', position_x: 310, position_y: 60 }),
        apiNode('z', { label: 'Second', swimlane_id: 'l1', position_x: 830, position_y: 60 }),
      ],
    });

  /** Release a connection line over the element with this id, or over nothing. */
  function releaseOver(
    id: string | null,
    from: { id: string; handleType: 'source' | 'target' }
  ) {
    if (id) {
      const el = document.createElement('div');
      el.className = 'react-flow__node';
      el.setAttribute('data-id', id);
      document.elementFromPoint = () => el;
    } else {
      document.elementFromPoint = () => document.body;
    }
    // Inside act, so the edge lands in state before the save reads it.
    act(() => {
      flowHandlers.onConnectEnd!(
        { clientX: 400, clientY: 300 },
        {
          isValid: false,
          fromNode: { id: from.id },
          fromHandle: { type: from.handleType, id: null },
        }
      );
    });
  }

  async function savedEdges() {
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    return saveCanvas.mock.calls[0][1].edges;
  }

  it("a line released on an element's body flows into its beginning", async () => {
    /**
     * The handles are eight-pixel dots; a line that must end on one is a
     * game of darts. Anywhere on the element is the element.
     */
    getCanvas.mockResolvedValue(pair());
    await renderLoaded();

    releaseOver('z', { id: 'a', handleType: 'source' });

    const edges = await savedEdges();
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source_local_id: 'a', target_local_id: 'z' });
  });

  it("dragged backwards out of a target, the line leaves the element's end", async () => {
    getCanvas.mockResolvedValue(pair());
    await renderLoaded();

    releaseOver('z', { id: 'a', handleType: 'target' });

    const edges = await savedEdges();
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source_local_id: 'z', target_local_id: 'a' });
  });

  it('released on a note, it connects nothing — nobody performs a note', async () => {
    getCanvas.mockResolvedValue(
      canvas({
        swimlanes: [apiLane('l1', 'Ops', 0)],
        nodes: [
          apiNode('a', { label: 'First', swimlane_id: 'l1' }),
          apiNode('memo', { kind: 'annotation', subtype: 'text', label: 'A note' }),
        ],
      })
    );
    await renderLoaded();

    releaseOver('memo', { id: 'a', handleType: 'source' });

    expect(await savedEdges()).toHaveLength(0);
  });

  it('released on empty canvas or its own element, it connects nothing', async () => {
    getCanvas.mockResolvedValue(pair());
    await renderLoaded();

    releaseOver(null, { id: 'a', handleType: 'source' });
    releaseOver('a', { id: 'a', handleType: 'source' });

    expect(await savedEdges()).toHaveLength(0);
  });
});

describe('MapEditor saving', () => {
  it('marks unsaved changes as soon as an edit happens', async () => {
    await renderLoaded();

    dropNode('activity/normal', 100, 100);

    expect(await screen.findByText(/unsaved changes/i)).toBeTruthy();
  });

  it('saves on demand and reports success', async () => {
    await renderLoaded();
    dropNode('activity/normal', 100, 100);

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalledWith('m1', expect.anything()));
    expect(await screen.findByText(/^saved$/i)).toBeTruthy();
  });

  it('sends the dropped node in the save payload', async () => {
    await renderLoaded();
    dropNode('activity/subprocess', 100, 100);

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const payload = saveCanvas.mock.calls[0][1];
    expect(payload.nodes).toHaveLength(1);
    // The canvas carries the pair flattened; the API takes it back apart.
    expect(payload.nodes[0].kind).toBe('activity');
    expect(payload.nodes[0].subtype).toBe('subprocess');
  });

  it('adds a swimlane and includes it in the payload', async () => {
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: /\+ swimlane/i }));
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    expect(saveCanvas.mock.calls[0][1].swimlanes).toHaveLength(1);
    expect(saveCanvas.mock.calls[0][1].swimlanes[0].name).toBe('Lane 1');
  });

  it('reports a save failure', async () => {
    saveCanvas.mockRejectedValue(new Error('Server exploded'));
    await renderLoaded();
    dropNode('activity/normal', 100, 100);

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(await screen.findByText(/server exploded/i)).toBeTruthy();
  });
});

describe('MapEditor conflict recovery', () => {
  async function conflict() {
    saveCanvas.mockRejectedValue(new FakeApiError(409, 'Stale canvas: map is at version 3'));
    await renderLoaded();
    dropNode('activity/normal', 100, 100);
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await screen.findByText(/someone else saved this map first/i);
  }

  it('prompts to reload instead of silently clobbering', async () => {
    await conflict();

    expect(screen.getByText(/version 3/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /reload from server/i })).toBeTruthy();
  });

  it('reloading fetches the server copy and clears the warning', async () => {
    await conflict();
    getCanvas.mockResolvedValue(canvas({ version: 3 }));

    fireEvent.click(screen.getByRole('button', { name: /reload from server/i }));

    await waitFor(() =>
      expect(screen.queryByText(/someone else saved this map first/i)).toBeNull()
    );
  });
});

describe('the diagram grid', () => {
  const withLanes = () =>
    canvas({
      swimlanes: [apiLane('l1', 'Ops', 0), apiLane('l2', 'Finance', 1)],
      milestones: [
        { id: 'm-1', map_id: 'm1', name: 'Capture', color: null, order_index: 0, created_at: '', updated_at: '' },
      ],
      nodes: [
        apiNode('a', { label: 'Take the order', participant: 'Ops', swimlane_id: 'l1', position_x: 310, position_y: 60 }),
        apiNode('b', { label: 'Check it', participant: 'Ops', swimlane_id: 'l1', position_x: 570, position_y: 60 }),
      ],
      edges: [
        { id: 'e1', map_id: 'm1', source_node_id: 'a', target_node_id: 'b', label: null, edge_type: 'flow', waypoints: [], created_at: '', updated_at: '' },
      ],
    });

  it('draws a column band per milestone', async () => {
    getCanvas.mockResolvedValue(withLanes());

    await renderLoaded();

    const columns = screen
      .getByTestId('node-list')
      .querySelectorAll('[data-type="milestone-column"]');
    expect(columns).toHaveLength(1);
    expect(columns[0].textContent).toBe('Capture');
    // Its own extent, or the element bound would clamp the stretched band
    // upward and carry the milestone's name off the top of the grid.
    expect(columns[0].getAttribute('data-extent')).toBe(
      '-Infinity,-Infinity,Infinity,Infinity'
    );
  });

  it('keeps the grid decoration out of the save payload', async () => {
    /** A column sent as a node would come back as an activity. */
    getCanvas.mockResolvedValue(withLanes());
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const payload = saveCanvas.mock.calls[0][1];
    expect(payload.nodes.map((n: { local_id: string }) => n.local_id).sort()).toEqual([
      'a',
      'b',
    ]);
  });
});

describe('constrained moves', () => {
  const twoLanes = () =>
    canvas({
      swimlanes: [apiLane('l1', 'Ops', 0), apiLane('l2', 'Finance', 1)],
      nodes: [
        apiNode('a', { label: 'A', participant: 'Ops', swimlane_id: 'l1', position_x: 310, position_y: 60 }),
        apiNode('b', { label: 'B', participant: 'Ops', swimlane_id: 'l1', position_x: 570, position_y: 60 }),
        apiNode('c', { label: 'C', participant: 'Ops', swimlane_id: 'l1', position_x: 830, position_y: 60 }),
      ],
      edges: [
        { id: 'e1', map_id: 'm1', source_node_id: 'a', target_node_id: 'b', label: null, edge_type: 'flow', waypoints: [], created_at: '', updated_at: '' },
      ],
    });

  function nodeRow(label: string): HTMLElement {
    return within(screen.getByTestId('node-list')).getByText(label).closest('li')!;
  }

  it('accepts a move into another lane and rewrites the participant', async () => {
    getCanvas.mockResolvedValue(twoLanes());
    await renderLoaded();

    flowHandlers.onNodeDragStop!({}, { id: 'a', position: { x: 310, y: 240 } });

    await waitFor(() => expect(nodeRow('A').getAttribute('data-y')).toBe('240'));
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const moved = saveCanvas.mock.calls[0][1].nodes.find(
      (n: { local_id: string }) => n.local_id === 'a'
    );
    expect(moved.participant).toBe('Finance');
  });

  it('refuses a drop onto something it is not connected to, and says why', async () => {
    getCanvas.mockResolvedValue(twoLanes());
    await renderLoaded();

    // C sits where A would land, and A connects only to B.
    flowHandlers.onNodeDragStart!({}, { id: 'a', position: { x: 310, y: 60 } });
    flowHandlers.onNodeDragStop!({}, { id: 'a', position: { x: 830, y: 60 } });

    expect(await screen.findByText(/directly connected/i)).toBeTruthy();
  });

  it('puts a refused node back where the drag started', async () => {
    /**
     * React Flow moves a node as you drag it, so refusing a drop means
     * actively restoring it — there is nothing to simply "not apply".
     */
    getCanvas.mockResolvedValue(twoLanes());
    await renderLoaded();

    flowHandlers.onNodeDragStart!({}, { id: 'a', position: { x: 310, y: 60 } });
    flowHandlers.onNodeDragStop!({}, { id: 'a', position: { x: 830, y: 60 } });

    await waitFor(() => expect(nodeRow('A').getAttribute('data-x')).toBe('310'));
    expect(nodeRow('A').getAttribute('data-y')).toBe('60');
  });

  it('shows the positioning bar while a legal stack is being considered', async () => {
    getCanvas.mockResolvedValue(twoLanes());
    await renderLoaded();

    flowHandlers.onNodeDrag!({}, { id: 'a', position: { x: 570, y: 60 } });

    expect(await screen.findByTestId('positioning-bar')).toBeTruthy();
  });

  it('shows no bar for a move that is not stacking', async () => {
    getCanvas.mockResolvedValue(twoLanes());
    await renderLoaded();

    flowHandlers.onNodeDrag!({}, { id: 'a', position: { x: 1400, y: 60 } });

    expect(screen.queryByTestId('positioning-bar')).toBeNull();
  });
});

describe('activity properties', () => {
  const oneActivity = () =>
    canvas({
      swimlanes: [apiLane('l1', 'Ops', 0)],
      nodes: [apiNode('a', { label: 'Take the order', participant: 'Ops', swimlane_id: 'l1' })],
    });

  it('opens on click and shows the participant', async () => {
    getCanvas.mockResolvedValue(oneActivity());
    await renderLoaded();

    flowHandlers.onNodeClick!({}, { id: 'a' });

    expect(await screen.findByDisplayValue('Ops')).toBeTruthy();
  });

  it('typing a new participant creates a lane and moves the activity', async () => {
    getCanvas.mockResolvedValue(oneActivity());
    await renderLoaded();
    flowHandlers.onNodeClick!({}, { id: 'a' });

    const field = await screen.findByDisplayValue('Ops');
    fireEvent.change(field, { target: { value: 'Legal' } });
    fireEvent.blur(field);

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const payload = saveCanvas.mock.calls[0][1];
    expect(payload.swimlanes.map((l: { name: string }) => l.name)).toEqual(['Ops', 'Legal']);
    expect(
      payload.nodes.find((n: { local_id: string }) => n.local_id === 'a').participant
    ).toBe('Legal');
  });

  it('follows the activity when its new lane lands below the fold', async () => {
    /**
     * A new lane appears at the bottom of the grid, which is often off
     * screen — the move would read as the activity vanishing. The view pans
     * to the landing spot, at the same zoom, pinned inside the canvas the
     * way the opening fit is.
     */
    getCanvas.mockResolvedValue(oneActivity());
    await renderLoaded();
    flowHandlers.onNodeClick!({}, { id: 'a' });
    mockViewport = { x: 0, y: 0, zoom: 2.5 };

    const field = await screen.findByDisplayValue('Ops');
    fireEvent.change(field, { target: { value: 'Legal' } });
    fireEvent.blur(field);

    expect(setViewport).toHaveBeenCalledWith({ x: 0, y: -375, zoom: 2.5 });
  });

  it('leaves the view alone when the landing lane is already on screen', async () => {
    getCanvas.mockResolvedValue(oneActivity());
    await renderLoaded();
    flowHandlers.onNodeClick!({}, { id: 'a' });

    const field = await screen.findByDisplayValue('Ops');
    fireEvent.change(field, { target: { value: 'Legal' } });
    fireEvent.blur(field);

    expect(setViewport).not.toHaveBeenCalled();
  });

  it('selection must not lift a lane over the activities inside it', async () => {
    /**
     * React Flow raises a selected node above everything. For a lane that
     * means covering every activity it holds — each further click hits the
     * lane again and the diagram reads as dead.
     */
    getCanvas.mockResolvedValue(oneActivity());
    await renderLoaded();

    expect(flowExtents.elevateNodesOnSelect).toBe(false);
  });

  it('pins an activity so Reset Layout will leave it alone', async () => {
    getCanvas.mockResolvedValue(oneActivity());
    await renderLoaded();
    flowHandlers.onNodeClick!({}, { id: 'a' });

    fireEvent.click(await screen.findByRole('button', { name: /pin activity/i }));

    expect(await screen.findByRole('button', { name: /unpin/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    expect(
      saveCanvas.mock.calls[0][1].nodes.find((n: { local_id: string }) => n.local_id === 'a')
        .pinned
    ).toBe(true);
  });

  it('stays shut for a note, which nobody performs', async () => {
    getCanvas.mockResolvedValue(
      canvas({
        nodes: [apiNode('n1', { kind: 'annotation', subtype: 'text', label: 'A note' })],
      })
    );
    await renderLoaded();

    flowHandlers.onNodeClick!({}, { id: 'n1' });

    expect(screen.queryByLabelText('Activity properties')).toBeNull();
  });
});

describe('writing a note', () => {
  const oneNote = () =>
    canvas({
      nodes: [apiNode('n1', { kind: 'annotation', subtype: 'text', label: '' })],
    });

  it('double-clicking it asks for the text, as the note itself says', async () => {
    getCanvas.mockResolvedValue(oneNote());
    await renderLoaded();
    vi.spyOn(window, 'prompt').mockReturnValue('Manual until the WMS lands');

    flowHandlers.onNodeDoubleClick!({}, { id: 'n1', type: 'annotation/text' });

    expect(await screen.findByText('Manual until the WMS lands')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    expect(
      saveCanvas.mock.calls[0][1].nodes.find((n: { local_id: string }) => n.local_id === 'n1')
        .label
    ).toBe('Manual until the WMS lands');
  });

  it('leaves the note alone when the prompt is cancelled', async () => {
    getCanvas.mockResolvedValue(oneNote());
    await renderLoaded();
    vi.spyOn(window, 'prompt').mockReturnValue(null);

    flowHandlers.onNodeDoubleClick!({}, { id: 'n1', type: 'annotation/text' });

    expect(screen.queryByRole('button', { name: /^save$/i })).toBeTruthy();
    expect(saveCanvas).not.toHaveBeenCalled();
  });

  it('does not fire for a flow element, which is named on the discovery map', async () => {
    getCanvas.mockResolvedValue(
      canvas({ nodes: [apiNode('a', { label: 'Take the order' })] })
    );
    await renderLoaded();
    const asked = vi.spyOn(window, 'prompt').mockReturnValue('Something else');

    flowHandlers.onNodeDoubleClick!({}, { id: 'a', type: 'activity/normal' });

    expect(asked).not.toHaveBeenCalled();
  });
});

describe('undo and redo', () => {
  it('reverts the last edit and reapplies it', async () => {
    await renderLoaded();
    const list = within(screen.getByTestId('node-list'));

    dropNode('activity/normal', 500, 300);
    expect(await list.findByText('Task')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^undo$/i }));
    await waitFor(() => expect(list.queryByText('Task')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: /^redo$/i }));
    expect(await list.findByText('Task')).toBeTruthy();
  });

  it('responds to Ctrl+Z and Ctrl+Shift+Z', async () => {
    await renderLoaded();
    const list = within(screen.getByTestId('node-list'));
    dropNode('activity/normal', 500, 300);
    await list.findByText('Task');

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(list.queryByText('Task')).toBeNull());

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(await list.findByText('Task')).toBeTruthy();
  });

  it('walks back across ten edits', async () => {
    await renderLoaded();
    const list = within(screen.getByTestId('node-list'));

    for (let i = 0; i < 10; i += 1) dropNode('activity/normal', 100 + i, 100);
    await waitFor(() => expect(list.getAllByText('Task')).toHaveLength(10));

    for (let i = 0; i < 10; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: /^undo$/i }));
    }

    await waitFor(() => expect(list.queryAllByText('Task')).toHaveLength(0));
  });

  it('offers nothing to undo on a freshly loaded map', async () => {
    await renderLoaded();

    expect(screen.getByRole('button', { name: /^undo$/i })).toHaveProperty(
      'disabled',
      true
    );
  });
});

describe('reset layout', () => {
  it('is offered on the canvas right-click menu and asks the server', async () => {
    await renderLoaded();

    flowHandlers.onPaneContextMenu!({ preventDefault: () => {}, clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole('menuitem', { name: /reset layout/i }));

    await waitFor(() => expect(resetLayout).toHaveBeenCalledWith('m1'));
  });

  it('saves before resetting, so the server lays out what is on screen', async () => {
    await renderLoaded();
    dropNode('activity/normal', 500, 300);

    flowHandlers.onPaneContextMenu!({ preventDefault: () => {}, clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole('menuitem', { name: /reset layout/i }));

    await waitFor(() => expect(resetLayout).toHaveBeenCalled());
    expect(saveCanvas).toHaveBeenCalled();
    expect(saveCanvas.mock.invocationCallOrder[0]).toBeLessThan(
      resetLayout.mock.invocationCallOrder[0]
    );
  });
});

describe('the full element vocabulary', () => {
  function nodeRow(label: string): HTMLElement {
    return within(screen.getByTestId('node-list')).getByText(label).closest('li')!;
  }

  it('offers every task, gateway and event type in the palette', async () => {
    await renderLoaded();

    for (const type of [
      'activity/normal',
      'activity/decision',
      'activity/user',
      'activity/service',
      'activity/robot',
      'gateway/exclusive',
      'gateway/parallel',
      'gateway/inclusive',
      'event/start_message',
      'event/start_timer',
      'event/intermediate_timer',
      'event/end_error',
    ]) {
      expect(screen.getByTestId(`palette-${type}`)).toBeTruthy();
    }
  });

  it('leaves the kinds chosen on the process map out of the palette', async () => {
    await renderLoaded();

    expect(screen.queryByTestId('palette-activity/wait')).toBeNull();
  });

  it('leaves boundary events out of the palette', async () => {
    /** They attach to an activity; one dropped on empty canvas is not a thing. */
    await renderLoaded();

    expect(screen.queryByTestId('palette-event/boundary_timer')).toBeNull();
  });

  it('a dropped gateway arrives with Yes and No paths', async () => {
    /** A gateway with no outgoing paths is a question nobody answers. */
    await renderLoaded();

    dropNode('gateway/exclusive', 500, 300);

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const payload = saveCanvas.mock.calls[0][1];
    expect(payload.edges.map((e: { label: string }) => e.label).sort()).toEqual([
      'No',
      'Yes',
    ]);
  });

  it('refuses a second normal start before the server has to', async () => {
    getCanvas.mockResolvedValue(
      canvas({ nodes: [apiNode('s', { kind: 'event', subtype: 'start_normal' })] })
    );
    await renderLoaded();

    dropNode('event/start_normal', 500, 300);

    expect(await screen.findByText(/one normal start/i)).toBeTruthy();
  });

  it('changes an element’s type in place from its right-click menu', async () => {
    getCanvas.mockResolvedValue(
      canvas({ nodes: [apiNode('a', { label: 'Review' })] })
    );
    await renderLoaded();

    flowHandlers.onNodeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: 'a' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /change to user/i }));

    await waitFor(() => expect(nodeRow('Review').getAttribute('data-type')).toBe('activity/user'));
  });

  it('sets a loop marker from the right-click menu, and it reaches the save', async () => {
    getCanvas.mockResolvedValue(canvas({ nodes: [apiNode('a', { label: 'Chase' })] }));
    await renderLoaded();

    flowHandlers.onNodeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: 'a' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /multi-instance/i }));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    expect(saveCanvas.mock.calls[0][1].nodes[0].data.loop).toBe('multi_instance');
  });

  it('offers no loop marker on a gateway', async () => {
    getCanvas.mockResolvedValue(
      canvas({ nodes: [apiNode('g', { kind: 'gateway', subtype: 'exclusive' })] })
    );
    await renderLoaded();

    flowHandlers.onNodeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: 'g' }
    );

    await screen.findByRole('menu');
    expect(screen.queryByRole('menuitem', { name: /loop/i })).toBeNull();
  });

  it('attaches a boundary event to an activity, and refuses a fourth', async () => {
    getCanvas.mockResolvedValue(canvas({ nodes: [apiNode('a', { label: 'Review' })] }));
    await renderLoaded();

    for (let i = 0; i < 3; i += 1) {
      flowHandlers.onNodeContextMenu!(
        { preventDefault: () => {}, clientX: 10, clientY: 10 },
        { id: 'a' }
      );
      fireEvent.click(await screen.findByRole('menuitem', { name: /attach timer event/i }));
    }

    flowHandlers.onNodeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: 'a' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /attach timer event/i }));

    expect(await screen.findByText(/at most 3 boundary events/i)).toBeTruthy();
  });

  it('inserts an element on a flow line, splitting it in two', async () => {
    getCanvas.mockResolvedValue(
      canvas({
        nodes: [apiNode('a', { label: 'A' }), apiNode('b', { label: 'B', position_x: 200 })],
        edges: [
          {
            id: 'e1',
            map_id: 'm1',
            source_node_id: 'a',
            target_node_id: 'b',
            label: 'Yes',
            edge_type: 'flow',
            waypoints: [],
            created_at: '',
            updated_at: '',
          },
        ],
      })
    );
    await renderLoaded();

    flowHandlers.onEdgeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: 'e1' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /insert user/i }));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const payload = saveCanvas.mock.calls[0][1];
    expect(payload.nodes).toHaveLength(3);
    expect(payload.edges).toHaveLength(2);
  });
});

describe('branch labels', () => {
  const branched = () =>
    canvas({
      nodes: [
        apiNode('g', { kind: 'gateway', subtype: 'exclusive', label: 'Approved?' }),
        apiNode('a', { label: 'Ship it', position_x: 200 }),
      ],
      edges: [
        {
          id: 'e1',
          map_id: 'm1',
          source_node_id: 'g',
          target_node_id: 'a',
          label: 'Yes',
          edge_type: 'flow',
          waypoints: [],
          created_at: '',
          updated_at: '',
        },
      ],
    });

  it('renames a path from its right-click menu', async () => {
    /** Plenty of decisions are not yes/no, so the labels are a starting point. */
    vi.spyOn(window, 'prompt').mockReturnValue('Under £500');
    getCanvas.mockResolvedValue(branched());
    await renderLoaded();

    flowHandlers.onEdgeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: 'e1' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /label this path/i }));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    expect(saveCanvas.mock.calls[0][1].edges[0].label).toBe('Under £500');
  });

  it('leaves the label alone when the prompt is cancelled', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue(null);
    getCanvas.mockResolvedValue(branched());
    await renderLoaded();

    flowHandlers.onEdgeDoubleClick!({}, { id: 'e1', label: 'Yes' });

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    expect(saveCanvas.mock.calls[0][1].edges[0].label).toBe('Yes');
  });
});

describe('power editing', () => {
  const twoConnected = () =>
    canvas({
      nodes: [
        apiNode('a', { label: 'A' }),
        apiNode('b', { label: 'B', position_x: 200 }),
        apiNode('x', { label: 'X', position_y: 400 }),
        apiNode('y', { label: 'Y', position_x: 200, position_y: 400 }),
      ],
      edges: [
        {
          id: 'inner',
          map_id: 'm1',
          source_node_id: 'a',
          target_node_id: 'b',
          label: null,
          edge_type: 'flow',
          waypoints: [],
          source_handle: null,
          target_handle: null,
          created_at: '',
          updated_at: '',
        },
        {
          id: 'target-line',
          map_id: 'm1',
          source_node_id: 'x',
          target_node_id: 'y',
          label: null,
          edge_type: 'flow',
          waypoints: [],
          source_handle: null,
          target_handle: null,
          created_at: '',
          updated_at: '',
        },
      ],
    });

  function openEdgeMenu(edgeId: string) {
    flowHandlers.onEdgeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: edgeId }
    );
  }

  function openCanvasMenu() {
    flowHandlers.onPaneContextMenu!({ preventDefault: () => {}, clientX: 40, clientY: 40 });
  }

  it('offers nothing to paste until something is copied', async () => {
    getCanvas.mockResolvedValue(twoConnected());
    await renderLoaded();

    openEdgeMenu('target-line');

    expect(
      await screen.findByRole('menuitem', { name: /insert copied selection/i })
    ).toHaveProperty('disabled', true);
  });

  it('pastes a copied selection onto a flow line with properties intact', async () => {
    /** The acceptance criterion for #28, minus the crossing of blueprints. */
    getCanvas.mockResolvedValue(
      canvas({
        nodes: [
          apiNode('a', { label: 'A', participant: 'Legal', data: { loop: 'simple' } }),
          apiNode('b', { label: 'B', position_x: 200 }),
          apiNode('x', { label: 'X', position_y: 400 }),
          apiNode('y', { label: 'Y', position_x: 200, position_y: 400 }),
        ],
        edges: twoConnected().edges,
      })
    );
    await renderLoaded();

    // Selecting is React Flow's business, so the state is set directly here;
    // what matters is that copy reads it and paste rebuilds it.
    sessionStorage.setItem(
      'redworks:clipboard',
      JSON.stringify({
        nodes: [
          {
            id: 'a',
            type: 'activity/normal',
            position: { x: 0, y: 0 },
            data: { label: 'A', participant: 'Legal', loop: 'simple' },
          },
        ],
        edges: [],
      })
    );

    // Re-render so the clipboard is read on mount.
    cleanup();
    await renderLoaded();

    openEdgeMenu('target-line');
    fireEvent.click(await screen.findByRole('menuitem', { name: /insert copied selection/i }));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const payload = saveCanvas.mock.calls[0][1];
    expect(payload.nodes).toHaveLength(5);
    const pasted = payload.nodes.find(
      (n: { label: string; local_id: string }) =>
        n.label === 'A' && n.local_id.startsWith('new-')
    );
    expect(pasted.participant).toBe('Legal');
    expect(pasted.data.loop).toBe('simple');
  });

  it('re-docks a flow line end, and it reaches the save', async () => {
    getCanvas.mockResolvedValue(twoConnected());
    await renderLoaded();

    openEdgeMenu('inner');
    fireEvent.click(await screen.findByRole('menuitem', { name: /dock start to top/i }));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const edge = saveCanvas.mock.calls[0][1].edges.find(
      (e: { local_id: string }) => e.local_id === 'inner'
    );
    expect(edge.source_handle).toBe('top');
  });

  it('aligns a fanned pair from the canvas menu', async () => {
    getCanvas.mockResolvedValue(
      canvas({
        nodes: [apiNode('a'), apiNode('b', { position_x: 200 })],
        edges: [
          {
            id: 'e1', map_id: 'm1', source_node_id: 'a', target_node_id: 'b',
            label: null, edge_type: 'flow', waypoints: [],
            source_handle: 'right', target_handle: 'left', created_at: '', updated_at: '',
          },
          {
            id: 'e2', map_id: 'm1', source_node_id: 'a', target_node_id: 'b',
            label: null, edge_type: 'flow', waypoints: [],
            source_handle: 'bottom', target_handle: 'top', created_at: '', updated_at: '',
          },
        ],
      })
    );
    await renderLoaded();

    openCanvasMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: /align parallel flows/i }));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const fanned = saveCanvas.mock.calls[0][1].edges.find(
      (e: { local_id: string }) => e.local_id === 'e2'
    );
    expect(fanned.source_handle).toBe('right');
  });

  it('adds a free-floating note from the canvas menu', async () => {
    getCanvas.mockResolvedValue(canvas());
    await renderLoaded();

    openCanvasMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: /add a note here/i }));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const note = saveCanvas.mock.calls[0][1].nodes[0];
    expect(note.kind).toBe('annotation');
    expect(note.attached_to_local_id).toBeNull();
  });

  it('adds a note attached to an activity from its own menu', async () => {
    getCanvas.mockResolvedValue(canvas({ nodes: [apiNode('a', { label: 'Review' })] }));
    await renderLoaded();

    flowHandlers.onNodeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: 'a' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /add a note about this/i }));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const note = saveCanvas.mock.calls[0][1].nodes.find(
      (n: { kind: string }) => n.kind === 'annotation'
    );
    expect(note.attached_to_local_id).toBe('a');
  });

  it('sets a custom number from the element menu', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('3a');
    getCanvas.mockResolvedValue(canvas({ nodes: [apiNode('a', { label: 'Review' })] }));
    await renderLoaded();

    flowHandlers.onNodeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: 'a' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /custom number/i }));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    expect(saveCanvas.mock.calls[0][1].nodes[0].custom_number).toBe('3a');
  });

  it('toggles numbering on the blueprint, not just the view', async () => {
    /** Two people discussing "step 4" need to be looking at the same thing. */
    getCanvas.mockResolvedValue(canvas({ nodes: [apiNode('a')] }));
    await renderLoaded();

    openCanvasMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: /show activity numbers/i }));

    await waitFor(() =>
      expect(updateMap).toHaveBeenCalledWith('m1', { show_numbering: true })
    );
  });

  it('widens clipped labels, and says how many', async () => {
    getCanvas.mockResolvedValue(
      canvas({
        nodes: [apiNode('a', { label: 'x'.repeat(60), width: 160, height: 60 })],
      })
    );
    await renderLoaded();

    openCanvasMenu();
    const action = await screen.findByRole('menuitem', { name: /resize all item names/i });
    expect(action.textContent).toMatch(/\(1\)/);
    fireEvent.click(action);

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    expect(saveCanvas.mock.calls[0][1].nodes[0].width).toBeGreaterThan(160);
  });

  it('offers nothing to resize when every label fits', async () => {
    getCanvas.mockResolvedValue(
      canvas({ nodes: [apiNode('a', { label: 'Pick', width: 160, height: 60 })] })
    );
    await renderLoaded();

    openCanvasMenu();

    expect(
      await screen.findByRole('menuitem', { name: /resize all item names/i })
    ).toHaveProperty('disabled', true);
  });
});

describe('process hierarchy', () => {
  const nested = () =>
    canvas({
      nodes: [
        apiNode('p', { label: 'Fulfil', subtype: 'subprocess' }),
        apiNode('c', { label: 'Pick', parent_node_id: 'p' }),
        apiNode('after', { label: 'Invoice', position_x: 400 }),
      ],
    });

  function openElementMenu(nodeId: string) {
    flowHandlers.onNodeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: nodeId }
    );
  }

  function openCanvasMenu() {
    flowHandlers.onPaneContextMenu!({ preventDefault: () => {}, clientX: 40, clientY: 40 });
  }

  it('hides the steps inside a subprocess when it is drawn shut', async () => {
    getCanvas.mockResolvedValue(nested());
    await renderLoaded();
    expect(screen.getByText('Pick')).toBeTruthy();

    openElementMenu('p');
    fireEvent.click(await screen.findByRole('menuitem', { name: /hide the steps inside/i }));

    await waitFor(() => expect(screen.queryByText('Pick')).toBeNull());
    expect(screen.getByText('Fulfil')).toBeTruthy();
  });

  it('shows them again', async () => {
    getCanvas.mockResolvedValue(nested());
    await renderLoaded();
    openElementMenu('p');
    fireEvent.click(await screen.findByRole('menuitem', { name: /hide the steps inside/i }));
    await waitFor(() => expect(screen.queryByText('Pick')).toBeNull());

    openElementMenu('p');
    fireEvent.click(await screen.findByRole('menuitem', { name: /show the steps inside/i }));

    expect(await screen.findByText('Pick')).toBeTruthy();
  });

  it('offers nothing to collapse on a step with nothing inside it', async () => {
    getCanvas.mockResolvedValue(nested());
    await renderLoaded();

    openElementMenu('after');

    expect(screen.queryByRole('menuitem', { name: /steps inside/i })).toBeNull();
  });

  const twoElements = (edges: unknown[] = []) =>
    canvas({
      nodes: [
        apiNode('a', { label: 'A' }),
        apiNode('b', { label: 'B', position_x: 400 }),
      ],
      edges,
    });

  const line = {
    id: 'a-b',
    map_id: 'm1',
    source_node_id: 'a',
    target_node_id: 'b',
    label: null,
    edge_type: 'flow',
    waypoints: [],
    source_handle: null,
    target_handle: null,
    created_at: '',
    updated_at: '',
  };

  function select(...ids: string[]) {
    flowHandlers.onNodesChange!(
      ids.map((id) => ({ id, type: 'select', selected: true }))
    );
  }

  it('keeps the fold-up out of reach until two elements are selected', async () => {
    getCanvas.mockResolvedValue(twoElements([line]));
    await renderLoaded();

    openCanvasMenu();

    expect(
      await screen.findByRole('menuitem', { name: /make a subprocess of the selection/i })
    ).toHaveProperty('disabled', true);
  });

  it('folds a connected selection into a subprocess on the server', async () => {
    /** Server-side because it rewrites nesting and flow in one transaction. */
    getCanvas.mockResolvedValue(twoElements([line]));
    await renderLoaded();
    select('a', 'b');

    openCanvasMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: /make these 2 a subprocess/i }));

    await waitFor(() => expect(convertToSubprocess).toHaveBeenCalled());
    expect(convertToSubprocess.mock.calls[0][1].sort()).toEqual(['a', 'b']);
  });

  it('refuses a selection that is not joined up, and says why', async () => {
    getCanvas.mockResolvedValue(twoElements());
    await renderLoaded();
    select('a', 'b');

    openCanvasMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: /make these 2 a subprocess/i }));

    expect(await screen.findByText(/not joined up/i)).toBeTruthy();
    expect(convertToSubprocess).not.toHaveBeenCalled();
  });

  it('drills into the process a step calls', async () => {
    getCanvas.mockResolvedValue(
      canvas({
        nodes: [
          apiNode('l', { label: 'Check credit', subtype: 'subprocess', linked_map_id: 'm2' }),
        ],
      })
    );
    await renderLoaded();

    openElementMenu('l');

    expect(
      await screen.findByRole('menuitem', { name: /open the process this calls/i })
    ).toBeTruthy();
  });

  it('offers to call another process from a step that calls none', async () => {
    getCanvas.mockResolvedValue(canvas({ nodes: [apiNode('a', { label: 'Review' })] }));
    await renderLoaded();

    openElementMenu('a');
    fireEvent.click(await screen.findByRole('menuitem', { name: /call another process/i }));

    // The picker lists the other blueprints, not this one.
    expect(await screen.findByRole('button', { name: 'Credit check' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Order Fulfilment' })).toBeNull();
  });

  it('names the process whose target was deleted rather than hiding the loss', async () => {
    getCanvas.mockResolvedValue(
      canvas({
        nodes: [
          apiNode('a', {
            label: 'Check them',
            subtype: 'subprocess',
            data: { linked_map_deleted: 'Credit check' },
          }),
        ],
      })
    );
    await renderLoaded();

    openElementMenu('a');

    expect(
      await screen.findByRole('menuitem', { name: /credit check is gone/i })
    ).toBeTruthy();
  });
});

/**
 * The Details dialog is opened from three places, because all three carry
 * documentation: an element, a milestone column, and the process itself.
 */
describe('opening element details', () => {
  function openCanvasMenu() {
    flowHandlers.onPaneContextMenu!({ preventDefault: () => {}, clientX: 40, clientY: 40 });
  }

  it('double-clicking an element opens its details', async () => {
    getCanvas.mockResolvedValue(canvas({ nodes: [apiNode('a', { label: 'Review' })] }));
    await renderLoaded();

    flowHandlers.onNodeDoubleClick!({}, { id: 'a', type: 'activity/normal' });

    const dialog = await screen.findByTestId('details-dialog');
    expect(dialog.textContent).toContain('node:a');
  });

  it('double-clicking a milestone column opens the milestone’s details', async () => {
    /** A stage documents exactly as an activity does. */
    getCanvas.mockResolvedValue(
      canvas({
        milestones: [
          {
            id: 'ms1',
            map_id: 'm1',
            name: 'Ordering',
            color: null,
            order_index: 0,
            created_at: '',
            updated_at: '',
          },
        ],
      })
    );
    await renderLoaded();

    flowHandlers.onNodeDoubleClick!({}, { id: 'column:ms1', type: 'milestone-column' });

    expect((await screen.findByTestId('details-dialog')).textContent).toContain(
      'milestone:ms1'
    );
  });

  it('the canvas menu opens the details of the process itself', async () => {
    getCanvas.mockResolvedValue(canvas());
    await renderLoaded();

    openCanvasMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: /details of this process/i }));

    expect((await screen.findByTestId('details-dialog')).textContent).toContain('map:m1');
  });

  it('an element’s menu offers its details', async () => {
    getCanvas.mockResolvedValue(canvas({ nodes: [apiNode('a', { label: 'Review' })] }));
    await renderLoaded();

    flowHandlers.onNodeContextMenu!(
      { preventDefault: () => {}, clientX: 10, clientY: 10 },
      { id: 'a' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /edit details/i }));

    expect((await screen.findByTestId('details-dialog')).textContent).toContain('node:a');
  });

  it('a note is written rather than documented', async () => {
    getCanvas.mockResolvedValue(
      canvas({ nodes: [apiNode('n1', { kind: 'annotation', subtype: 'text', label: '' })] })
    );
    await renderLoaded();
    vi.spyOn(window, 'prompt').mockReturnValue('A note');

    flowHandlers.onNodeDoubleClick!({}, { id: 'n1', type: 'annotation/text' });

    expect(screen.queryByTestId('details-dialog')).toBeNull();
  });
});

/**
 * The lanes and milestone columns are not objects on an endless plane — they
 * are the canvas's extent. Without bounds React Flow pans off into empty space
 * and the diagram is simply gone.
 */
describe('the edges of the canvas', () => {
  const bounded = () =>
    canvas({
      swimlanes: [apiLane('l1', 'Ops', 0), apiLane('l2', 'Finance', 1)],
      nodes: [
        apiNode('a', { label: 'A', swimlane_id: 'l1', position_x: 310, position_y: 60 }),
        apiNode('z', { label: 'Z', swimlane_id: 'l1', position_x: 830, position_y: 60 }),
      ],
    });

  /** The grid this fixture describes, which the bands must cover at least. */
  const gridWidth = 4 * DEFAULT_GRID.column_width;
  const gridHeight = 2 * DEFAULT_GRID.lane_height;

  it('bounds panning to the surface the bands cover', async () => {
    getCanvas.mockResolvedValue(bounded());
    await renderLoaded();

    const [[left, top], [right, bottom]] = flowExtents.translateExtent!;
    expect(left).toBe(0);
    expect(top).toBe(0);
    // The pane is larger than this small diagram, so the covered surface —
    // and therefore the pannable area — is the pane at full zoom-out.
    expect(right).toBe(PANE_WIDTH / flowExtents.minZoom!);
    expect(bottom).toBe(PANE_HEIGHT / flowExtents.minZoom!);
  });

  it('never covers less than the diagram itself', async () => {
    getCanvas.mockResolvedValue(bounded());
    await renderLoaded();

    const [, [right, bottom]] = flowExtents.translateExtent!;
    expect(right).toBeGreaterThanOrEqual(gridWidth);
    expect(bottom).toBeGreaterThanOrEqual(gridHeight);
  });

  it('stops an element at the last position the grid allows, not the covered edge', async () => {
    /**
     * The backdrop stretches to fill the window; the grid does not. An element
     * may only sit inside the grid, or it would be out on the part of the band
     * that exists purely to hide empty canvas.
     */
    getCanvas.mockResolvedValue(bounded());
    await renderLoaded();

    const [, [maxX, maxY]] = flowExtents.nodeExtent!;
    expect(maxX).toBe(gridWidth - DEFAULT_GRID.node_width);
    expect(maxY).toBe(gridHeight - DEFAULT_GRID.node_height);
  });

  /** What fitting the grid alone would give, before the editor pins it. */
  const gridFit = () =>
    getViewportForBounds(
      { x: 0, y: 0, width: gridWidth, height: gridHeight },
      PANE_WIDTH,
      PANE_HEIGHT,
      flowExtents.minZoom!,
      flowExtents.maxZoom!,
      0.05
    );

  it('opens with the grid pinned to the pane corner, not floating in space', async () => {
    /**
     * A fit centres whatever axis has room to spare, and React Flow applies
     * `translateExtent` only to gestures — so a diagram shorter than the
     * pane opened with bare canvas above the top lane, and the milestone
     * names off the top of the frame, until the first scroll snapped the
     * viewport back inside the extent.
     */
    getCanvas.mockResolvedValue(bounded());
    await renderLoaded();

    flowHandlers.onInit!();

    const fitted = gridFit();
    // This wide, short fixture leaves spare room on both axes, so an
    // unpinned fit would centre it — a gap above and to the left.
    expect(fitted.x).toBeGreaterThan(0);
    expect(fitted.y).toBeGreaterThan(0);
    expect(setViewport).toHaveBeenCalledWith({ x: 0, y: 0, zoom: fitted.zoom });
  });

  it('frames the grid at its own zoom, never the stretched bands', async () => {
    /**
     * The bands cover the pane at full zoom-out by design. Fitting those
     * would open every small diagram at MIN_ZOOM, a smudge in the corner.
     */
    getCanvas.mockResolvedValue(bounded());
    await renderLoaded();

    flowHandlers.onInit!();

    const { zoom } = setViewport.mock.calls[0][0];
    expect(zoom).toBe(gridFit().zoom);
    expect(zoom).toBeGreaterThan(flowExtents.minZoom!);
  });

  it('the fit button reframes the same way opening does', async () => {
    /**
     * React Flow's own fit button frames the elements and centres the
     * leftover axis — reopening the gap the pinned fit exists to close — so
     * the editor supplies its own.
     */
    getCanvas.mockResolvedValue(bounded());
    await renderLoaded();
    flowHandlers.onInit!();

    fireEvent.click(screen.getByTitle('fit view'));

    expect(setViewport).toHaveBeenCalledTimes(2);
    expect(setViewport.mock.calls[1][0]).toEqual(setViewport.mock.calls[0][0]);
  });

  it('exempts the bands from the element bound', async () => {
    /**
     * `nodeExtent` says where an element may sit. A band is deliberately
     * bigger than that bound, and without an extent of its own React Flow
     * clamps the band's box inside it — shoving a stretched column hundreds
     * of pixels above the grid, milestone name and all.
     */
    getCanvas.mockResolvedValue(bounded());
    await renderLoaded();

    const lanes = screen
      .getByTestId('node-list')
      .querySelectorAll('[data-type="swimlane"]');
    expect(lanes.length).toBeGreaterThan(0);
    for (const lane of lanes) {
      expect(lane.getAttribute('data-extent')).toBe(
        '-Infinity,-Infinity,Infinity,Infinity'
      );
    }
  });
});
