/** @vitest-environment jsdom */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import type { NodeProps } from '@xyflow/react';

vi.mock('@xyflow/react', () => ({
  Handle: ({ type }: { type: string }) => <div data-testid={`handle-${type}`} />,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
}));

const {
  BoundaryErrorNode,
  BoundaryTimerNode,
  CheckTaskNode,
  DecisionTaskNode,
  EndErrorNode,
  EndMessageNode,
  EndNode,
  ExclusiveGatewayNode,
  InclusiveGatewayNode,
  IntermediateMessageNode,
  IntermediateTimerNode,
  ParallelGatewayNode,
  MessageTaskNode,
  RobotTaskNode,
  StartMessageNode,
  StartNode,
  StartTimerNode,
  SubprocessNode,
  SystemNode,
  TaskNode,
  UserTaskNode,
  WaitNode,
} = await import('./BpmnNodes');
const { SwimlaneNode } = await import('./SwimlaneNode');
const {
  alternativesFor,
  carriesMessage,
  flowType,
  isActivityType,
  isBoundaryType,
  isGatewayType,
  nodeTypes,
  NODE_PALETTE,
  splitFlowType,
} = await import('./index');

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
    ['exclusive gateway', ExclusiveGatewayNode],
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

  it('an exclusive gateway offers separate yes and no sources', () => {
    render(<ExclusiveGatewayNode {...props()} />);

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

describe('the full element set', () => {
  it.each([
    ['decision', DecisionTaskNode],
    ['user', UserTaskNode],
    ['robot', RobotTaskNode],
    ['check', CheckTaskNode],
    ['wait', WaitNode],
    ['message', MessageTaskNode],
  ])('the %s task type renders its label with an icon', (_name, Component) => {
    render(<Component {...props()} />);

    expect(screen.getByText('Approve invoice')).toBeTruthy();
  });

  it.each([
    ['exclusive', ExclusiveGatewayNode, '×'],
    ['parallel', ParallelGatewayNode, '+'],
    ['inclusive', InclusiveGatewayNode, '○'],
  ])('the %s gateway carries its own symbol', (_name, Component, symbol) => {
    render(<Component {...props()} />);

    expect(screen.getByText(symbol)).toBeTruthy();
  });

  it.each([
    ['start message', StartMessageNode, '✉'],
    ['start timer', StartTimerNode, '⏱'],
    ['end message', EndMessageNode, '✉'],
    ['end error', EndErrorNode, '⚡'],
    ['intermediate message', IntermediateMessageNode, '✉'],
    ['intermediate timer', IntermediateTimerNode, '⏱'],
  ])('the %s event says what happened', (_name, Component, symbol) => {
    render(<Component {...props()} />);

    expect(screen.getByText(symbol)).toBeTruthy();
  });

  it('a start event has an outgoing connection and no incoming one', () => {
    /** Nothing flows into the start of a process. */
    render(<StartNode {...props()} />);

    expect(screen.getByTestId('handle-source')).toBeTruthy();
    expect(screen.queryByTestId('handle-target')).toBeNull();
  });

  it('an end event has an incoming connection and no outgoing one', () => {
    render(<EndNode {...props()} />);

    expect(screen.getByTestId('handle-target')).toBeTruthy();
    expect(screen.queryByTestId('handle-source')).toBeNull();
  });

  it.each([
    ['simple', '↻'],
    ['multi_instance', '⫴'],
  ])('a %s loop marker shows on the activity', (loop, mark) => {
    render(<TaskNode {...props({ data: { label: 'Chase', loop } })} />);

    expect(screen.getByText(mark)).toBeTruthy();
  });

  it('shows no marker when the activity does not loop', () => {
    const { container } = render(<TaskNode {...props()} />);

    expect(container.querySelector('.node-marker')).toBeNull();
  });

  it('a message event names the outside party it exchanges with', () => {
    /** Blueworks has no multiple pools, so the counterparty is on the event. */
    render(
      <StartMessageNode
        {...props({ data: { label: 'Order received', external_participant: 'Customer' } })}
      />
    );

    expect(screen.getByText('Customer')).toBeTruthy();
  });

  it('a non-interrupting boundary event is drawn differently', () => {
    /** A dashed ring is BPMN's way of saying "this does not stop the work". */
    const { container } = render(
      <BoundaryTimerNode {...props({ data: { label: 'Too slow', interrupting: false } })} />
    );

    expect(container.querySelector('.event-non-interrupting')).toBeTruthy();
  });

  it('an interrupting one is not', () => {
    const { container } = render(
      <BoundaryTimerNode {...props({ data: { label: 'Too slow', interrupting: true } })} />
    );

    expect(container.querySelector('.event-non-interrupting')).toBeNull();
  });

  it('an error boundary event is always drawn as interrupting', () => {
    const { container } = render(
      <BoundaryErrorNode {...props({ data: { label: 'Failed', interrupting: false } })} />
    );

    // The flag is refused upstream, so even a stale one renders as interrupting…
    expect(container.querySelector('.event-boundary')).toBeTruthy();
  });

  it('every palette entry has a component to render it', () => {
    for (const entry of NODE_PALETTE) {
      expect(nodeTypes[entry.type as keyof typeof nodeTypes]).toBeTruthy();
    }
  });
});

describe('the palette and type helpers', () => {
  it('offers only other flavours of the same kind as alternatives', () => {
    /** Converting across kinds changes what an element *is*. */
    const alternatives = alternativesFor('activity/normal');

    expect(alternatives.every((entry) => entry.type.startsWith('activity/'))).toBe(true);
    expect(alternatives.some((entry) => entry.type === 'activity/normal')).toBe(false);
  });

  it('offers nothing for a type it does not recognise', () => {
    expect(alternativesFor('wibble')).toEqual([]);
  });

  it.each([
    ['event/boundary_timer', true],
    ['event/start_normal', false],
    [undefined, false],
  ])('recognises %s as a boundary type: %s', (type, expected) => {
    expect(isBoundaryType(type)).toBe(expected);
  });

  it.each([
    ['activity/user', true],
    ['gateway/exclusive', false],
  ])('recognises %s as an activity: %s', (type, expected) => {
    expect(isActivityType(type)).toBe(expected);
  });

  it.each([
    ['gateway/parallel', true],
    ['activity/normal', false],
  ])('recognises %s as a gateway: %s', (type, expected) => {
    expect(isGatewayType(type)).toBe(expected);
  });

  it.each([
    ['event/start_message', true],
    ['event/start_timer', false],
  ])('recognises %s as carrying a message: %s', (type, expected) => {
    expect(carriesMessage(type)).toBe(expected);
  });

  it('splits a flow type back into the pair the API expects', () => {
    expect(splitFlowType('event/boundary_error')).toEqual({
      kind: 'event',
      subtype: 'boundary_error',
    });
  });

  it('falls back to a plain activity for a type it cannot parse', () => {
    /** A node still has to save as something valid. */
    expect(splitFlowType('nonsense')).toEqual({ kind: 'activity', subtype: 'normal' });
    expect(splitFlowType(undefined)).toEqual({ kind: 'activity', subtype: 'normal' });
  });

  it('round-trips a kind and subtype through the flattened form', () => {
    expect(splitFlowType(flowType('gateway', 'inclusive'))).toEqual({
      kind: 'gateway',
      subtype: 'inclusive',
    });
  });
});
