/** @vitest-environment jsdom */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import Toolbar, { type SaveState } from './Toolbar';

afterEach(cleanup);

function renderToolbar(over: Partial<React.ComponentProps<typeof Toolbar>> = {}) {
  const props = {
    mapName: 'Order Fulfilment',
    saveState: 'idle' as SaveState,
    onAddSwimlane: vi.fn(),
    onSaveNow: vi.fn(),
    onPaletteDrop: vi.fn(),
    ...over,
  };
  render(<Toolbar {...props} />);
  return props;
}

/**
 * jsdom does not implement PointerEvent, so fireEvent would fall back to a
 * plain Event and silently discard clientX/clientY from the init dict. They
 * have to be defined on the event object directly.
 */
function pointerEvent(target: Document | Element, type: string, x: number, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clientX', { value: x });
  Object.defineProperty(event, 'clientY', { value: y });
  Object.defineProperty(event, 'button', { value: 0 });
  fireEvent(target, event);
}

describe('Toolbar', () => {
  it('shows the map name', () => {
    renderToolbar();

    expect(screen.getByText('Order Fulfilment')).toBeTruthy();
  });

  it('offers every palette item as a draggable', () => {
    renderToolbar();

    const types = [
      'event/start_normal',
      'event/end_normal',
      'activity/normal',
      'gateway/exclusive',
      'activity/service',
      'activity/subprocess',
    ];
    for (const type of types) {
      expect(screen.getByTestId(`palette-${type}`)).toBeTruthy();
    }
  });

  it('says what a chip is for before it is touched', () => {
    renderToolbar();

    expect(
      screen.getByTestId('palette-activity/normal').getAttribute('title')
    ).toBe('Task — drag onto the canvas');
  });

  it('a drag grows a ghost that sticks to the pointer', () => {
    renderToolbar();

    pointerEvent(screen.getByTestId('palette-activity/normal'), 'pointerdown', 10, 10);
    // Still within the click threshold: pressing is not yet dragging.
    expect(screen.queryByTestId('palette-drag-ghost')).toBeNull();

    pointerEvent(document, 'pointermove', 60, 80);
    const ghost = screen.getByTestId('palette-drag-ghost') as HTMLElement;
    expect(ghost.textContent).toBe('Task');
    expect(ghost.style.left).toBe('60px');
    expect(ghost.style.top).toBe('80px');

    pointerEvent(document, 'pointermove', 200, 150);
    expect(ghost.style.left).toBe('200px');
    expect(ghost.style.top).toBe('150px');
  });

  it('releasing the drag reports the type and the drop point', () => {
    const props = renderToolbar();

    pointerEvent(screen.getByTestId('palette-activity/service'), 'pointerdown', 10, 10);
    pointerEvent(document, 'pointermove', 300, 200);
    pointerEvent(document, 'pointerup', 300, 200);

    expect(props.onPaletteDrop).toHaveBeenCalledWith('activity/service', {
      x: 300,
      y: 200,
    });
    expect(screen.queryByTestId('palette-drag-ghost')).toBeNull();
  });

  it('a plain click is not a drag', () => {
    const props = renderToolbar();

    pointerEvent(screen.getByTestId('palette-activity/normal'), 'pointerdown', 10, 10);
    pointerEvent(document, 'pointerup', 10, 10);

    expect(props.onPaletteDrop).not.toHaveBeenCalled();
  });

  it('Escape abandons the drag', () => {
    const props = renderToolbar();

    pointerEvent(screen.getByTestId('palette-activity/normal'), 'pointerdown', 10, 10);
    pointerEvent(document, 'pointermove', 60, 80);
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByTestId('palette-drag-ghost')).toBeNull();
    pointerEvent(document, 'pointerup', 60, 80);
    expect(props.onPaletteDrop).not.toHaveBeenCalled();
  });

  it('adds a swimlane', () => {
    const props = renderToolbar();

    fireEvent.click(screen.getByRole('button', { name: /\+ swimlane/i }));

    expect(props.onAddSwimlane).toHaveBeenCalled();
  });

  it('saves on demand', () => {
    const props = renderToolbar();

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(props.onSaveNow).toHaveBeenCalled();
  });
});

describe('save indicator', () => {
  it('shows nothing when idle', () => {
    renderToolbar({ saveState: 'idle' });

    expect(screen.queryByText(/saving|saved|unsaved|conflict/i)).toBeNull();
  });

  it.each([
    ['dirty', /unsaved changes/i],
    ['saved', /^saved$/i],
    ['conflict', /conflict/i],
  ] as const)('renders the %s state', (state, pattern) => {
    renderToolbar({ saveState: state });

    expect(screen.getByText(pattern)).toBeTruthy();
  });

  it('shows a spinner while saving and disables the save button', () => {
    renderToolbar({ saveState: 'saving' });

    expect(screen.getByText(/saving/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: /^save$/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('surfaces the error message', () => {
    renderToolbar({ saveState: 'error', errorMessage: 'Server exploded' });

    expect(screen.getByText('Server exploded')).toBeTruthy();
  });

  it('falls back to a generic message when the error has no detail', () => {
    renderToolbar({ saveState: 'error' });

    expect(screen.getByText(/save failed/i)).toBeTruthy();
  });
});
