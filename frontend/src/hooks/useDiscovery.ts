import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, mapsApi, type Discovery } from '../services/api';
import type { SaveState } from '../components/Toolbar';
import { applyIds, EMPTY_OUTLINE, withLocalIds, type Outline } from '../utils/outline';
import { savesSettled, trackSave } from '../utils/pendingSaves';

export const SAVE_DEBOUNCE_MS = 800;

interface UseDiscoveryResult {
  outline: Outline;
  /** Replace the outline and schedule a save. One call per user gesture. */
  update: (next: Outline) => void;
  loading: boolean;
  loadError: string | null;
  saveState: SaveState;
  saveError: string | null;
  saveNow: () => Promise<void>;
  reload: () => Promise<void>;
}

function toOutline(discovery: Discovery): Outline {
  return withLocalIds(discovery.milestones, discovery.unassigned);
}

/**
 * Owns the discovery map's persistence: load, debounced save, 409 recovery.
 *
 * Deliberately close to `useCanvas`, and deliberately not shared with it. They
 * look alike but the shapes they hold have nothing in common, and folding both
 * into one hook would mean a parameterised save path that neither view could
 * be read in isolation.
 *
 * `update` takes the whole outline rather than offering add/move/rename
 * operations. The editor rebuilds it from an immutable helper on every
 * keystroke, so a single setter keeps the state and the save payload trivially
 * the same thing.
 */
export function useDiscovery(mapId: string | undefined): UseDiscoveryResult {
  const [outline, setOutline] = useState<Outline>(EMPTY_OUTLINE);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const versionRef = useRef(1);
  const outlineRef = useRef<Outline>(EMPTY_OUTLINE);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const conflictRef = useRef(false);

  outlineRef.current = outline;

  const load = useCallback(async () => {
    if (!mapId) return;

    setLoading(true);
    setLoadError(null);
    try {
      // The view just left may still be saving its last edit.
      await savesSettled(mapId);
      const discovery = await mapsApi.getDiscovery(mapId);
      setOutline(toOutline(discovery));
      versionRef.current = discovery.version;
      conflictRef.current = false;
      setSaveState('idle');
      setSaveError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load this outline');
    } finally {
      setLoading(false);
    }
  }, [mapId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(async () => {
    if (!mapId || savingRef.current) {
      pendingRef.current = savingRef.current;
      return;
    }

    await trackSave(mapId, async () => {
      savingRef.current = true;
      setSaveState('saving');
      setSaveError(null);

      try {
        const saved = await mapsApi.saveDiscovery(mapId, {
          version: versionRef.current,
          milestones: outlineRef.current.milestones,
          unassigned: outlineRef.current.unassigned,
        });
        // Only the ids are taken from the answer. Adopting the whole outline
        // would be simpler, but it would undo any keystroke that arrived while
        // the request was in flight — which on a slow connection is exactly the
        // "my typing disappeared" bug.
        setOutline((current) =>
          applyIds(current, saved.milestone_ids, saved.activity_ids)
        );
        versionRef.current = saved.version;
        setSaveState('saved');
      } catch (err) {
        if (err instanceof ApiError && err.isConflict) {
          conflictRef.current = true;
          pendingRef.current = false;
          setSaveState('conflict');
          setSaveError(err.message);
        } else {
          setSaveState('error');
          setSaveError(err instanceof Error ? err.message : 'Save failed');
        }
      } finally {
        savingRef.current = false;
        if (pendingRef.current) {
          pendingRef.current = false;
          void save();
        }
      }
    });
  }, [mapId]);

  const update = useCallback(
    (next: Outline) => {
      setOutline(next);
      outlineRef.current = next;

      // A conflict must be resolved deliberately — retrying would either fail
      // again or, once the version moved on, overwrite the other editor's work.
      if (conflictRef.current) return;

      setSaveState('dirty');
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void save();
      }, SAVE_DEBOUNCE_MS);
    },
    [save]
  );

  const saveNow = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (conflictRef.current) return;
    await save();
  }, [save]);

  const reload = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    await load();
  }, [load]);

  // A pending save must not be lost to a view switch or a navigation. The
  // debounce means an edit can be up to 800ms unsaved, and unmounting used to
  // clear the timer and take the edit with it.
  const flushRef = useRef<() => void>(() => {});
  flushRef.current = () => {
    if (!timerRef.current) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
    void save();
  };

  useEffect(() => {
    return () => flushRef.current();
  }, []);

  return {
    outline,
    update,
    loading,
    loadError,
    saveState,
    saveError,
    saveNow,
    reload,
  };
}
