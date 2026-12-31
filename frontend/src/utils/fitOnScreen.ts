/** How close to the window's edge a menu may sit. */
const EDGE_GAP = 8;

/** The nearest place to `start` where a menu of this size is fully visible. */
export function fitOnScreen(start: number, size: number, available: number): number {
  return Math.max(EDGE_GAP, Math.min(start, available - size - EDGE_GAP));
}
