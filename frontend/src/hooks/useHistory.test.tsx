/** @vitest-environment jsdom */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { LIMIT, useHistory } from './useHistory';

/** A counter with undo, which is the smallest thing the hook is for. */
function Harness() {
  const [value, setValue] = useState(0);
  const { record, undo, redo, canUndo, canRedo, clear } = useHistory<number>();

  return (
    <div>
      <span data-testid="value">{value}</span>
      <span data-testid="can-undo">{canUndo ? 'yes' : 'no'}</span>
      <span data-testid="can-redo">{canRedo ? 'yes' : 'no'}</span>
      <button
        onClick={() => {
          record(value);
          setValue((current) => current + 1);
        }}
      >
        bump
      </button>
      <button
        onClick={() => {
          const previous = undo(value);
          if (previous !== null) setValue(previous);
        }}
      >
        undo
      </button>
      <button
        onClick={() => {
          const next = redo(value);
          if (next !== null) setValue(next);
        }}
      >
        redo
      </button>
      <button onClick={clear}>clear</button>
    </div>
  );
}

function value(): string {
  return screen.getByTestId('value').textContent ?? '';
}

function click(name: string, times = 1) {
  for (let i = 0; i < times; i += 1) {
    fireEvent.click(screen.getByText(name));
  }
}

afterEach(cleanup);

describe('undo and redo', () => {
  it('has nothing to undo to begin with', () => {
    render(<Harness />);

    expect(screen.getByTestId('can-undo').textContent).toBe('no');
    expect(screen.getByTestId('can-redo').textContent).toBe('no');
  });

  it('steps back to the previous value', () => {
    render(<Harness />);

    click('bump');
    click('undo');

    expect(value()).toBe('0');
  });

  it('reapplies what was undone', () => {
    render(<Harness />);

    click('bump');
    click('undo');
    click('redo');

    expect(value()).toBe('1');
  });

  it('walks back and forth across a ten-step history', () => {
    /** The acceptance criterion for #26, and the depth a real edit run needs. */
    render(<Harness />);

    click('bump', 10);
    expect(value()).toBe('10');

    click('undo', 10);
    expect(value()).toBe('0');
    expect(screen.getByTestId('can-undo').textContent).toBe('no');

    click('redo', 10);
    expect(value()).toBe('10');
  });

  it('stops at the beginning rather than going negative', () => {
    render(<Harness />);

    click('bump');
    click('undo', 5);

    expect(value()).toBe('0');
  });

  it('drops the redo branch once a new edit happens', () => {
    /** You cannot redo into a future that no longer follows from the present. */
    render(<Harness />);

    click('bump', 3);
    click('undo', 2);
    expect(screen.getByTestId('can-redo').textContent).toBe('yes');

    click('bump');

    expect(screen.getByTestId('can-redo').textContent).toBe('no');
  });

  it('forgets the oldest steps rather than growing without bound', () => {
    render(<Harness />);

    click('bump', LIMIT + 5);
    click('undo', LIMIT + 5);

    // Five steps were dropped off the front, so it cannot reach zero.
    expect(value()).toBe('5');
  });

  it('clears both directions', () => {
    render(<Harness />);

    click('bump', 2);
    click('undo');
    click('clear');

    expect(screen.getByTestId('can-undo').textContent).toBe('no');
    expect(screen.getByTestId('can-redo').textContent).toBe('no');
  });
});
