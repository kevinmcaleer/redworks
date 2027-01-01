import { useEffect, useState } from 'react';
import { mapsApi, type Landscape } from '../services/api';
import { contextOfStep, type StepContext } from '../utils/stepContext';
import { toOutline } from './useDiscovery';

/**
 * For a map below a step: what comes into that step and what follows it, read
 * from the parent process. Null for any other process, and while it loads.
 */
export function useStepContext(
  mapId: string,
  landscape: Landscape | null,
  published: boolean
): StepContext | null {
  const [found, setFound] = useState<{ mapId: string; context: StepContext | null } | null>(
    null
  );
  const parentId =
    landscape?.processes.find((each) => each.id === mapId)?.parent_map_id ?? null;

  useEffect(() => {
    if (!landscape || !parentId) return;
    let cancelled = false;
    mapsApi
      .getDiscovery(parentId, published)
      .then((discovery) => {
        if (cancelled) return;
        setFound({
          mapId,
          context: contextOfStep(landscape, parentId, toOutline(discovery), mapId),
        });
      })
      // The map is whole without it: it only loses what surrounds it.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapId, landscape, parentId, published]);

  return parentId && found?.mapId === mapId ? found.context : null;
}
