/** @vitest-environment jsdom */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import type { NodeProps } from '@xyflow/react';

vi.mock('@xyflow/react', () => ({
  Handle: ({ type }: { type: string }) => <div data-testid={`handle-${type}`} />,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
}));

const {
  DecisionNode,
  EndNode,
  StartNode,
  SubprocessNode,
  SystemNode,
  TaskNode,
} = await import('./BpmnNodes');
const { SwimlaneNode } = await import('./SwimlaneNode');
const { nodeTypes, NODE_PALETTE } = await import('./index');

function props(over: Record<string, unknown> = {}): NodeProps {
  return {
    id: 'n1',
    data: { label: 'Approve invoice' },
    selected: false,
    type: 'task',
    dragging: false,
    zIndex: 0,
    isConnectable: true,
    positionAbsoluteX: 0,
    positionAbsoluteY: 0,
    ...over,
  } as unknown as NodeProps;
}

afterEach(cleanup);

describe('BPMN node components', () => {
  it.each([
    ['task', TaskNode],
    ['decision', DecisionNode],
    ['system', SystemNode],
    ['subprocess', SubprocessNode],
  ])('%s renders its label', (_name, Component) => {
    render(<Component {...props()} />);

    expect(screen.getByText('Approve invoice')).toBeTruthy();
  });

  it.each([
    ['start', StartNode],
    ['end', EndNode],
  ])('%s carries its label as a title rather than visible text', (_name, Component) => {
    const { container } = render(<Component {...props()} />);

    expect(container.querySelector('[title="Approve invoice"]')).toBeTruthy();
  });

  it('renders an empty label without crashing', () => {
    const { container } = render(<TaskNode {...props({ data: {} })} />);

    expect(container.querySelector('.react-flow__node-task')).toBeTruthy();
  });

  it('a task connects on both sides', () => {
    render(<TaskNode {...props()} />);

    expect(screen.getByTestId('handle-target')).toBeTruthy();
    expect(screen.getByTestId('handle-source')).toBeTruthy();
  });

  it('a start node only sources, an end node only targets', () => {
    const { unmount } = render(<StartNode {...props()} />);
    expect(screen.getByTestId('handle-source')).toBeTruthy();
    expect(screen.queryByTestId('handle-target')).toBeNull();
    unmount();

    render(<EndNode {...props()} />);
    expect(screen.getByTestId('handle-target')).toBeTruthy();
    expect(screen.queryByTestId('handle-source')).toBeNull();
  });

  it('a decision offers separate yes and no sources', () => {
    render(<DecisionNode {...props()} />);

    expect(screen.getAllByTestId('handle-source')).toHaveLength(2);
  });
});

describe('SwimlaneNode', () => {
  it('shows the lane name', () => {
    render(<SwimlaneNode {...props({ data: { label: 'Finance' } })} />);

    expect(screen.getByText('Finance')).toBeTruthy();
  });

  it('appends the role when there is one', () => {
    render(<SwimlaneNode {...props({ data: { label: 'Finance', role: 'Approver' } })} />);

    expect(screen.getByText(/Approver/)).toBeTruthy();
  });

  it('falls back to a placeholder name', () => {
    render(<SwimlaneNode {...props({ data: {} })} />);

    expect(screen.getByText('Untitled lane')).toBeTruthy();
  });

  it('applies a custom colour to the header', () => {
    const { container } = render(
      <SwimlaneNode {...props({ data: { label: 'Ops', color: '#ff0000' } })} />
    );

    const header = container.querySelector('.swimlane-header') as HTMLElement;
    expect(header.style.background).toBe('rgb(255, 0, 0)');
  });

  it('marks itself selected', () => {
    const { container } = render(
      <SwimlaneNode {...props({ data: { label: 'Ops' }, selected: true })} />
    );

    expect(container.querySelector('.swimlane-selected')).toBeTruthy();
  });
});

describe('nodeTypes registry', () => {
  it('registers every palette type', () => {
    for (const item of NODE_PALETTE) {
      expect(nodeTypes[item.type as keyof typeof nodeTypes]).toBeTruthy();
    }
  });

  it('registers the swimlane type, which is not in the palette', () => {
    // Lanes are added from the toolbar button, not dragged from the palette.
    const paletteTypes: string[] = NODE_PALETTE.map((n) => n.type);

    expect(nodeTypes.swimlane).toBeTruthy();
    expect(paletteTypes).not.toContain('swimlane');
  });
});
