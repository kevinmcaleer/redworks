import { useEffect, useRef, type RefObject } from 'react';

/**
 * Escape, pressed in here or with nothing focused.
 *
 * Menus and dialogs hold the focus outside the root, so theirs is left alone,
 * and so is the one that gives up a drag.
 */
export function useEscape(root: RefObject<HTMLElement | null>, onEscape: () => void) {
  const latest = useRef(onEscape);
  useEffect(() => {
    latest.current = onEscape;
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const from = event.target as Node;
      const here = from === document.body || root.current?.contains(from);
      if (!here || root.current?.querySelector('.is-dragging')) return;
      latest.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [root]);
}
