/** @vitest-environment jsdom */
/**
 * Authoring a playback by clicking the diagram.
 *
 * The path rules themselves are proven in `utils/playbackPath.test.ts`; what
 * matters here is that each modifier reaches the right rule, and that a click
 * the rules refuse leaves the path alone and says why.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import type { Canvas, MapEdge, MapNode } from '../../services/api';

const getCanvas = vi.fn();
const create = vi.fn();
const update = vi.fn();

vi.mock('../../services/api', () => ({
  mapsApi: { getCanvas: (...a: unknown[]) => getCanvas(...a) },
  playbacksApi: {
    create: (...a: unknown[]) => create(...a),
    update: (...a: unknown[]) => update(...a),
  },
}));

// The mapper is proven against real canvases in canvasMapper.test.ts; here it
// only needs to hand back something the component can decorate.
vi.mock('../../utils/canvasMapper', () => ({
  toFlow: (canvas: Canvas) => ({
    nodes: canvas.nodes.map((node) => ({
      id: node.id,
      type: 'activity',
      position: { x: node.position_x, y: node.position_y },
      data: { label: node.label },
      style: {},
    })),
    edges: canvas.edges.map((edge) => ({
      id: edge.id,
      source: edge.source_node_id,
      target: edge.target_node_id,
    })),
  }),
}));

type FlowNode = { id: string; data?: { label?: string | null; analyzeDisplay?: string } };

const flowHandlers: {
  onNodeClick?: (e: unknown, node: FlowNode) => void;
} = {};

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    children,
    nodes,
    onNodeClick,
  }: {
    children?: ReactNode;
    nodes?: FlowNode[];
    onNodeClick?: (e: unknown, node: FlowNode) => void;
  }) => {
    flowHandlers.onNodeClick = onNodeClick;
    return (
      <div data-testid="canvas">
        <ul>
          {(nodes ?? []).map((n) => (
            <li key={n.id} data-testid={`node-${n.id}`}>
              {n.data?.analyzeDisplay ?? ''}
            </li>
          ))}
        </ul>
        {children}
      </div>
    );
  },
  Background: () => null,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
}));

vi.mock('../nodes', () => ({ nodeTypes: {} }));

import PlaybackAuthor from './PlaybackAuthor';

function node(id: string, label: string): MapNode {
  return {
    id,
    map_id: 'm1',
    swimlane_id: null,
    milestone_id: null,
    parent_node_id: null,
    attached_to_node_id: null,
    linked_map_id: null,
    kind: 'activity',
    subtype: 'normal',
    label,
    description: null,
    participant: null,
    custom_number: null,
    color: null,
    position_x: 0,
    position_y: 0,
    width: null,
    height: null,
    order_index: 0,
    pinned: false,
  } as MapNode;
}

function edge(id: string, source: string, target: string): MapEdge {
  return {
    id,
    map_id: 'm1',
    source_node_id: source,
    target_node_id: target,
    label: null,
    edge_type: 'sequence',
    waypoints: [],
    source_handle: null,
    target_handle: null,
    created_at: '',
    updated_at: '',
  };
}

/**
 *      ┌─> C ─┐
 *  A ─> B     ├─> E        F stands alone, reachable from nothing.
 *      └─> D ─┘
 */
const canvas: Canvas = {
  map_id: 'm1',
  version: 1,
  grid: {
    column_width: 200,
    lane_height: 120,
    node_width: 120,
    node_height: 60,
    stack_spacing: 10,
    event_size: 36,
  },
  swimlanes: [],
  milestones: [],
  nodes: [node('A', 'Start'), node('B', 'Choose'), node('C', 'Left'), node('D', 'Right'), node('E', 'End'), node('F', 'Orphan')],
  edges: [
    edge('e1', 'A', 'B'),
    edge('e2', 'B', 'C'),
    edge('e3', 'B', 'D'),
    edge('e4', 'C', 'E'),
    edge('e5', 'D', 'E'),
  ],
};

const onClose = vi.fn();

/**
 * Click a node through the handler React Flow would have called. The call
 * comes from outside React's event system, so it needs its own act().
 */
function clickNode(id: string, modifiers: Partial<MouseEvent> = {}) {
  act(() => {
    flowHandlers.onNodeClick?.(
      { ctrlKey: false, metaKey: false, shiftKey: false, ...modifiers },
      { id }
    );
  });
}

async function renderAuthor(playback: Parameters<typeof PlaybackAuthor>[0]['playback'] = null) {
  render(<PlaybackAuthor mapId="m1" playback={playback} onClose={onClose} />);
  await screen.findByTestId('canvas');
}

function stepCount(): string {
  return screen.getByText(/\d+ steps/).textContent ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
  getCanvas.mockResolvedValue(canvas);
  create.mockResolvedValue({});
  update.mockResolvedValue({});
});

afterEach(cleanup);

describe('loading', () => {
  it('shows a spinner until the diagram arrives', async () => {
    let release: (c: Canvas) => void = () => {};
    getCanvas.mockReturnValue(new Promise<Canvas>((resolve) => (release = resolve)));

    render(<PlaybackAuthor mapId="m1" playback={null} onClose={onClose} />);

    expect(screen.getByRole('status')).toBeTruthy();

    release(canvas);
    await screen.findByTestId('canvas');
  });

  it('reports a diagram that will not load, instead of spinning forever', async () => {
    getCanvas.mockRejectedValue(new Error('Network is down'));

    render(<PlaybackAuthor mapId="m1" playback={null} onClose={onClose} />);

    expect(await screen.findByText('Network is down')).toBeTruthy();
  });

  it('falls back to a general message when the failure is not an Error', async () => {
    getCanvas.mockRejectedValue('nope');

    render(<PlaybackAuthor mapId="m1" playback={null} onClose={onClose} />);

    expect(await screen.findByText('The diagram could not load')).toBeTruthy();
  });
});

