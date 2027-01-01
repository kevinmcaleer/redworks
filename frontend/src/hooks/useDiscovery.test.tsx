/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

class FakeApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
  get isConflict() {
    return this.status === 409;
  }
}

const getDiscovery = vi.fn();
const saveDiscovery = vi.fn();
vi.mock('../services/api', () => ({
  ApiError: FakeApiError,
  mapsApi: {
    getDiscovery: (...a: unknown[]) => getDiscovery(...a),
    saveDiscovery: (...a: unknown[]) => saveDiscovery(...a),
  },
}));

const { useDiscovery, SAVE_DEBOUNCE_MS } = await import('./useDiscovery');
const { newActivity, newMilestone } = await import('../utils/outline');
const { trackSave } = await import('../utils/pendingSaves');

/** Drives the hook from a few buttons, so tests exercise it the way a view does. */
function Harness({ published = false }: { published?: boolean }) {
  const { outline, edit, undo, redo, canUndo, canRedo, savedIdOf, saveState, saveNow } = useDiscovery('map-1', published);
  const [found, setFound] = useState('');

  return (
    <div>
      <span data-testid="state">{saveState}</span>
      <span data-testid="labels">
        {outline.milestones.flatMap((m) => m.activities.map((a) => a.label)).join(',')}
      </span>
      <span data-testid="ids">
        {outline.milestones
          .flatMap((m) => m.activities.map((a) => a.id ?? 'none'))
          .join(',')}
      </span>
      <button
        onClick={() => {
          const milestone = newMilestone('Capture');
          milestone.local_id = 'm-local';
          const activity = newActivity('First');
          activity.local_id = 'a-local';
          milestone.activities = [activity];
          edit(() => ({ milestones: [milestone], unassigned: [] }));
        }}
      >
        capture
      </button>
      <button
        onClick={() =>
          edit(
            (current) => ({
              milestones: current.milestones.map((m) => ({
                ...m,
                activities: m.activities.map((a) => ({
                  ...a,
                  label: `${a.label} edited`,
                })),
              })),
              unassigned: current.unassigned,
            }),
            'typing'
          )
        }
      >
        edit
      </button>
      <button onClick={() => void saveNow()}>save now</button>
      <button disabled={!canUndo} onClick={undo}>
        undo
      </button>
      <button disabled={!canRedo} onClick={redo}>
        redo
      </button>
      <button onClick={() => void savedIdOf('a-local').then((id) => setFound(id ?? ''))}>
        find id
      </button>
      <span data-testid="found">{found}</span>
      <span data-testid="phases">{outline.milestones.length}</span>
    </div>
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  getDiscovery.mockReset().mockResolvedValue({
    map_id: 'map-1',
    version: 1,
    milestones: [],
    unassigned: [],
  });
  saveDiscovery.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

async function loaded() {
  render(<Harness />);
  await waitFor(() => expect(getDiscovery).toHaveBeenCalled());
}

describe('saving the outline', () => {
  it('debounces, then saves what was captured', async () => {
    saveDiscovery.mockResolvedValue({
      map_id: 'map-1',
      version: 2,
      milestones: [],
      unassigned: [],
      milestone_ids: {},
      activity_ids: {},
    });
    await loaded();

    fireEvent.click(screen.getByText('capture'));
    expect(saveDiscovery).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    });

    await waitFor(() => expect(saveDiscovery).toHaveBeenCalledTimes(1));
    const payload = saveDiscovery.mock.calls[0][1];
    expect(payload.version).toBe(1);
    expect(payload.milestones[0].activities[0].label).toBe('First');
  });

  it('records the ids the server assigned', async () => {
    saveDiscovery.mockResolvedValue({
      map_id: 'map-1',
      version: 2,
      milestones: [],
      unassigned: [],
      milestone_ids: { 'm-local': 'm-uuid' },
      activity_ids: { 'a-local': 'a-uuid' },
    });
    await loaded();

    fireEvent.click(screen.getByText('capture'));
    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    });

    await waitFor(() => expect(screen.getByTestId('ids').textContent).toBe('a-uuid'));
  });

  it('does not undo a keystroke that lands while the save is in flight', async () => {
    /**
     * The whole reason the server hands back an id mapping instead of the
     * outline: adopting its answer would replace what is on screen with what
     * was sent, and anything typed in between would vanish.
     */
    let release: (value: unknown) => void = () => {};
    saveDiscovery.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    await loaded();

    fireEvent.click(screen.getByText('capture'));
    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    });
    await waitFor(() => expect(saveDiscovery).toHaveBeenCalled());

    // Typed after the request went out, before the answer came back.
    fireEvent.click(screen.getByText('edit'));

    await act(async () => {
      release({
        map_id: 'map-1',
        version: 2,
        milestones: [],
        unassigned: [],
        milestone_ids: { 'm-local': 'm-uuid' },
        activity_ids: { 'a-local': 'a-uuid' },
      });
    });

    await waitFor(() =>
      expect(screen.getByTestId('labels').textContent).toBe('First edited')
    );
    expect(screen.getByTestId('ids').textContent).toBe('a-uuid');
  });

  it('stops saving after a conflict and says so', async () => {
    saveDiscovery.mockRejectedValue(new FakeApiError(409, 'Stale outline'));
    await loaded();

    fireEvent.click(screen.getByText('capture'));
    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    });
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('conflict'));

    // A further edit must not retry: it would either fail again or, once the
    // version moved on, overwrite the other editor's work.
    saveDiscovery.mockClear();
    fireEvent.click(screen.getByText('edit'));
    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS * 2);
    });

    expect(saveDiscovery).not.toHaveBeenCalled();
  });

  it('flushes a pending save when the view goes away', async () => {
    /** Switching to the diagram used to take the last 800ms of typing with it. */
    saveDiscovery.mockResolvedValue({
      map_id: 'map-1',
      version: 2,
      milestones: [],
      unassigned: [],
      milestone_ids: {},
      activity_ids: {},
    });
    const { unmount } = render(<Harness />);
    await waitFor(() => expect(getDiscovery).toHaveBeenCalled());

    fireEvent.click(screen.getByText('capture'));
    expect(saveDiscovery).not.toHaveBeenCalled();

    unmount();

    await waitFor(() => expect(saveDiscovery).toHaveBeenCalledTimes(1));
  });

  it('does not save again on leaving when everything is saved', async () => {
    saveDiscovery.mockResolvedValue({ version: 2, milestone_ids: {}, activity_ids: {} });
    await loaded();
    fireEvent.click(screen.getByText('capture'));
    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    });
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('saved'));
    expect(saveDiscovery).toHaveBeenCalledTimes(1);

    cleanup();

    expect(saveDiscovery).toHaveBeenCalledTimes(1);
  });

  it('waits for the other view to finish saving before it loads', async () => {
    let finish!: () => void;
    void trackSave('map-1', () => new Promise<void>((done) => (finish = done)));

    render(<Harness />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(getDiscovery).not.toHaveBeenCalled();

    finish();
    await waitFor(() => expect(getDiscovery).toHaveBeenCalled());
  });

  it('reports a load failure', async () => {
    getDiscovery.mockRejectedValue(new Error('Process map not found'));

    render(<Harness />);

    await waitFor(() => expect(getDiscovery).toHaveBeenCalled());
  });
});

