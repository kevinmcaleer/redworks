import { createPortal } from 'react-dom';

/** What is being dragged, beside the pointer. */
function DragGhost({ x, y, children }: { x: number; y: number; children: string }) {
  return createPortal(
    <div className="ws-ghost" style={{ left: x + 12, top: y + 8 }} aria-hidden="true">
      {children}
    </div>,
    // Outside the map, which may be zoomed.
    document.body
  );
}

export default DragGhost;
