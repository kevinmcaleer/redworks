import { useCallback, useRef, useState } from 'react';

/**
 * Session undo and redo over whole snapshots of a value.
 *
 * Snapshots rather than reversible commands: a canvas is plain data, so
 * remembering what it looked like is both simpler and impossible to get subtly
 * wrong — a command that failed to invert itself exactly would corrupt the
 * document in a way nobody would notice until much later.
 *
 * The cost is memory, and it is small: a few dozen copies of a graph with a few
 * hundred nodes. `LIMIT` caps it anyway.
 *
 * Session-scoped, matching Blueworks. It is not a revision history — Roadmap 12
 * is — but a constrained-layout editor without undo destroys work, because the
 * one thing you cannot do is put an element back by hand.
 */
export const LIMIT = 50;

export interface History<T> {
  /** Remember the state before an edit. Call with the value being replaced. */
  record: (previous: T) => void;
  /** Step back. Returns what to restore, or null when there is nothing. */
  undo: (current: T) => T | null;
  redo: (current: T) => T | null;
  canUndo: boolean;
  canRedo: boolean;
  clear: () => void;
}

export function useHistory<T>(): History<T> {
  const past = useRef<T[]>([]);
  const future = useRef<T[]>([]);
  // Mirrored into state only so that buttons re-render when it changes; the
  // refs are what the callbacks read, so a rapid burst of edits cannot race a
  // stale render.
  const [depth, setDepth] = useState({ past: 0, future: 0 });

  const sync = useCallback(() => {
    setDepth({ past: past.current.length, future: future.current.length });
  }, []);

  const record = useCallback(
    (previous: T) => {
      past.current.push(previous);
      if (past.current.length > LIMIT) past.current.shift();
      // A new edit invalidates the redo branch: you cannot redo your way into
      // a future that no longer follows from the present.
      future.current = [];
      sync();
    },
    [sync]
  );

  const undo = useCallback(
    (current: T): T | null => {
      const previous = past.current.pop();
      if (previous === undefined) return null;
      future.current.push(current);
      sync();
      return previous;
    },
    [sync]
  );

  const redo = useCallback(
    (current: T): T | null => {
      const next = future.current.pop();
      if (next === undefined) return null;
      past.current.push(current);
      sync();
      return next;
    },
    [sync]
  );

  const clear = useCallback(() => {
    past.current = [];
    future.current = [];
    sync();
  }, [sync]);

  return {
    record,
    undo,
    redo,
    canUndo: depth.past > 0,
    canRedo: depth.future > 0,
    clear,
  };
}
