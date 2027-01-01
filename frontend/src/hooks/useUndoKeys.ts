import { useEffect } from 'react';

/** Spread onto a box whose text is the outline's, so undo there is ours. */
export const OUTLINE_FIELD = { 'data-outline-field': '' };

const TEXT_FIELD = 'textarea, input:not([type="checkbox"], [type="radio"])';

/** Text that is not part of the outline yet, or a dialog drawn over it. */
function hasItsOwnUndo(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[aria-modal="true"]')) return true;
  return target.matches(TEXT_FIELD) && !target.matches('[data-outline-field]');
}

/**
 * Ctrl+Z or Cmd+Z to undo, with Shift to redo.
 *
 * A box that edits the outline uses the outline's history and not the
 * browser's: the caret moves to a new box with every step added, and the
 * browser has nothing to undo there. Any other box, such as a search or a pain
 * point being written, keeps the browser's own undo.
 */
export function useUndoKeys(undo: () => void, redo: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;

    const onKey = (event: KeyboardEvent) => {
      const combined = (event.ctrlKey || event.metaKey) && !event.altKey;
      if (!combined || event.key.toLowerCase() !== 'z') return;
      if (hasItsOwnUndo(event.target)) return;

      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, enabled]);
}
