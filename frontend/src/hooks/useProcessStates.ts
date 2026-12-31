import { useEffect, useState } from 'react';
import { mapsApi, type ProcessStates } from '../services/api';
import { withLocalIds } from '../utils/outline';
import type { ProcessState } from '../utils/compareStates';

interface Loaded {
  states: ProcessStates;
  /** What this future state is compared with. */
  current: ProcessState | null;
}

/** The outline a future state was proposed from, as this reader may see it. */
async function loadCurrent(id: string, published: boolean): Promise<ProcessState | null> {
  try {
    const found = await mapsApi.getDiscovery(id, published);
    return {
      outline: withLocalIds(found.milestones, found.unassigned),
      problems: found.problems ?? {},
    };
  } catch {
    // Not published, most often. The future state still reads on its own.
    return null;
  }
}

/** The current and future state of a process, and the current one's outline. */
export function useProcessStates(mapId: string, published: boolean) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const states = await mapsApi.getStates(mapId);
      const isFuture = states.future?.id === mapId;
      const current =
        isFuture && states.current
          ? await loadCurrent(states.current.id, published)
          : null;
      if (!cancelled) setLoaded({ states, current });
    };
    // The way across to the other state is an extra, not the page.
    load().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapId, published]);

  return { states: loaded?.states ?? null, current: loaded?.current ?? null };
}