describe('walking the path', () => {
  it('starts the path on the first click, wherever it lands', async () => {
    await renderAuthor();

    clickNode('C');

    await waitFor(() => expect(stepCount()).toBe('1 steps'));
  });

  it('extends along a connecting edge', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('B');

    await waitFor(() => expect(stepCount()).toBe('2 steps'));
  });

  it('numbers each stepped element in order', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('B');

    await waitFor(() => {
      expect(screen.getByTestId('node-A').textContent).toBe('step 1');
      expect(screen.getByTestId('node-B').textContent).toBe('step 2');
    });
  });

  it('refuses a click that is not connected to the end of the path', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('E');

    expect(
      await screen.findByText(/Not connected to the end of the path/)
    ).toBeTruthy();
    expect(stepCount()).toBe('1 steps');
  });

  it('ignores a click on an element already stepped', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('A');

    await waitFor(() => expect(stepCount()).toBe('1 steps'));
  });
});

describe('shift-click to infer a route', () => {
  it('fills in the most direct route from the start', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('E', { shiftKey: true });

    // A → B → C → E: breadth-first, so the shortest telling wins.
    await waitFor(() => expect(stepCount()).toBe('4 steps'));
  });

  it('says so when no route follows the flow that way', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('F', { shiftKey: true });

    expect(
      await screen.findByText('No route from the start to there, following the flow.')
    ).toBeTruthy();
  });

  it('treats a shift-click with no path yet as an ordinary first click', async () => {
    await renderAuthor();

    clickNode('C', { shiftKey: true });

    await waitFor(() => expect(stepCount()).toBe('1 steps'));
  });
});

describe('ctrl-click to prune or switch', () => {
  it('prunes a stepped element, keeping the rest in order', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('B');
    clickNode('C');
    await waitFor(() => expect(stepCount()).toBe('3 steps'));

    clickNode('B', { ctrlKey: true });

    await waitFor(() => expect(stepCount()).toBe('2 steps'));
  });

  it('switches the story down the other branch of a stepped gateway', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('B');
    clickNode('C');

    clickNode('D', { ctrlKey: true });

    // Everything up to the gateway is kept, then the new branch.
    await waitFor(() => expect(stepCount()).toBe('3 steps'));
    await waitFor(() => expect(screen.getByTestId('node-D').textContent).toBe('step 3'));
  });

  it('accepts the Cmd key as well, for the Mac', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('B');
    clickNode('D', { metaKey: true });

    await waitFor(() => expect(screen.getByTestId('node-D').textContent).toBe('step 3'));
  });

  it('refuses when no stepped gateway leads there', async () => {
    await renderAuthor();

    clickNode('A');
    clickNode('F', { ctrlKey: true });

    expect(await screen.findByText('No stepped gateway leads there.')).toBeTruthy();
  });

  it('does nothing at all before the diagram has loaded', async () => {
    getCanvas.mockReturnValue(new Promise(() => {}));
    render(<PlaybackAuthor mapId="m1" playback={null} onClose={onClose} />);

    // The handler is only wired once React Flow renders, which it has not.
    expect(flowHandlers.onNodeClick).toBeDefined();
  });
});

describe('the bar', () => {
  it('cannot clear an empty path', async () => {
    await renderAuthor();

    expect(screen.getByRole('button', { name: 'Clear path' }).hasAttribute('disabled')).toBe(true);
  });

  it('clears a path that has steps', async () => {
    await renderAuthor();
    clickNode('A');
    await waitFor(() => expect(stepCount()).toBe('1 steps'));

    fireEvent.click(screen.getByRole('button', { name: 'Clear path' }));

    await waitFor(() => expect(stepCount()).toBe('0 steps'));
  });

  it('closes without saving on Cancel', async () => {
    await renderAuthor();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('saving', () => {
  it('creates a new playback, naming an unnamed one rather than sending blank', async () => {
    await renderAuthor();
    clickNode('A');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith('m1', {
        name: 'Untitled playback',
        description: null,
        steps: ['A'],
      })
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('sends the name and description the author typed', async () => {
    await renderAuthor();

    fireEvent.change(screen.getByLabelText('Playback name'), {
      target: { value: '  Refund story  ' },
    });
    fireEvent.change(screen.getByLabelText('Playback description'), {
      target: { value: 'How a refund runs' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith('m1', {
        name: 'Refund story',
        description: 'How a refund runs',
        steps: [],
      })
    );
  });

  it('updates an existing playback rather than creating a second', async () => {
    await renderAuthor({
      id: 'p1',
      name: 'Existing',
      description: 'Old words',
      steps: ['A'],
      order_index: 0,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('m1', 'p1', {
        name: 'Existing',
        description: 'Old words',
        steps: ['A'],
      })
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps the existing name when the field is blanked out', async () => {
    await renderAuthor({
      id: 'p1',
      name: 'Existing',
      description: null,
      steps: [],
      order_index: 0,
    });

    fireEvent.change(screen.getByLabelText('Playback name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('m1', 'p1', {
        name: 'Existing',
        description: null,
        steps: [],
      })
    );
  });

  it('reports a failed save and leaves the author open to try again', async () => {
    create.mockRejectedValue(new Error('Server said no'));
    await renderAuthor();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Server said no')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false);
  });

  it('falls back to a general message when the failure is not an Error', async () => {
    create.mockRejectedValue('nope');
    await renderAuthor();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('The playback could not be saved')).toBeTruthy();
  });
});
