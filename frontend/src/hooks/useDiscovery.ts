import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, mapsApi, type Discovery, type Problem } from '../services/api';
import type { SaveState } from '../components/Toolbar';
import {
  applyIds,
  EMPTY_OUTLINE,
  findActivity,
  newActivity,
  newMilestone,
  withLocalIds,
  type Outline,
} from '../utils/outline';
import { savesSettled, trackSave } from '../utils/pendingSaves';
import { useHistory } from './useHistory';

export const SAVE_DEBOUNCE_MS = 800;

interface UseDiscoveryResult {
  outline: Outline;
  /**
   * Change the outline and schedule a save. One call per user gesture.
   *
   * Edits in a row with the same `gesture` undo as one, so undoing a rename
   * takes back the name rather than its last letter.
   */
  edit: (change: (current: Outline) => Outline, gesture?: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Pain points by step id. They save on their own, outside the outline. */
  problems: Record<string, Problem[]>;
  setProblems: (stepId: string, problems: Problem[]) => void;
  /** The diagram says more than the outline can. */
  handDrawn: boolean;
  /** The saved id of a step, saving first if it is too new to have one. */
  savedIdOf: (localId: string) => Promise<string | null>;
  loading: boolean;
  loadError: string | null;
  saveState: SaveState;
  saveError: string | null;
  saveNow: () => Promise<void>;
  reload: () => Promise<void>;
}

export function toOutline(discovery: Discovery): Outline {
  return {
    ...withLocalIds(discovery.milestones, discovery.unassigned),
    laneOrder: discovery.lane_order,
    procedure: discovery.procedure,
  };
}

/** Somewhere to start typing. It is saved with the first thing typed. */
function orBlankPage(outline: Outline): Outline {
  if (outline.milestones.length > 0 || outline.unassigned.length > 0) return outline;
  return {
    milestones: [{ ...newMilestone(), activities: [newActivity()] }],
    unassigned: [],
  };
}

/**
 * Owns the discovery map's persistence: load, debounced save, 409 recovery.
 *
 * Deliberately close to `useCanvas`, and deliberately not shared with it. They
 * look alike but the shapes they hold have nothing in common, and folding both
 * into one hook would mean a parameterised save path that neither view could
 * be read in isolation.
 *
 * `edit` takes a function over the whole outline rather than offering
 * add/move/rename operations. Those are the immutable helpers in
 * `utils/outline`, so a single setter keeps the state and the save payload
 * trivially the same thing.
 *
 * With `published`, it reads what viewers see and nothing can be edited.
 */
export function useDiscovery(
  mapId: string | undefined,
  published = false
): UseDiscoveryResult {
  const [outline, setOutline] = useState<Outline>(EMPTY_OUTLINE);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [problems, setAllProblems] = useState<Record<string, Problem[]>>({});
  const [handDrawn, setHandDrawn] = useState(false);
  const {
    record,
    undo: stepBack,
    redo: stepForward,
    canUndo,
    canRedo,
    clear: clearHistory,
  } = useHistory<Outline>();

  const gestureRef = useRef<string | undefined>(undefined);
  // Every id the server has handed out, so a restored outline names the steps
  // that were saved after it was put aside.
  const assignedRef = useRef<{
    milestones: Record<string, string>;
    activities: Record<string, string>;
  }>({ milestones: {}, activities: {} });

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
      const discovery = published
        ? await mapsApi.getDiscovery(mapId, true)
        : await mapsApi.getDiscovery(mapId);
      const loaded = toOutline(discovery);
      setOutline(published ? loaded : orBlankPage(loaded));
      setAllProblems(discovery.problems ?? {});
      setHandDrawn(discovery.hand_drawn ?? false);
      clearHistory();
      versionRef.current = discovery.version;
      conflictRef.current = false;
      setSaveState('idle');
      setSaveError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load this outline');
    } finally {
      setLoading(false);
    }
  }, [mapId, published, clearHistory]);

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
          lane_order: outlineRef.current.laneOrder,
          procedure: outlineRef.current.procedure,
        });
        // Only the ids are taken from the answer. Adopting the whole outline
        // would be simpler, but it would undo any keystroke that arrived while
        // the request was in flight — which on a slow connection is exactly the
        // "my typing disappeared" bug.
        const assigned = assignedRef.current;
        Object.assign(assigned.milestones, saved.milestone_ids);
        Object.assign(assigned.activities, saved.activity_ids);
        const named = applyIds(
          outlineRef.current,
          saved.milestone_ids,
          saved.activity_ids
        );
        outlineRef.current = named;
        setOutline(named);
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

  const replace = useCallback(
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

  const edit = useCallback(
    (change: (current: Outline) => Outline, gesture?: string) => {
      const before = outlineRef.current;
      const next = change(before);
      if (next === before || published) return;

      if (gesture === undefined || gesture !== gestureRef.current) {
        record(before);
      }
      gestureRef.current = gesture;
      replace(next);
    },
    [replace, published, record]
  );

  const restore = useCallback(
    (remembered: Outline | null) => {
      if (!remembered) return;
      const { milestones, activities } = assignedRef.current;
      gestureRef.current = undefined;
      replace(applyIds(remembered, milestones, activities));
    },
    [replace]
  );

  const undo = useCallback(
    () => restore(stepBack(outlineRef.current)),
    [restore, stepBack]
  );
  const redo = useCallback(
    () => restore(stepForward(outlineRef.current)),
    [restore, stepForward]
  );

  const setProblems = useCallback((stepId: string, next: Problem[]) => {
    setAllProblems((current) => ({ ...current, [stepId]: next }));
  }, []);

  const saveNow = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (conflictRef.current) return;
    await save();
  }, [save]);

  const savedIdOf = useCallback(
    async (localId: string) => {
      const idNow = () => findActivity(outlineRef.current, localId)?.id ?? null;
      if (!idNow()) {
        await saveNow();
        if (mapId) await savesSettled(mapId);
      }
      return idNow();
    },
    [saveNow, mapId]
  );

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
    edit,
    undo,
    redo,
    canUndo,
    canRedo,
    problems,
    setProblems,
    handDrawn,
    savedIdOf,
    loading,
    loadError,
    saveState,
    saveError,
    saveNow,
    reload,
  };
}
