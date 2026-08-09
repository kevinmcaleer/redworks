/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const list = vi.fn();
const remove = vi.fn();

vi.mock('../../services/api', () => ({
  playbacksApi: {
    list: (...a: unknown[]) => list(...a),
    remove: (...a: unknown[]) => remove(...a),
  },
}));

// Offcanvas asks the window about breakpoints; jsdom has no matchMedia.
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as typeof window.matchMedia;

const { default: PlaybacksPanel } = await import('./PlaybacksPanel');

const PLAYBACK = {
  id: 'p1',
  name: 'Happy path',
  description: 'The order that goes right',
  steps: ['a', 'b', 'c'],
  order_index: 0,
};

const onRun = vi.fn();
const onAuthor = vi.fn();

function renderPanel(readOnly = false) {
  return render(
    <PlaybacksPanel
      mapId="m1"
      readOnly={readOnly}
      published={false}
      onClose={() => {}}
      onRun={onRun}
      onAuthor={onAuthor}
    />
  );
}

beforeEach(() => {
  list.mockReset().mockResolvedValue([PLAYBACK]);
  remove.mockReset().mockResolvedValue(undefined);
  onRun.mockReset();
  onAuthor.mockReset();
});

afterEach(cleanup);

describe('PlaybacksPanel', () => {
  it('the picker shows each playback with its name and description', async () => {
    renderPanel();

    expect(await screen.findByText('Happy path')).toBeTruthy();
    expect(screen.getByText('The order that goes right')).toBeTruthy();
    expect(screen.getByText('3 steps')).toBeTruthy();
  });

  it('runs a playback', async () => {
    renderPanel();
    await screen.findByText('Happy path');

    fireEvent.click(screen.getByRole('button', { name: 'Run' }));

    expect(onRun).toHaveBeenCalledWith(PLAYBACK);
  });

  it('copies a link that opens directly in run mode', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    renderPanel();
    await screen.findByText('Happy path');

    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));

    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('/maps/m1/diagram?playback=p1')
    );
  });

  it('read-only means run, not author', async () => {
    renderPanel(true);
    await screen.findByText('Happy path');

    expect(screen.getByRole('button', { name: 'Run' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New playback' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('deletes a playback and reloads the list', async () => {
    renderPanel();
    await screen.findByText('Happy path');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith('m1', 'p1');
      expect(list).toHaveBeenCalledTimes(2);
    });
  });
});
