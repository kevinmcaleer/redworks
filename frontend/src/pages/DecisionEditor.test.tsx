/** @vitest-environment jsdom */
/**
 * The decision editor.
 *
 * Decisions are ordinary canvas nodes and dependencies are ordinary edges —
 * that is the whole point of the design — so these tests watch what goes into
 * `saveCanvas`, which is where that claim either holds or quietly stops being
 * true.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Canvas, MapEdge, MapNode } from '../services/api';

const getCanvas = vi.fn();
const saveCanvas = vi.fn();
const usedBy = vi.fn();

vi.mock('../services/api', () => ({
  mapsApi: {
    getCanvas: (...a: unknown[]) => getCanvas(...a),
    saveCanvas: (...a: unknown[]) => saveCanvas(...a),
  },
  decisionsApi: { usedBy: (...a: unknown[]) => usedBy(...a) },
}));

vi.mock('../utils/decisionLayout', () => ({
  // Proven separately; here it only has to be a placement the editor applies.
  layoutDecisionTree: (nodes: MapNode[]) =>
    nodes.map((node, index) => ({ id: node.id, x: index * 100, y: index * 50 })),
}));

vi.mock('../components/nodes', () => ({ nodeTypes: {} }));

vi.mock('../components/details/DetailsDialog', () => ({
  default: ({ targetId, onClose }: { targetId: string; onClose: () => void }) => (
    <div data-testid="details-dialog">
      details for {targetId}
      <button onClick={onClose}>close details</button>
    </div>
  ),
}));

vi.mock('../components/decisions/DecisionTableEditor', () => ({
  default: ({
    nodeLabel,
    inputs,
  }: {
    nodeLabel: string;
    inputs: { id: string; label: string }[];
  }) => (
    <div data-testid="table-editor">
      table for {nodeLabel} using {inputs.map((i) => i.label).join(', ') || 'nothing'}
    </div>
  ),
}));

type FlowNode = { id: string; selected?: boolean; data?: { label?: string } };

const flowHandlers: {
  onNodeClick?: (e: unknown, node: FlowNode) => void;
  onNodeDoubleClick?: (e: unknown, node: FlowNode) => void;
} = {};

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    children,
    nodes,
    onNodeClick,
    onNodeDoubleClick,
  }: {
    children?: ReactNode;
    nodes?: FlowNode[];
    onNodeClick?: (e: unknown, node: FlowNode) => void;
    onNodeDoubleClick?: (e: unknown, node: FlowNode) => void;
  }) => {
    flowHandlers.onNodeClick = onNodeClick;
    flowHandlers.onNodeDoubleClick = onNodeDoubleClick;
    return (
      <div data-testid="canvas">
        <span data-testid="node-count">{(nodes ?? []).length}</span>
        {children}
      </div>
    );
  },
  Background: () => null,
}));

import DecisionEditor from './DecisionEditor';

function node(id: string, subtype: 'decision' | 'input', label: string): MapNode {
  return {
    id,
    map_id: 'd1',
    swimlane_id: null,
    milestone_id: null,
    parent_node_id: null,
    attached_to_node_id: null,
    linked_map_id: null,
    kind: 'decision',
    subtype,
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
    map_id: 'd1',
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

function canvasOf(nodes: MapNode[], edges: MapEdge[] = []): Canvas {
  return {
    map_id: 'd1',
    version: 3,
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
    nodes,
    edges,
  };
}

const empty = canvasOf([]);
const withRoot = canvasOf(
  [node('n1', 'decision', 'Approve?'), node('n2', 'input', 'Credit score')],
  [edge('e1', 'n2', 'n1')]
);

async function renderEditor() {
  render(
    <MemoryRouter>
      <DecisionEditor mapId="d1" />
    </MemoryRouter>
  );
  await screen.findByTestId('canvas');
}

function clickNode(id: string) {
  act(() => {
    flowHandlers.onNodeClick?.({}, { id });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // The editor must keep working where `crypto.randomUUID` does not exist —
  // any plain-HTTP origin that is not localhost — so these tests take the
  // API away rather than stubbing it (issue: Add blanked the page there).
  vi.stubGlobal('crypto', { randomUUID: undefined });
  getCanvas.mockResolvedValue(withRoot);
  saveCanvas.mockResolvedValue({});
  usedBy.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('loading', () => {
  it('spins until the canvas arrives', async () => {
    getCanvas.mockReturnValue(new Promise(() => {}));

    render(
      <MemoryRouter>
        <DecisionEditor mapId="d1" />
      </MemoryRouter>
    );

    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('shows the failure instead of an empty diagram', async () => {
    getCanvas.mockRejectedValue(new Error('Gone'));

    render(
      <MemoryRouter>
        <DecisionEditor mapId="d1" />
      </MemoryRouter>
    );

    expect(await screen.findByText('Gone')).toBeTruthy();
  });

  it('falls back to a general message when the failure is not an Error', async () => {
    getCanvas.mockRejectedValue('nope');

    render(
      <MemoryRouter>
        <DecisionEditor mapId="d1" />
      </MemoryRouter>
    );

    expect(await screen.findByText('The decision could not load')).toBeTruthy();
  });

  it('survives a "used by" lookup that fails, since it is only a hint', async () => {
    usedBy.mockRejectedValue(new Error('no'));

    await renderEditor();

    expect(screen.getByTestId('canvas')).toBeTruthy();
  });
});

describe('an empty artifact', () => {
  beforeEach(() => getCanvas.mockResolvedValue(empty));

  it('explains what a decision artifact starts with', async () => {
    await renderEditor();

    expect(screen.getByText(/starts with its root decision/)).toBeTruthy();
  });

  it('offers only the root button, not sub-decisions with nothing to hang from', async () => {
    await renderEditor();

    expect(screen.getByRole('button', { name: 'Add root decision' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add sub-decision' })).toBeNull();
  });

  it('adds a root decision as an ordinary node on the canvas', async () => {
    await renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Add root decision' }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const [, payload] = saveCanvas.mock.calls[0];
    expect(payload.version).toBe(3);
    expect(payload.nodes).toEqual([
      {
        // The exact id is the id helper's business; new-ness is the contract.
        local_id: expect.stringMatching(/^new-\d+$/),
        kind: 'decision',
        subtype: 'decision',
        label: 'Root decision',
        position_x: 300,
        position_y: 40,
      },
    ]);
  });
});

describe('growing the tree', () => {
  it('hangs a sub-decision off the first decision when nothing is selected', async () => {
    await renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Add sub-decision' }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const [, payload] = saveCanvas.mock.calls[0];
    const added = payload.nodes.find((n: { local_id: string }) =>
      n.local_id.startsWith('new-')
    );
    expect(added).toMatchObject({ subtype: 'decision', label: 'New decision' });
    // The dependency runs from the new element up to the decision it feeds.
    expect(payload.edges).toContainEqual({
      local_id: expect.stringMatching(/^new-edge-\d+$/),
      source_local_id: added.local_id,
      target_local_id: 'n1',
    });
  });

  it('labels a data input as such', async () => {
    await renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Add data input' }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const [, payload] = saveCanvas.mock.calls[0];
    expect(
      payload.nodes.find((n: { local_id: string }) => n.local_id.startsWith('new-'))
    ).toMatchObject({ subtype: 'input', label: 'New data input' });
  });

  it('hangs it off the selected decision instead, when one is selected', async () => {
    getCanvas.mockResolvedValue(
      canvasOf([node('n1', 'decision', 'First'), node('n3', 'decision', 'Second')])
    );
    await renderEditor();

    clickNode('n3');
    fireEvent.click(screen.getByRole('button', { name: 'Add sub-decision' }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const [, payload] = saveCanvas.mock.calls[0];
    expect(payload.edges[0].target_local_id).toBe('n3');
  });

  it('ignores a selected data input and falls back to the first decision', async () => {
    await renderEditor();

    clickNode('n2'); // an input, not a decision
    fireEvent.click(screen.getByRole('button', { name: 'Add sub-decision' }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const [, payload] = saveCanvas.mock.calls[0];
    expect(payload.edges.at(-1).target_local_id).toBe('n1');
  });

  it('reports a save that fails, and reloads so the view is not left lying', async () => {
    saveCanvas.mockRejectedValue(new Error('Version conflict'));
    await renderEditor();
    getCanvas.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Add data input' }));

    expect(await screen.findByText('Version conflict')).toBeTruthy();
    await waitFor(() => expect(getCanvas).toHaveBeenCalled());
  });

  it('falls back to a general message when the save failure is not an Error', async () => {
    saveCanvas.mockRejectedValue('nope');
    await renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Add data input' }));

    expect(await screen.findByText('That could not be saved')).toBeTruthy();
  });
});

describe('auto-layout', () => {
  it('writes the computed positions back through the ordinary canvas save', async () => {
    await renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Auto-layout' }));

    await waitFor(() => expect(saveCanvas).toHaveBeenCalled());
    const [, payload] = saveCanvas.mock.calls[0];
    expect(payload.nodes[0]).toMatchObject({ local_id: 'n1', position_x: 0, position_y: 0 });
    expect(payload.nodes[1]).toMatchObject({ local_id: 'n2', position_x: 100, position_y: 50 });
  });

  it('reports a layout that could not be applied, rather than failing silently', async () => {
    saveCanvas.mockRejectedValue(new Error('Version conflict'));
    await renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Auto-layout' }));

    expect(await screen.findByText('Version conflict')).toBeTruthy();
  });

  it('falls back to a general message when that failure is not an Error', async () => {
    saveCanvas.mockRejectedValue('nope');
    await renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Auto-layout' }));

    expect(await screen.findByText('The layout could not be applied')).toBeTruthy();
  });

  it('does not run after a save that failed', async () => {
    saveCanvas.mockRejectedValue(new Error('Version conflict'));
    await renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Add data input' }));

    await screen.findByText('Version conflict');
    // One doomed request, not two.
    expect(saveCanvas).toHaveBeenCalledTimes(1);
  });
});

describe('selection', () => {
  it('offers no element actions until something is selected', async () => {
    await renderEditor();

    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
  });

  it('offers Details for any element', async () => {
    await renderEditor();

    clickNode('n2');

    expect(screen.getByRole('button', { name: 'Details' })).toBeTruthy();
  });

  it('offers a decision table only for a decision, not a data input', async () => {
    await renderEditor();

    clickNode('n2');
    expect(screen.queryByRole('button', { name: 'Decision table…' })).toBeNull();

    clickNode('n1');
    expect(screen.getByRole('button', { name: 'Decision table…' })).toBeTruthy();
  });
});

describe('dialogs', () => {
  it('opens details from the toolbar and closes again', async () => {
    await renderEditor();
    clickNode('n1');

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByTestId('details-dialog').textContent).toContain('n1');

    fireEvent.click(screen.getByRole('button', { name: 'close details' }));
    expect(screen.queryByTestId('details-dialog')).toBeNull();
  });

  it('opens details on a double-click, without needing a selection first', async () => {
    await renderEditor();

    act(() => {
      flowHandlers.onNodeDoubleClick?.({}, { id: 'n2' });
    });

    expect(screen.getByTestId('details-dialog').textContent).toContain('n2');
  });

  it('gives the table editor only the inputs that feed that decision', async () => {
    await renderEditor();
    clickNode('n1');

    fireEvent.click(screen.getByRole('button', { name: 'Decision table…' }));

    const editor = screen.getByTestId('table-editor');
    expect(editor.textContent).toContain('Approve?');
    expect(editor.textContent).toContain('Credit score');
  });

  it('offers no inputs when none feed the decision', async () => {
    getCanvas.mockResolvedValue(
      canvasOf([node('n1', 'decision', 'Approve?'), node('n2', 'input', 'Unattached')])
    );
    await renderEditor();
    clickNode('n1');

    fireEvent.click(screen.getByRole('button', { name: 'Decision table…' }));

    expect(screen.getByTestId('table-editor').textContent).toContain('nothing');
  });
});

describe('where the decision is used', () => {
  it('says nothing when no task makes it', async () => {
    await renderEditor();

    expect(screen.queryByText(/Made by:/)).toBeNull();
  });

  it('links back to each task that makes it', async () => {
    usedBy.mockResolvedValue([
      { map_id: 'm1', map_name: 'Onboarding', node_label: 'Assess risk' },
      { map_id: 'm2', map_name: 'Renewals', node_label: null },
    ]);

    await renderEditor();

    expect(await screen.findByText('Assess risk')).toBeTruthy();
    // Falls back to the map's name when the task has no label of its own.
    expect(screen.getByText('Renewals')).toBeTruthy();
  });
});
