import { useCallback, useEffect, useRef, useState } from 'react';

/** How far the pointer goes before a press is a drag rather than a click. */
const THRESHOLD = 5;
/** How near an edge of the scrolling area starts it scrolling. */
const EDGE = 48;
const SCROLL_STEP = 14;
const SCROLL_EVERY_MS = 16;

interface Drag<Target> {
  id: string;
  x: number;
  y: number;
  target: Target | null;
}

interface DragOptions<Target> {
  /** Where a drop at this point of the window would go. */
  targetAt: (x: number, y: number) => Target | null;
  onDrop: (id: string, target: Target) => void;
}

/** The nearest thing around an element that scrolls the maps. */
const scrollerOf = (element: Element) => element.closest('.ws-canvas, .ls-scroll');

/** How far to scroll along one axis, for a pointer near either end of it. */
function pull(at: number, from: number, to: number): number {
  if (at < from + EDGE) return -SCROLL_STEP;
  return at > to - EDGE ? SCROLL_STEP : 0;
}

/** The click that ends a drag is not a click on what was dragged. */
function swallowClick() {
  const stop = (event: Event) => {
    event.stopPropagation();
    // A link would still be followed by the browser itself.
    event.preventDefault();
  };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }));
}

/**
 * Dragging with a mouse or a pen.
 *
 * Built on pointer events because Firefox will not start its own drag from a
 * button, which is what the cards are. A finger is left to scroll the map.
 */
export function useDrag<Target>(options: DragOptions<Target>) {
  const [drag, setDrag] = useState<Drag<Target> | null>(null);
  const optionsRef = useRef(options);
  const stopRef = useRef<() => void>(() => {});
  useEffect(() => {
    optionsRef.current = options;
  });
  useEffect(() => () => stopRef.current(), []);

  const start = useCallback((event: React.PointerEvent, id: string) => {
    if (event.button !== 0 || event.pointerType === 'touch') return;
    const from = { x: event.clientX, y: event.clientY };
    const scroller = scrollerOf(event.currentTarget);
    let current: Drag<Target> | null = null;

    const moveTo = (x: number, y: number) => {
      current = { id, x, y, target: optionsRef.current.targetAt(x, y) };
      setDrag(current);
    };
    const onMove = ({ clientX: x, clientY: y }: PointerEvent) => {
      if (current || Math.hypot(x - from.x, y - from.y) >= THRESHOLD) moveTo(x, y);
    };
    const scroll = () => {
      if (!current || !scroller) return;
      const { left, right, top, bottom } = scroller.getBoundingClientRect();
      const before = [scroller.scrollLeft, scroller.scrollTop];
      scroller.scrollLeft += pull(current.x, left, right);
      scroller.scrollTop += pull(current.y, top, bottom);
      const moved =
        scroller.scrollLeft !== before[0] || scroller.scrollTop !== before[1];
      if (moved) moveTo(current.x, current.y);
    };
    const onUp = () => {
      const dropped = current;
      stop();
      if (!dropped) return;
      swallowClick();
      if (dropped.target) optionsRef.current.onDrop(id, dropped.target);
    };
    const onKey = (key: KeyboardEvent) => {
      if (key.key === 'Escape') stop();
    };

    const timer = setInterval(scroll, SCROLL_EVERY_MS);
    const stop = () => {
      clearInterval(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', onKey);
      current = null;
      setDrag(null);
    };
    stopRef.current();
    stopRef.current = stop;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', onKey);
  }, []);

  return { drag, start };
}
