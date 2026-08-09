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
    ...over,
  };
  render(<Toolbar {...props} />);
  return props;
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

  it('sets the node type on drag start', () => {
    renderToolbar();
    const setData = vi.fn();

    fireEvent.dragStart(screen.getByTestId('palette-activity/normal'), {
      dataTransfer: { setData, effectAllowed: '' },
    });

    expect(setData).toHaveBeenCalledWith('application/reactflow', 'activity/normal');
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
