import { useCallback, useEffect, useRef, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { ApiError, mapsApi, type Milestone, type ProcessMap } from '../services/api';
import { applySaveResult, toFlow, toSavePayload } from '../utils/canvasMapper';
import type { SaveState } from '../components/Toolbar';

export const SAVE_DEBOUNCE_MS = 800;

interface UseCanvasResult {
  map: ProcessMap | null;
  nodes: Node[];
  edges: Edge[];
  setNodes: React.Dispatch<React.SetStateAction<Node[]>>;
  setEdges: React.Dispatch<React.SetStateAction<Edge[]>>;
  loading: boolean;
  loadError: string | null;
  saveState: SaveState;
  saveError: string | null;
  /** Records a local edit, scheduling a debounced save. */
  markDirty: () => void;
  saveNow: () => Promise<void>;
  /** Discard local edits and re-read the server's copy (409 recovery). */
  reload: () => Promise<void>;
}

/**
 * Owns the canvas's persistence lifecycle: load, debounced full-replace save,
 * and stale-version recovery.
 *
 * The save is deliberately a whole-canvas replace, matching the Roadmap 01
 * contract. `version` is the optimistic-concurrency token — the server rejects
 * a stale save with 409 having written nothing, and this hook surfaces that as
 * a conflict the user resolves by reloading rather than silently clobbering.
 */
export function useCanvas(mapId: string | undefined): UseCanvasResult {
  const [map, setMap] = useState<ProcessMap | null>(null);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  // Refs so the debounced save always reads current values without being
  // re-created on every keystroke.
  const versionRef = useRef(1);
  // Not state: the diagram never renders milestones, it only has to hand
  // them back so that saving the diagram does not delete the outline.
  const milestonesRef = useRef<Milestone[]>([]);
  const nodesRef = useRef<Node[]>([]);
  const edgesRef = useRef<Edge[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  // Kept in a ref, not read from state, so the debounce callback sees the
  // current value rather than the one captured when it was scheduled.
  const conflictRef = useRef(false);

  nodesRef.current = nodes;
  edgesRef.current = edges;

  const load = useCallback(async () => {
    if (!mapId) return;

    setLoading(true);
    setLoadError(null);
    try {
      const [mapData, canvas] = await Promise.all([
        mapsApi.get(mapId),
        mapsApi.getCanvas(mapId),
      ]);
      const flow = toFlow(canvas);
      setMap(mapData);
      setNodes(flow.nodes);
      setEdges(flow.edges);
      versionRef.current = flow.version;
      milestonesRef.current = flow.milestones;
      conflictRef.current = false;
      setSaveState('idle');
      setSaveError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load this map');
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

    savingRef.current = true;
    setSaveState('saving');
    setSaveError(null);

    try {
      const payload = toSavePayload(
        nodesRef.current,
        edgesRef.current,
        versionRef.current,
        milestonesRef.current
      );
      const result = await mapsApi.saveCanvas(mapId, payload);

      // Adopt the server's ids so the canvas and the database stay in step.
      const remapped = applySaveResult(nodesRef.current, edgesRef.current, result);
      setNodes(remapped.nodes);
      setEdges(remapped.edges);
      versionRef.current = result.version;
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
  }, [mapId]);

  const markDirty = useCallback(() => {
    // A conflict must be resolved deliberately — retrying would either fail
    // again or, once the version moved on, overwrite the other editor's work.
    if (conflictRef.current) return;

    setSaveState('dirty');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      void save();
    }, SAVE_DEBOUNCE_MS);
  }, [save]);

  const saveNow = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (conflictRef.current) return;
    await save();
  }, [save]);

  const reload = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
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
    map,
    nodes,
    edges,
    setNodes,
    setEdges,
    loading,
    loadError,
    saveState,
    saveError,
    markDirty,
    saveNow,
    reload,
  };
}
