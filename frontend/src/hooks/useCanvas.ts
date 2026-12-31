import { useCallback, useEffect, useRef, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import {
  ApiError,
  mapsApi,
  type GridGeometry,
  type Milestone,
  type ProcessMap,
  type Swimlane,
} from '../services/api';
import { applySaveResult, toFlow, toSavePayload } from '../utils/canvasMapper';
import { DEFAULT_GRID } from '../utils/diagramGrid';
import { mergeRemoteCanvas } from '../utils/realtimeMerge';
import { useHistory } from './useHistory';
import type { SaveState } from '../components/Toolbar';
import { savesSettled, trackSave } from '../utils/pendingSaves';

/** One undoable state of the diagram. */
export interface CanvasSnapshot {
  nodes: Node[];
  edges: Edge[];
}

export const SAVE_DEBOUNCE_MS = 800;

interface UseCanvasResult {
  map: ProcessMap | null;
  nodes: Node[];
  edges: Edge[];
  /** Lane bands and stage columns the diagram is drawn on. */
  lanes: Swimlane[];
  milestones: Milestone[];
  /** The dimensions auto-layout works in, as the server reports them. */
  grid: GridGeometry;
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
  /**
   * Another editor's save landed: adopt the server's canvas, keeping only
   * this editor's unsaved elements — element-level last-write-wins.
   */
  applyRemote: () => Promise<void>;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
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
  const [lanes, setLanes] = useState<Swimlane[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [grid, setGrid] = useState<GridGeometry>(DEFAULT_GRID);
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
  // Bands grow to hold their fullest cell, so the save has to read lanes off
  // the same geometry the server laid them out on.
  const gridRef = useRef<GridGeometry>(DEFAULT_GRID);
  const nodesRef = useRef<Node[]>([]);
  const edgesRef = useRef<Edge[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  // Kept in a ref, not read from state, so the debounce callback sees the
  // current value rather than the one captured when it was scheduled.
  const conflictRef = useRef(false);
  // What the server last confirmed, so a remote merge can tell "touched
  // since the last save" from "unchanged" per element.
  const savedRef = useRef<CanvasSnapshot>({ nodes: [], edges: [] });

  // Destructured to the individual callbacks, which are stable. Depending on
  // the returned object instead would re-create `load` every time the undo
  // depth changed — and `load` clears the history, so that is a loop.
  const {
    record,
    undo: undoStep,
    redo: redoStep,
    clear: clearHistory,
    canUndo,
    canRedo,
  } = useHistory<CanvasSnapshot>();
  // What the last committed state was, so an edit can record the value it is
  // replacing. Updated after render, and read in the event handler *before*
  // the next render, which is what makes it the previous state.
  const committedRef = useRef<CanvasSnapshot>({ nodes: [], edges: [] });

  nodesRef.current = nodes;
  edgesRef.current = edges;

  useEffect(() => {
    committedRef.current = { nodes, edges };
  }, [nodes, edges]);

  const load = useCallback(async () => {
    if (!mapId) return;

    setLoading(true);
    setLoadError(null);
    try {
      // The view just left may still be saving its last edit.
      await savesSettled(mapId);
      const [mapData, canvas] = await Promise.all([
        mapsApi.get(mapId),
        mapsApi.getCanvas(mapId),
      ]);
      const flow = toFlow(canvas);
      setMap(mapData);
      setNodes(flow.nodes);
      setEdges(flow.edges);
      setLanes(canvas.swimlanes);
      setMilestones(canvas.milestones ?? []);
      setGrid(canvas.grid ?? DEFAULT_GRID);
      gridRef.current = canvas.grid ?? DEFAULT_GRID;
      versionRef.current = flow.version;
      milestonesRef.current = flow.milestones;
      savedRef.current = { nodes: flow.nodes, edges: flow.edges };
      conflictRef.current = false;
      // Reloading is a fresh start, not a step you can undo back across.
      clearHistory();
      setSaveState('idle');
      setSaveError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load this map');
    } finally {
      setLoading(false);
    }
  }, [mapId, clearHistory]);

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
        const payload = toSavePayload(
          nodesRef.current,
          edgesRef.current,
          versionRef.current,
          milestonesRef.current,
          gridRef.current
        );
        const result = await mapsApi.saveCanvas(mapId, payload);

        // Adopt the server's ids so the canvas and the database stay in step.
        const remapped = applySaveResult(nodesRef.current, edgesRef.current, result);
        setNodes(remapped.nodes);
        setEdges(remapped.edges);
        versionRef.current = result.version;
        savedRef.current = { nodes: remapped.nodes, edges: remapped.edges };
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

  const markDirty = useCallback(() => {
    // Remember what is being replaced. The ref still holds the previous state
    // because React has not re-rendered since the handler called setNodes.
    record(committedRef.current);

    // A conflict must be resolved deliberately — retrying would either fail
    // again or, once the version moved on, overwrite the other editor's work.
    if (conflictRef.current) return;

    setSaveState('dirty');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void save();
    }, SAVE_DEBOUNCE_MS);
  }, [save, record]);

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

  const applyRemote = useCallback(async () => {
    if (!mapId || conflictRef.current) return;
    try {
      const canvas = await mapsApi.getCanvas(mapId);
      const remote = toFlow(canvas);
      versionRef.current = remote.version;
      setLanes(canvas.swimlanes);
      setMilestones(canvas.milestones ?? []);
      milestonesRef.current = remote.milestones;

      const editing =
        timerRef.current !== null || savingRef.current || pendingRef.current;
      if (!editing) {
        setNodes(remote.nodes);
        setEdges(remote.edges);
      } else {
        // Keep only what this editor has touched since their last save; the
        // scheduled save writes those over the top — LWW, per element.
        const merged = mergeRemoteCanvas(
          { nodes: nodesRef.current, edges: edgesRef.current },
          savedRef.current,
          { nodes: remote.nodes, edges: remote.edges }
        );
        setNodes(merged.nodes);
        setEdges(merged.edges);
      }
      savedRef.current = { nodes: remote.nodes, edges: remote.edges };
    } catch {
      // Stale is fine: the debounced-save flow and its 409 prompt still hold.
    }
  }, [mapId]);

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

  const step = useCallback(
    (take: (current: CanvasSnapshot) => CanvasSnapshot | null) => {
      const restored = take({ nodes: nodesRef.current, edges: edgesRef.current });
      if (!restored) return;

      setNodes(restored.nodes);
      setEdges(restored.edges);
      committedRef.current = restored;

      // An undo is an edit like any other as far as the server is concerned.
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

  const undo = useCallback(() => step(undoStep), [step, undoStep]);
  const redo = useCallback(() => step(redoStep), [step, redoStep]);

  return {
    map,
    nodes,
    edges,
    lanes,
    milestones,
    grid,
    setNodes,
    setEdges,
    loading,
    loadError,
    saveState,
    saveError,
    markDirty,
    saveNow,
    reload,
    applyRemote,
    undo,
    redo,
    canUndo,
    canRedo,
  };
}
