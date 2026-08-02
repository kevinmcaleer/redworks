/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const get = vi.fn();
const getCanvas = vi.fn();
const saveCanvas = vi.fn();

class FakeApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
  get isConflict() {
    return this.status === 409;
  }
  get isNotFound() {
    return this.status === 404;
  }
}

vi.mock('../services/api', () => ({
  ApiError: FakeApiError,
  mapsApi: {
    get: (...a: unknown[]) => get(...a),
    getCanvas: (...a: unknown[]) => getCanvas(...a),
    saveCanvas: (...a: unknown[]) => saveCanvas(...a),
  },
}));

const { useCanvas, SAVE_DEBOUNCE_MS } = await import('./useCanvas');

const stamps = { created_at: '2026-08-02T00:00:00Z', updated_at: '2026-08-02T00:00:00Z' };

const theMap = {
  id: 'm1',
  organization_id: 'o1',
  team_id: null,
  parent_map_id: null,
  created_by: 'u1',
  name: 'Test Map',
  description: null,
  version: 1,
  status: 'draft',
  ...stamps,
};

function emptyCanvas(version = 1) {
  return { map_id: 'm1', version, swimlanes: [], nodes: [], edges: [] };
}

function saveResult(version: number) {
  return {
    map_id: 'm1',
    version,
    swimlane_ids: {},
    node_ids: {},
    edge_ids: {},
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  get.mockReset().mockResolvedValue(theMap);
  getCanvas.mockReset().mockResolvedValue(emptyCanvas());
  saveCanvas.mockReset().mockResolvedValue(saveResult(2));
});

afterEach(() => {
  vi.useRealTimers();
});

async function renderLoaded() {
  const view = renderHook(() => useCanvas('m1'));
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

describe('useCanvas loading', () => {
  it('loads the map and its canvas', async () => {
    const { result } = await renderLoaded();

    expect(get).toHaveBeenCalledWith('m1');
    expect(getCanvas).toHaveBeenCalledWith('m1');
    expect(result.current.map?.name).toBe('Test Map');
    expect(result.current.saveState).toBe('idle');
  });

  it('converts the loaded canvas into React Flow nodes', async () => {
    getCanvas.mockResolvedValue({
      ...emptyCanvas(),
      nodes: [
        {
          id: 'n1',
          map_id: 'm1',
          swimlane_id: null,
          linked_map_id: null,
          type: 'task',
          label: 'Review',
          description: null,
          position_x: 5,
          position_y: 6,
          width: null,
          height: null,
          data: {},
          ...stamps,
        },
      ],
    });

    const { result } = await renderLoaded();

    expect(result.current.nodes).toHaveLength(1);
    expect(result.current.nodes[0].data.label).toBe('Review');
  });

  it('surfaces a load failure', async () => {
    getCanvas.mockRejectedValue(new Error('Map not found'));

    const { result } = await renderLoaded();

    expect(result.current.loadError).toBe('Map not found');
  });

  it('does nothing without a map id', async () => {
    renderHook(() => useCanvas(undefined));

    expect(get).not.toHaveBeenCalled();
  });
});

describe('useCanvas saving', () => {
  it('marks dirty immediately and saves after the debounce', async () => {
    const { result } = await renderLoaded();

    act(() => result.current.markDirty());
    expect(result.current.saveState).toBe('dirty');
    expect(saveCanvas).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    });

    await waitFor(() => expect(saveCanvas).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.saveState).toBe('saved'));
  });

  it('coalesces rapid edits into one save', async () => {
    const { result } = await renderLoaded();

    act(() => {
      result.current.markDirty();
      result.current.markDirty();
      result.current.markDirty();
    });
    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    });

    await waitFor(() => expect(saveCanvas).toHaveBeenCalledTimes(1));
  });

  it('sends the version it loaded, and adopts the one it is given back', async () => {
    getCanvas.mockResolvedValue(emptyCanvas(5));
    saveCanvas.mockResolvedValue(saveResult(6));
    const { result } = await renderLoaded();

    await act(async () => {
      await result.current.saveNow();
    });
    expect(saveCanvas.mock.calls[0][1].version).toBe(5);

    await act(async () => {
      await result.current.saveNow();
    });
    expect(saveCanvas.mock.calls[1][1].version).toBe(6);
  });

  it('saveNow bypasses the debounce', async () => {
    const { result } = await renderLoaded();

    await act(async () => {
      await result.current.saveNow();
    });

    expect(saveCanvas).toHaveBeenCalledTimes(1);
  });

  it('reports a non-conflict failure as an error', async () => {
    saveCanvas.mockRejectedValue(new Error('Server exploded'));
    const { result } = await renderLoaded();

    await act(async () => {
      await result.current.saveNow();
    });

    expect(result.current.saveState).toBe('error');
    expect(result.current.saveError).toBe('Server exploded');
  });
});

describe('useCanvas conflict handling', () => {
  async function conflicted() {
    saveCanvas.mockRejectedValue(new FakeApiError(409, 'Stale canvas: map is at version 3'));
    const view = await renderLoaded();
    await act(async () => {
      await view.result.current.saveNow();
    });
    return view;
  }

  it('enters the conflict state on a 409', async () => {
    const { result } = await conflicted();

    expect(result.current.saveState).toBe('conflict');
    expect(result.current.saveError).toContain('version 3');
  });

  it('stops autosaving once conflicted, rather than clobbering the other editor', async () => {
    const { result } = await conflicted();
    saveCanvas.mockClear();

    act(() => result.current.markDirty());
    await act(async () => {
      vi.advanceTimersByTime(SAVE_DEBOUNCE_MS * 3);
    });

    expect(saveCanvas).not.toHaveBeenCalled();
    expect(result.current.saveState).toBe('conflict');
  });

  it('ignores an explicit save while conflicted', async () => {
    const { result } = await conflicted();
    saveCanvas.mockClear();

    await act(async () => {
      await result.current.saveNow();
    });

    expect(saveCanvas).not.toHaveBeenCalled();
  });

  it('reload clears the conflict and restores the server copy', async () => {
    const { result } = await conflicted();
    getCanvas.mockResolvedValue(emptyCanvas(3));
    saveCanvas.mockResolvedValue(saveResult(4));

    await act(async () => {
      await result.current.reload();
    });

    expect(result.current.saveState).toBe('idle');

    // Saving works again, now at the version the server actually holds.
    await act(async () => {
      await result.current.saveNow();
    });
    expect(saveCanvas).toHaveBeenLastCalledWith('m1', expect.objectContaining({ version: 3 }));
  });
});
