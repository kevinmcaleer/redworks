import { useCallback, useEffect, useRef, type RefObject } from 'react';

/**
 * Send the caret to a box by its `data-focus` key, once it is on screen.
 *
 * The box is often one the same keystroke has just asked for, so the focus has
 * to wait for the render that draws it.
 */
export function useFocusKey(root: RefObject<HTMLElement | null>): (key: string) => void {
  const wanted = useRef<string | null>(null);

  useEffect(() => {
    if (!wanted.current) return;
    const box = root.current?.querySelector<HTMLElement>(
      `[data-focus="${wanted.current}"]`
    );
    if (!box) return;
    wanted.current = null;
    box.focus();
  });

  return useCallback((key: string) => {
    wanted.current = key;
  }, []);
}
