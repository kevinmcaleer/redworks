/** @vitest-environment jsdom */
/**
 * Running a playback.
 *
 * The walk itself is arithmetic over the authored steps; what these tests hold
 * down is what the stakeholder actually sees — where they are in the story,
 * what the current step says, and the numbers accumulating behind them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import type { AnalyzeAttribute, Canvas, ElementDetails, MapNode, Playback } from '../../services/api';

const getCanvas = vi.fn();
const getDetails = vi.fn();
const analyzeGet = vi.fn();

vi.mock('../../services/api', () => ({
  mapsApi: {
    getCanvas: (...a: unknown[]) => getCanvas(...a),
    getDetails: (...a: unknown[]) => getDetails(...a),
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

type FlowNode = { id: string; style?: Record<string, unknown> };

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({ children, nodes }: { children?: ReactNode; nodes?: FlowNode[] }) => (
    <div data-testid="canvas">
      {(nodes ?? []).map((n) => (
        <span
          key={n.id}
          data-testid={`node-${n.id}`}
          data-outline={String(n.style?.outline ?? '')}
          data-opacity={String(n.style?.opacity ?? '')}
        />
      ))}
      {children}
    </div>
  ),
  Background: () => null,
}));

import PlaybackRun from './PlaybackRun';

function node(id: string, label: string, parent: string | null = null): MapNode {
  return {
    id,
    map_id: 'm1',
    swimlane_id: null,
    milestone_id: null,
    parent_node_id: parent,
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

function canvasOf(nodes: MapNode[]): Canvas {
  return {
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
    nodes,
    edges: [],
  };
}

function attribute(
  key: string,
  label: string,
  valueType: string,
  values: { node_id: string; value: number }[]
): AnalyzeAttribute {
  return {
    key,
    label,
    value_type: valueType,
    total: values.reduce((sum, v) => sum + v.value, 0),
    max: null,
    values: values.map((v) => ({ ...v, display: null })),
    counts: null,
  };
}

const playback: Playback = {
  id: 'p1',
  name: 'Refund story',
  description: 'How a refund runs',
  steps: ['A', 'B', 'C'],
  order_index: 0,
};

const details: ElementDetails = {
  target_kind: 'node',
  target_id: 'A',
  name: 'Take the call',
  properties: { business_owner: 'Support', systems: ['CRM', 'Billing'] },
  cycle_time: null,
  documentation: 'The **first** thing that happens.',
  problems: [],
  attachments: [],
};

const onExit = vi.fn();

async function renderRun(overrides: Partial<Playback> = {}) {
  render(
    <PlaybackRun
      mapId="m1"
      playback={{ ...playback, ...overrides }}
      published={false}
      onExit={onExit}
    />
  );
  await screen.findByTestId('canvas');
}

function position(): string {
  return screen.getByTestId('playback-position').textContent ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
  getCanvas.mockResolvedValue(canvasOf([node('A', 'Take the call'), node('B', 'Check it'), node('C', 'Pay it')]));
  analyzeGet.mockResolvedValue({ attributes: [] });
  getDetails.mockResolvedValue(details);
});

afterEach(cleanup);

describe('loading', () => {
  it('spins until both the canvas and the analysis arrive', () => {
    getCanvas.mockReturnValue(new Promise(() => {}));

    render(
      <PlaybackRun mapId="m1" playback={playback} published={false} onExit={onExit} />
    );

    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('offers a way back when it cannot load', async () => {
    getCanvas.mockRejectedValue(new Error('Nope'));

    render(
      <PlaybackRun mapId="m1" playback={playback} published={false} onExit={onExit} />
    );

    expect(await screen.findByText(/Nope/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the diagram' }));
    expect(onExit).toHaveBeenCalled();
  });

  it('falls back to a general message when the failure is not an Error', async () => {
    getCanvas.mockRejectedValue('nope');

    render(
      <PlaybackRun mapId="m1" playback={playback} published={false} onExit={onExit} />
    );

    expect(await screen.findByText(/The playback could not load/)).toBeTruthy();
  });

  it('reads the published copy when running a published playback', async () => {
    render(
      <PlaybackRun mapId="m1" playback={playback} published onExit={onExit} />
    );
    await screen.findByTestId('canvas');

    expect(getCanvas).toHaveBeenCalledWith('m1', true);
    expect(analyzeGet).toHaveBeenCalledWith('m1', true);
  });
});

describe('walking the story', () => {
  it('starts on the first step', async () => {
    await renderRun();

    expect(position()).toBe('Step 1 of 3');
  });

  it('cannot go back from the first step', async () => {
    await renderRun();

    expect(screen.getByRole('button', { name: '← Back' }).hasAttribute('disabled')).toBe(true);
  });

  it('advances and returns', async () => {
    await renderRun();

    fireEvent.click(screen.getByRole('button', { name: 'Forward →' }));
    expect(position()).toBe('Step 2 of 3');

    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(position()).toBe('Step 1 of 3');
  });

  it('stops at the last step', async () => {
    await renderRun();

    fireEvent.click(screen.getByRole('button', { name: 'Forward →' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forward →' }));

    expect(position()).toBe('Step 3 of 3');
    expect(screen.getByRole('button', { name: 'Forward →' }).hasAttribute('disabled')).toBe(true);
  });

  it('says step 0 of 0 rather than step 1 of nothing', async () => {
    await renderRun({ steps: [] });

    expect(position()).toBe('Step 0 of 0');
  });

  it('exits', async () => {
    await renderRun();

    fireEvent.click(screen.getByRole('button', { name: 'Exit' }));

    expect(onExit).toHaveBeenCalled();
  });

  it('shows the name and description of the playback', async () => {
    await renderRun();

    expect(screen.getByText('Refund story')).toBeTruthy();
    expect(screen.getByText('How a refund runs')).toBeTruthy();
  });

  it('copes with a playback that has no description', async () => {
    await renderRun({ description: null });

    expect(screen.queryByText('How a refund runs')).toBeNull();
  });
});

describe('steps against a diagram that has moved on', () => {
  it('skips steps whose elements have since been deleted', async () => {
    getCanvas.mockResolvedValue(canvasOf([node('A', 'Take the call'), node('C', 'Pay it')]));

    await renderRun();

    expect(position()).toBe('Step 1 of 2');
  });

  it('descends into a subprocess, depth-first', async () => {
    getCanvas.mockResolvedValue(
      canvasOf([
        node('A', 'Take the call'),
        node('A1', 'Sub one', 'A'),
        node('B', 'Check it'),
        node('C', 'Pay it'),
      ])
    );

    await renderRun();

    // A, then its child, then B and C.
    expect(position()).toBe('Step 1 of 4');
  });
});

describe('the diagram', () => {
  it('outlines the current step, dims what is off the path', async () => {
    await renderRun({ steps: ['A', 'B'] });

    expect(screen.getByTestId('node-A').getAttribute('data-outline')).toContain('--rw-color-focus)');
    expect(screen.getByTestId('node-C').getAttribute('data-opacity')).toBe('0.35');
  });

  it('marks steps already walked differently from the current one', async () => {
    await renderRun({ steps: ['A', 'B'] });

    fireEvent.click(screen.getByRole('button', { name: 'Forward →' }));

    expect(screen.getByTestId('node-A').getAttribute('data-outline')).toContain('--rw-color-focus-soft)');
    expect(screen.getByTestId('node-B').getAttribute('data-outline')).toContain('--rw-color-focus)');
  });

  it('leaves an unwalked step on the path at full strength', async () => {
    await renderRun({ steps: ['A', 'B'] });

    expect(screen.getByTestId('node-B').getAttribute('data-opacity')).toBe('');
    expect(screen.getByTestId('node-B').getAttribute('data-outline')).toBe('');
  });
});

describe('the step panel', () => {
  it('tells the current step’s story', async () => {
    await renderRun();

    expect(screen.getByText('Take the call')).toBeTruthy();
    expect(screen.getByText('business owner')).toBeTruthy();
    expect(screen.getByText('Support')).toBeTruthy();
  });

  it('joins a list property rather than printing it as an array', async () => {
    await renderRun();

    expect(screen.getByText('CRM, Billing')).toBeTruthy();
  });

  it('renders the documentation as markdown', async () => {
    await renderRun();

    expect(screen.getByText('first').tagName).toBe('STRONG');
  });

  it('says so when the step has nothing documented', async () => {
    getDetails.mockRejectedValue(new Error('none'));

    await renderRun();

    expect(await screen.findByText('Nothing documented on this step.')).toBeTruthy();
  });

  it('omits the properties list when there are none', async () => {
    getDetails.mockResolvedValue({ ...details, properties: {}, documentation: null });

    await renderRun();

    expect(screen.queryByText('business owner')).toBeNull();
  });
});

describe('what has accumulated so far', () => {
  it('says nothing has, before anything numeric is stepped', async () => {
    await renderRun();

    expect(screen.getByText('Nothing numeric accumulated yet.')).toBeTruthy();
  });

  it('rounds a plain number to two places', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [attribute('cost', 'Cost', 'number', [{ node_id: 'A', value: 2.3456 }])],
    });

    await renderRun();

    expect(screen.getByTestId('playback-totals').textContent).toContain('2.35');
  });

  it('gives a short duration in minutes', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [attribute('t', 'Time', 'duration', [{ node_id: 'A', value: 45 }])],
    });

    await renderRun();

    expect(screen.getByTestId('playback-totals').textContent).toContain('45 min');
  });

  it('gives a longer one in hours', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [attribute('t', 'Time', 'duration', [{ node_id: 'A', value: 120 }])],
    });

    await renderRun();

    expect(screen.getByTestId('playback-totals').textContent).toContain('2.0 hours');
  });

  it('gives a very long one in days', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [attribute('t', 'Time', 'duration', [{ node_id: 'A', value: 2880 }])],
    });

    await renderRun();

    expect(screen.getByTestId('playback-totals').textContent).toContain('2.0 days');
  });

  it('grows as the walk advances', async () => {
    analyzeGet.mockResolvedValue({
      attributes: [
        attribute('cost', 'Cost', 'number', [
          { node_id: 'A', value: 10 },
          { node_id: 'B', value: 5 },
        ]),
      ],
    });

    await renderRun();
    expect(screen.getByTestId('playback-totals').textContent).toContain('10');

    fireEvent.click(screen.getByRole('button', { name: 'Forward →' }));

    expect(screen.getByTestId('playback-totals').textContent).toContain('15');
  });
});
