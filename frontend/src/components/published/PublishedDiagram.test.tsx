/** @vitest-environment jsdom */
/**
 * The published diagram, read-only.
 *
 * The claim worth testing is that a viewer sees what the editor drew — the
 * same mapper, the same nodes — with every way to change it turned off.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import type { Canvas } from '../../services/api';

const getCanvas = vi.fn();

vi.mock('../../services/api', () => ({
  mapsApi: { getCanvas: (...a: unknown[]) => getCanvas(...a) },
}));

vi.mock('../../utils/canvasMapper', () => ({
  toFlow: (canvas: Canvas) => ({
    nodes: canvas.nodes.map((node) => ({ id: node.id, data: { label: node.label } })),
    edges: canvas.edges.map((edge) => ({ id: edge.id })),
  }),
}));

vi.mock('../nodes', () => ({ nodeTypes: {} }));

const flowProps: Record<string, unknown> = {};

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    children,
    nodes,
    ...rest
  }: {
    children?: ReactNode;
    nodes?: { id: string; data?: { label?: string | null } }[];
  }) => {
    Object.assign(flowProps, rest);
    return (
      <div data-testid="canvas">
        {(nodes ?? []).map((n) => (
          <span key={n.id}>{n.data?.label}</span>
        ))}
        {children}
      </div>
    );
  },
  Background: () => null,
}));

import PublishedDiagram from './PublishedDiagram';

const canvas = {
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
  nodes: [{ id: 'n1', label: 'Take the call' }],
  edges: [],
} as unknown as Canvas;

beforeEach(() => {
  vi.clearAllMocks();
  getCanvas.mockResolvedValue(canvas);
});

afterEach(cleanup);

it('spins until the diagram arrives', () => {
  getCanvas.mockReturnValue(new Promise(() => {}));

  render(<PublishedDiagram mapId="m1" />);

  expect(screen.getByRole('status')).toBeTruthy();
});

it('asks for the published copy, never the working one', async () => {
  render(<PublishedDiagram mapId="m1" />);

  await screen.findByTestId('canvas');
  expect(getCanvas).toHaveBeenCalledWith('m1', true);
});

it('draws what the editor drew', async () => {
  render(<PublishedDiagram mapId="m1" />);

  expect(await screen.findByText('Take the call')).toBeTruthy();
});

it('turns off every way to change it', async () => {
  render(<PublishedDiagram mapId="m1" />);
  await screen.findByTestId('canvas');

  expect(flowProps.nodesDraggable).toBe(false);
  expect(flowProps.nodesConnectable).toBe(false);
  expect(flowProps.elementsSelectable).toBe(false);
  expect(flowProps.deleteKeyCode).toBeNull();
});

it('reports a failure', async () => {
  getCanvas.mockRejectedValue(new Error('Nothing published'));

  render(<PublishedDiagram mapId="m1" />);

  expect(await screen.findByText('Nothing published')).toBeTruthy();
});

it('falls back to a general message when the failure is not an Error', async () => {
  getCanvas.mockRejectedValue('nope');

  render(<PublishedDiagram mapId="m1" />);

  expect(await screen.findByText('The published diagram could not load')).toBeTruthy();
});
