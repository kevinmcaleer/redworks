/** @vitest-environment jsdom */
/**
 * What gets drawn on top of a node: its number, its problem count, its
 * classification colour and the Analyze bar.
 *
 * These decorations each carry a judgement — a clash is flagged rather than
 * resolved, an absent measurement is not drawn as a zero — so they are worth
 * pinning down separately from the shapes they sit on.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import type { NodeProps } from '@xyflow/react';

vi.mock('@xyflow/react', () => ({
  Handle: ({ type }: { type: string }) => <div data-testid={`handle-${type}`} />,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
}));

const { TaskNode, IntermediateMessageNode } = await import('./BpmnNodes');

function props(data: Record<string, unknown> = {}): NodeProps {
  return {
    id: 'n1',
    data: { label: 'Approve invoice', ...data },
    selected: false,
    type: 'task',
    dragging: false,
    zIndex: 0,
    isConnectable: true,
    positionAbsoluteX: 0,
    positionAbsoluteY: 0,
  } as unknown as NodeProps;
}

function renderTask(data: Record<string, unknown> = {}) {
  return render(<TaskNode {...props(data)} />);
}

afterEach(cleanup);

describe('the classification colour', () => {
  it('paints the box when one is applied', () => {
    const { container } = renderTask({ color: '#ff0000' });

    const box = container.querySelector('.react-flow__node-task') as HTMLElement;
    expect(box.style.backgroundColor).toBeTruthy();
  });

  it('leaves it unpainted when the colour is an empty string', () => {
    const { container } = renderTask({ color: '' });

    const box = container.querySelector('.react-flow__node-task') as HTMLElement;
    expect(box.style.backgroundColor).toBe('');
  });

  it('ignores a colour that is not a string', () => {
    const { container } = renderTask({ color: 42 });

    const box = container.querySelector('.react-flow__node-task') as HTMLElement;
    expect(box.style.backgroundColor).toBe('');
  });
});

describe('the step number', () => {
  it('is drawn when the blueprint shows numbers', () => {
    renderTask({ number: '3' });

    expect(screen.getByText('3')).toBeTruthy();
  });

  it('is absent when there is no number to show', () => {
    const { container } = renderTask();

    expect(container.querySelector('.node-number')).toBeNull();
  });

  it('ignores a number that arrived as something other than a string', () => {
    const { container } = renderTask({ number: 3 });

    expect(container.querySelector('.node-number')).toBeNull();
  });

  it('reads as an ordinary step when the number is unique', () => {
    const { container } = renderTask({ number: '3' });

    const badge = container.querySelector('.node-number') as HTMLElement;
    expect(badge.getAttribute('title')).toBe('Step 3');
    expect(badge.className).not.toContain('node-number-clash');
  });

  it('is flagged, not silently renumbered, when two elements share it', () => {
    const { container } = renderTask({ number: '3', numberClash: true });

    const badge = container.querySelector('.node-number') as HTMLElement;
    expect(badge.className).toContain('node-number-clash');
    expect(badge.getAttribute('title')).toBe('Number 3 is used more than once');
  });
});

describe('the problem count', () => {
  it('says nothing when nothing is wrong', () => {
    const { container } = renderTask({ problemCount: 0 });

    expect(container.querySelector('.node-problems')).toBeNull();
  });

  it('says nothing when the count is missing entirely', () => {
    const { container } = renderTask();

    expect(container.querySelector('.node-problems')).toBeNull();
  });

  it('ignores a count that is not a number', () => {
    const { container } = renderTask({ problemCount: 'three' });

    expect(container.querySelector('.node-problems')).toBeNull();
  });

  it('counts one problem in the singular', () => {
    const { container } = renderTask({ problemCount: 1 });

    expect(container.querySelector('.node-problems')!.getAttribute('title')).toBe(
      '1 problem recorded here'
    );
  });

  it('counts several in the plural', () => {
    const { container } = renderTask({ problemCount: 3 });

    expect(container.querySelector('.node-problems')!.getAttribute('title')).toBe(
      '3 problems recorded here'
    );
  });
});

describe('the loop marker', () => {
  it('marks a simple loop', () => {
    renderTask({ loop: 'simple' });

    expect(screen.getByText('↻')).toBeTruthy();
  });

  it('marks a multi-instance loop differently', () => {
    renderTask({ loop: 'multi_instance' });

    expect(screen.getByText('⫴')).toBeTruthy();
  });

  it('marks nothing for a loop value it does not know', () => {
    renderTask({ loop: 'something_else' });

    expect(screen.queryByText('↻')).toBeNull();
    expect(screen.queryByText('⫴')).toBeNull();
  });
});

describe('the Analyze overlay', () => {
  it('is absent on an element that holds no value', () => {
    const { container } = renderTask();

    // A zero-width bar everywhere would read as "measured, nothing found".
    expect(container.querySelector('.node-analyze')).toBeNull();
  });

  it('is absent when the values arrived as the wrong types', () => {
    const { container } = renderTask({ analyzeRatio: 'half', analyzeDisplay: 12 });

    expect(container.querySelector('.node-analyze')).toBeNull();
  });

  it('shows the value on its own when there is nothing to scale it against', () => {
    const { container } = renderTask({ analyzeDisplay: 'high' });

    expect(screen.getByText('high')).toBeTruthy();
    expect(container.querySelector('.node-analyze-bar')).toBeNull();
  });

  it('shows a bar on its own when there is a ratio but no words for it', () => {
    const { container } = renderTask({ analyzeRatio: 0.5 });

    expect(container.querySelector('.node-analyze-bar')).toBeTruthy();
    expect(container.querySelector('.node-analyze-value')).toBeNull();
  });

  it('sizes the bar to the ratio', () => {
    const { container } = renderTask({ analyzeRatio: 0.5, analyzeDisplay: '50' });

    const bar = container.querySelector('.node-analyze-bar') as HTMLElement;
    expect(bar.style.width).toBe('50%');
  });

  it('keeps a tiny value visible rather than drawing nothing', () => {
    const { container } = renderTask({ analyzeRatio: 0.001 });

    const bar = container.querySelector('.node-analyze-bar') as HTMLElement;
    expect(bar.style.width).toBe('4%');
  });

  it('never overflows the box', () => {
    const { container } = renderTask({ analyzeRatio: 5 });

    const bar = container.querySelector('.node-analyze-bar') as HTMLElement;
    expect(bar.style.width).toBe('100%');
  });
});

describe('the outside party on a message event', () => {
  it('is named when there is one, trimmed', () => {
    const { container } = render(
      <IntermediateMessageNode {...props({ external_participant: '  Supplier  ' })} />
    );

    expect(container.querySelector('.event-party')!.textContent).toBe('Supplier');
    // The exchange is named in the title too, since the chip is small.
    expect(container.querySelector('[title="Exchanged with Supplier"]')).toBeTruthy();
  });

  it('is left off when the name is only whitespace', () => {
    const { container } = render(
      <IntermediateMessageNode {...props({ external_participant: '   ' })} />
    );

    expect(container.querySelector('.event-party')).toBeNull();
  });

  it('is left off when it is not a string at all', () => {
    const { container } = render(
      <IntermediateMessageNode {...props({ external_participant: 7 })} />
    );

    expect(container.querySelector('.event-party')).toBeNull();
  });
});
