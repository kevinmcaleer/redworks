import { useEffect, useState, type RefObject } from 'react';

/** How wide an element is, kept up to date while `watching`. */
export function useElementWidth(
  element: RefObject<HTMLElement | null>,
  watching: boolean
): number | null {
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    const target = element.current;
    if (!watching || !target) return;
    const observer = new ResizeObserver(() => setWidth(target.clientWidth));
    observer.observe(target);
    return () => observer.disconnect();
  }, [element, watching]);

  return watching ? width : null;
}