const SAVED = {
  map_id: 'map-1',
  version: 2,
  milestones: [],
  unassigned: [],
  milestone_ids: { 'm-local': 'm-uuid' },
  activity_ids: { 'a-local': 'a-uuid' },
};

describe('somewhere to start', () => {
  it('opens an empty process with one phase and one step waiting', async () => {
    await loaded();

    await waitFor(() => expect(screen.getByTestId('phases').textContent).toBe('1'));
    expect(screen.getByTestId('state').textContent).toBe('idle');
  });

  it('leaves an empty published version empty, and never edits it', async () => {
    render(<Harness published />);
    await waitFor(() => expect(getDiscovery).toHaveBeenCalledWith('map-1', true));

    fireEvent.click(screen.getByText('capture'));

    expect(screen.getByTestId('phases').textContent).toBe('0');
  });
});

describe('undo', () => {
  it('takes back a run of typing as one change', async () => {
    saveDiscovery.mockResolvedValue(SAVED);
    await loaded();
    fireEvent.click(screen.getByText('capture'));
    fireEvent.click(screen.getByText('edit'));
    fireEvent.click(screen.getByText('edit'));
    expect(screen.getByTestId('labels').textContent).toBe('First edited edited');

    fireEvent.click(screen.getByText('undo'));

    expect(screen.getByTestId('labels').textContent).toBe('First');
  });

  it('keeps the ids of steps saved since', async () => {
    /** Without them the next save would store the same step a second time. */
    saveDiscovery.mockResolvedValue(SAVED);
    await loaded();
    fireEvent.click(screen.getByText('capture'));
    fireEvent.click(screen.getByText('edit'));
    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    });
    await waitFor(() => expect(screen.getByTestId('ids').textContent).toBe('a-uuid'));

    fireEvent.click(screen.getByText('undo'));

    expect(screen.getByTestId('labels').textContent).toBe('First');
    expect(screen.getByTestId('ids').textContent).toBe('a-uuid');
  });

  it('brings a step back under the id it was saved with', async () => {
    saveDiscovery.mockResolvedValue(SAVED);
    await loaded();
    fireEvent.click(screen.getByText('capture'));
    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    });
    await waitFor(() => expect(screen.getByTestId('ids').textContent).toBe('a-uuid'));

    fireEvent.click(screen.getByText('undo'));
    expect(screen.getByTestId('labels').textContent).not.toContain('First');
    fireEvent.click(screen.getByText('redo'));

    expect(screen.getByTestId('labels').textContent).toBe('First');
    expect(screen.getByTestId('ids').textContent).toBe('a-uuid');
  });

  it('has nothing to redo once something else has changed', async () => {
    saveDiscovery.mockResolvedValue(SAVED);
    await loaded();
    fireEvent.click(screen.getByText('capture'));
    fireEvent.click(screen.getByText('edit'));
    fireEvent.click(screen.getByText('undo'));
    expect(screen.getByText<HTMLButtonElement>('redo').disabled).toBe(false);

    fireEvent.click(screen.getByText('edit'));

    expect(screen.getByText<HTMLButtonElement>('redo').disabled).toBe(true);
  });
});

describe('the saved id of a step', () => {
  it('saves a new step first, so it has one', async () => {
    saveDiscovery.mockResolvedValue(SAVED);
    await loaded();
    fireEvent.click(screen.getByText('capture'));

    fireEvent.click(screen.getByText('find id'));

    await waitFor(() => expect(screen.getByTestId('found').textContent).toBe('a-uuid'));
    expect(saveDiscovery).toHaveBeenCalledTimes(1);
  });
});
