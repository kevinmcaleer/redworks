/** @vitest-environment jsdom */
/**
 * Analyze over the diagram, and the value formatting both Analyze views share.
 *
 * The outline side is covered in AnalyzeMode.test.tsx; this file takes the
 * canvas side and the display rules — a duration shown as minutes when it is
 * one and as days when it is one, and a bar only where there is a maximum to
 * measure against.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { AnalyzeAttribute, Canvas, MapNode } from '../../services/api';

const getCanvas = vi.fn();
const getDiscovery = vi.fn();
const analyzeGet = vi.fn();

vi.mock('../../services/api', () => ({
  mapsApi: {
    getCanvas: (...a: unknown[]) => getCanvas(...a),
    getDiscovery: (...a: unknown[]) => getDiscovery(...a),
  },
  analyzeApi: { get: (...a: unknown[]) => analyzeGet(...a) },
}));

vi.mock('../../utils/canvasMapper', () => ({
  toFlow: (canvas: Canvas) => ({
    nodes: canvas.nodes.map((node) => ({
      id: node.id,
      position: { x: 0, y: 0 },
      data: { label: node.label },
      style: {},
    })),
    edges: [],
  }),
}));

vi.mock('../nodes', () => ({ nodeTypes: {} }));

type FlowNode = {
  id: string;
  data?: { analyzeRatio?: number | null; analyzeDisplay?: string | null };
};

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({ children, nodes }: { children?: ReactNode; nodes?: FlowNode[] }) => (
    <div data-testid="canvas">
      {(nodes ?? []).map((n) => (
        <span
          key={n.id}
          data-testid={`node-${n.id}`}
          data-ratio={String(n.data?.analyzeRatio ?? '')}
          data-display={String(n.data?.analyzeDisplay ?? '')}
        />
      ))}
      {children}
    </div>
  ),
  Background: () => null,
}));

const { AnalyzeDiagram, AnalyzeSidebar } = await import('./AnalyzeMode');

function node(id: string): MapNode {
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
    label: id,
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
  nodes: [node('pick'), node('pack'), node('ship')],
  edges: [],
};

function attribute(overrides: Partial<AnalyzeAttribute> = {}): AnalyzeAttribute {
  return {
    key: 'cost',
    label: 'Cost',
    value_type: 'number',
    total: 350,
    max: 250,
    values: [
      { node_id: 'pick', value: 100, display: null },
      { node_id: 'pack', value: 250, display: null },
    ],
    counts: null,
    ...overrides,
  };
}

async function renderDiagram() {
  render(<AnalyzeDiagram mapId="m1" />);
  await screen.findByTestId('canvas');
}

beforeEach(() => {
  vi.clearAllMocks();
  getCanvas.mockResolvedValue(canvas);
  analyzeGet.mockResolvedValue({ attributes: [attribute()] });
});

afterEach(cleanup);

describe('loading', () => {
  it('spins until both calls come back', () => {
    getCanvas.mockReturnValue(new Promise(() => {}));

    render(<AnalyzeDiagram mapId="m1" />);

    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('reports a failure', async () => {
    getCanvas.mockRejectedValue(new Error('No analysis'));

    render(<AnalyzeDiagram mapId="m1" />);

    expect(await screen.findByText('No analysis')).toBeTruthy();
  });

  it('falls back to a general message when the failure is not an Error', async () => {
    getCanvas.mockRejectedValue('nope');

    render(<AnalyzeDiagram mapId="m1" />);

    expect(await screen.findByText('Analyze could not load')).toBeTruthy();
  });

  it('reads the published copy when asked', async () => {
    render(<AnalyzeDiagram mapId="m1" published />);
    await screen.findByTestId('canvas');

    expect(getCanvas).toHaveBeenCalledWith('m1', true);
    expect(analyzeGet).toHaveBeenCalledWith('m1', true);
  });
});

describe('which attribute opens', () => {
  it('opens on the first attribute that has a total worth seeing', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [
        attribute({ key: 'risk', label: 'Risk', total: null, max: null, values: [], counts: [] }),
        attribute(),
      ],
    });

    await renderDiagram();

    // Cost, not Risk, even though Risk is listed first.
    expect(screen.getByTestId('node-pick').getAttribute('data-display')).toBe('100');
  });

  it('falls back to the first attribute when none has a total', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [
        attribute({
          key: 'risk',
          label: 'Risk',
          value_type: 'choice',
          total: null,
          max: null,
          values: [{ node_id: 'pick', value: null, display: 'high' }],
          counts: [{ value: 'high', count: 1 }],
        }),
      ],
    });

    await renderDiagram();

    expect(screen.getByTestId('node-pick').getAttribute('data-display')).toBe('high');
  });

  it('copes with nothing documented at all', async () => {
    analyzeGet.mockResolvedValue({ attributes: [] });

    await renderDiagram();

    expect(screen.getByText(/Nothing documented to analyze yet/)).toBeTruthy();
  });
});

describe('the overlay', () => {
  it('marks only the elements holding a value', async () => {
    await renderDiagram();

    expect(screen.getByTestId('node-pick').getAttribute('data-display')).toBe('100');
    // 'ship' documents nothing, so it is left entirely alone.
    expect(screen.getByTestId('node-ship').getAttribute('data-display')).toBe('');
  });

  it('sizes the bar against the largest value on the map', async () => {
    await renderDiagram();

    expect(screen.getByTestId('node-pick').getAttribute('data-ratio')).toBe('0.4');
    expect(screen.getByTestId('node-pack').getAttribute('data-ratio')).toBe('1');
  });

  it('draws no bar when there is no maximum to measure against', async () => {
    analyzeGet.mockResolvedValue({ attributes: [attribute({ max: null })] });

    await renderDiagram();

    expect(screen.getByTestId('node-pick').getAttribute('data-ratio')).toBe('');
  });

  it('shows a non-numeric value as its own words', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [
        attribute({
          value_type: 'choice',
          total: null,
          max: null,
          values: [{ node_id: 'pick', value: null, display: 'high' }],
          counts: [{ value: 'high', count: 1 }],
        }),
      ],
    });

    await renderDiagram();

    expect(screen.getByTestId('node-pick').getAttribute('data-display')).toBe('high');
  });

  it('phrases a duration as minutes, hours or days', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [
        attribute({
          value_type: 'duration',
          max: 2880,
          values: [
            { node_id: 'pick', value: 45, display: null },
            { node_id: 'pack', value: 120, display: null },
            { node_id: 'ship', value: 2880, display: null },
          ],
        }),
      ],
    });

    await renderDiagram();

    expect(screen.getByTestId('node-pick').getAttribute('data-display')).toBe('45 min');
    expect(screen.getByTestId('node-pack').getAttribute('data-display')).toBe('2.0 hours');
    expect(screen.getByTestId('node-ship').getAttribute('data-display')).toBe('2.0 days');
  });

  it('leaves the diagram plain when the chosen attribute has gone', async () => {
    analyzeGet.mockResolvedValue({ attributes: [] });

    await renderDiagram();

    expect(screen.getByTestId('node-pick').getAttribute('data-display')).toBe('');
  });
});

describe('choosing an attribute', () => {
  it('switches the overlay, and switches it off again when clicked twice', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [
        attribute(),
        attribute({
          key: 'time',
          label: 'Time',
          value_type: 'duration',
          total: 90,
          max: 90,
          values: [{ node_id: 'pick', value: 90, display: null }],
        }),
      ],
    });
    await renderDiagram();

    fireEvent.click(screen.getByText('Time'));
    await waitFor(() =>
      expect(screen.getByTestId('node-pick').getAttribute('data-display')).toBe('1.5 hours')
    );

    fireEvent.click(screen.getByText('Time'));
    await waitFor(() =>
      expect(screen.getByTestId('node-pick').getAttribute('data-display')).toBe('')
    );
  });
});

describe('the sidebar totals', () => {
  function renderSidebar(attributes: AnalyzeAttribute[]) {
    render(
      <AnalyzeSidebar attributes={attributes} selectedKey={null} onSelect={() => {}} />
    );
  }

  it('rounds a numeric total to two places', () => {
    renderSidebar([attribute({ total: 350.456 })]);

    expect(screen.getByText('350.46')).toBeTruthy();
  });

  it('phrases a duration total in words', () => {
    renderSidebar([attribute({ value_type: 'duration', total: 45 })]);

    expect(screen.getByText('45 min')).toBeTruthy();
  });

  it('counts the distinct values where a total would be nonsense', () => {
    renderSidebar([
      attribute({
        total: null,
        counts: [
          { value: 'high', count: 1 },
          { value: 'low', count: 2 },
        ],
      }),
    ]);

    expect(screen.getByText('2 values')).toBeTruthy();
  });

  it('says "1 value" rather than "1 values"', () => {
    renderSidebar([attribute({ total: null, counts: [{ value: 'high', count: 1 }] })]);

    expect(screen.getByText('1 value')).toBeTruthy();
  });

  it('copes with a countless attribute that has no total either', () => {
    renderSidebar([attribute({ total: null, counts: null })]);

    expect(screen.getByText('0 values')).toBeTruthy();
  });

  it('offers no value filter when the caller cannot act on one', () => {
    render(
      <AnalyzeSidebar
        attributes={[attribute({ total: null, counts: [{ value: 'high', count: 1 }] })]}
        selectedKey="cost"
        onSelect={() => {}}
      />
    );

    expect(screen.queryByLabelText('Filter by value')).toBeNull();
  });
});
