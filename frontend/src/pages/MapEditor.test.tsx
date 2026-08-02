/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  createEvent,
  waitFor,
  within,
  cleanup,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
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

// React Flow renders a real canvas with viewport measurement, which jsdom
// cannot provide. Only the drop plumbing and node list matter here.
vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    children,
    nodes,
    onDrop,
    onDragOver,
  }: {
    children?: ReactNode;
    nodes?: Array<{ id: string; type?: string; data?: { label?: string } }>;
    onDrop?: (e: React.DragEvent) => void;
    onDragOver?: (e: React.DragEvent) => void;
  }) => (
    <div data-testid="canvas" onDrop={onDrop} onDragOver={onDragOver}>
      <ul data-testid="node-list">
        {(nodes ?? []).map((n) => (
          <li key={n.id} data-type={n.type}>
            {n.data?.label ?? n.id}
          </li>
        ))}
      </ul>
      {children}
    </div>
  ),
  ReactFlowProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
  useReactFlow: () => ({ screenToFlowPosition }),
  Controls: () => null,
  Background: () => null,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
  BackgroundVariant: { Dots: 'dots' },
  applyNodeChanges: (_c: unknown, nodes: unknown) => nodes,
  applyEdgeChanges: (_c: unknown, edges: unknown) => edges,
  addEdge: (_c: unknown, edges: unknown) => edges,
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

vi.mock('../services/api', () => ({
  ApiError: FakeApiError,
  mapsApi: {
    get: (...a: unknown[]) => get(...a),
    getCanvas: (...a: unknown[]) => getCanvas(...a),
    saveCanvas: (...a: unknown[]) => saveCanvas(...a),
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
  created_at: '2026-08-02T00:00:00Z',
  updated_at: '2026-08-02T00:00:00Z',
};

function canvas(over: Record<string, unknown> = {}) {
  return { map_id: 'm1', version: 1, swimlanes: [], nodes: [], edges: [], ...over };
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
 * jsdom does not implement DragEvent, so fireEvent falls back to a plain Event
 * and silently discards clientX/clientY from the init dict. They have to be
 * defined on the event object directly.
 */
function dropNode(type: string, clientX: number, clientY: number) {
  const target = screen.getByTestId('canvas');
  const event = createEvent.drop(target, { dataTransfer: { getData: () => type } });
  Object.defineProperty(event, 'clientX', { value: clientX });
  Object.defineProperty(event, 'clientY', { value: clientY });
  fireEvent(target, event);
}

beforeEach(() => {
  screenToFlowPosition.mockClear();
  get.mockReset().mockResolvedValue(theMap);
  getCanvas.mockReset().mockResolvedValue(canvas());
  saveCanvas
    .mockReset()
    .mockResolvedValue({ map_id: 'm1', version: 2, swimlane_ids: {}, node_ids: {}, edge_ids: {} });
});

afterEach(cleanup);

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

    dropNode('task', 500, 300);

    expect(screenToFlowPosition).toHaveBeenCalledWith({ x: 500, y: 300 });
  });

  it('does not apply a hardcoded offset', async () => {
    await renderLoaded();

    dropNode('task', 500, 300);

    const [received] = screenToFlowPosition.mock.calls[0];
    expect(received.x).not.toBe(500 - 250);
    expect(received.y).not.toBe(300 - 100);
  });

  it('adds the dropped node to the canvas', async () => {
    await renderLoaded();

    dropNode('decision', 500, 300);

    // Scoped to the canvas: the palette carries the same labels.
    const list = within(screen.getByTestId('node-list'));
    expect(await list.findByText('Decision')).toBeTruthy();
  });

  it('ignores a drop carrying no node type', async () => {
    await renderLoaded();

    const target = screen.getByTestId('canvas');
    fireEvent(target, createEvent.drop(target, { dataTransfer: { getData: () => '' } }));

    expect(screenToFlowPosition).not.toHaveBeenCalled();
  });
});

describe('MapEditor saving', () => {
  it('marks unsaved changes as soon as an edit happens', async () => {
    await renderLoaded();

    dropNode('task', 100, 100);

    expect(await screen.findByText(/unsaved changes/i)).toBeTruthy();
  });

  it('saves on demand and reports success', async () => {
    await renderLoaded();
    dropNode('task', 100, 100);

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
    dropNode('task', 100, 100);

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(await screen.findByText(/server exploded/i)).toBeTruthy();
  });
});

describe('MapEditor conflict recovery', () => {
  async function conflict() {
    saveCanvas.mockRejectedValue(new FakeApiError(409, 'Stale canvas: map is at version 3'));
    await renderLoaded();
    dropNode('task', 100, 100);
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
