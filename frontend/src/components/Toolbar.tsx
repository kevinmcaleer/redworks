import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Spinner } from 'react-bootstrap';
import { NODE_PALETTE, PALETTE_GROUPS } from './nodes';

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'conflict' | 'error';

interface ToolbarProps {
  mapName: string;
  saveState: SaveState;
  errorMessage?: string | null;
  onAddSwimlane: () => void;
  onSaveNow: () => void;
  /** A palette chip was dragged out and released at this screen point. */
  onPaletteDrop: (type: string, at: { x: number; y: number }) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

function SaveIndicator({ state, errorMessage }: { state: SaveState; errorMessage?: string | null }) {
  switch (state) {
    case 'saving':
      return (
        <span className="text-muted d-inline-flex align-items-center gap-1">
          <Spinner animation="border" size="sm" role="status" aria-hidden="true" />
          Saving…
        </span>
      );
    case 'saved':
      return <Badge bg="success">Saved</Badge>;
    case 'dirty':
      return <Badge bg="secondary">Unsaved changes</Badge>;
    case 'conflict':
      return <Badge bg="warning text-dark">Conflict</Badge>;
    case 'error':
      return <Badge bg="danger">{errorMessage || 'Save failed'}</Badge>;
    default:
      return null;
  }
}

/** The ghost being drawn under the pointer, once a press has become a drag. */
interface PaletteDrag {
  label: string;
  x: number;
  y: number;
}

/** Movement past this many pixels makes a press a drag rather than a click. */
const DRAG_THRESHOLD = 4;

function Toolbar({
  mapName,
  saveState,
  errorMessage,
  onAddSwimlane,
  onSaveNow,
  onPaletteDrop,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: ToolbarProps) {
  /*
   * Dragging is pointer events, not HTML5 drag-and-drop. Native drag never
   * lets the page draw what follows the cursor — the browser snapshots the
   * chip into a ghost of its own, faint enough to read as nothing happening
   * — and whether a drag starts at all is the browser's call, not ours. A
   * tracked pointer is entirely ours: the ghost is a real element stuck to
   * the cursor, and releasing it is a plain event the editor can trust.
   *
   * The gesture lives in a ref and wires its listeners inside the press
   * handler, with state drawing only the ghost. A fast drag can press, move
   * and release before React commits a render, so anything the release
   * depends on — the listeners hearing it, the movement that made this a
   * drag — cannot wait on one.
   */
  const [drag, setDrag] = useState<PaletteDrag | null>(null);
  const gesture = useRef<{ active: boolean; stop: () => void } | null>(null);

  // Unmount safety only; the gesture removes its own listeners on release.
  useEffect(() => () => gesture.current?.stop(), []);

  const onPointerDown = (event: React.PointerEvent, type: string, label: string) => {
    if (event.button !== 0 || gesture.current) return;
    // Stops the press selecting the chip's label text mid-drag.
    event.preventDefault();
    const pressed = { x: event.clientX, y: event.clientY };

    const finish = () => {
      gesture.current?.stop();
      gesture.current = null;
      setDrag(null);
    };
    const onMove = (move: PointerEvent) => {
      const current = gesture.current;
      if (!current) return;
      current.active ||=
        Math.hypot(move.clientX - pressed.x, move.clientY - pressed.y) > DRAG_THRESHOLD;
      if (current.active) setDrag({ label, x: move.clientX, y: move.clientY });
    };
    const onUp = (up: PointerEvent) => {
      const wasDrag = gesture.current?.active;
      finish();
      if (wasDrag) onPaletteDrop(type, { x: up.clientX, y: up.clientY });
    };
    const cancel = () => finish();
    const onKey = (key: KeyboardEvent) => {
      if (key.key === 'Escape') finish();
    };

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', cancel);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', cancel);
    document.body.classList.add('palette-dragging');

    gesture.current = {
      active: false,
      stop: () => {
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', cancel);
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('blur', cancel);
        document.body.classList.remove('palette-dragging');
      },
    };
  };

  return (
    <div className="toolbar d-flex align-items-center gap-3 flex-wrap">
      <strong className="me-2">{mapName}</strong>

      {/* Grouped, because twenty flat entries is a wall rather than a
          palette. Boundary events are left out: they attach to an activity
          rather than being dropped on the canvas, so they are offered by
          right-clicking the activity instead. */}
      <div className="node-palette">
        {PALETTE_GROUPS.map((group) => (
          <div className="node-palette-group" key={group}>
            <span className="node-palette-label">{group}</span>
            {NODE_PALETTE.filter(
              (node) =>
                node.group === group &&
                !node.attachesToActivity &&
                !node.forExistingSteps
            ).map((node) => (
              <div
                key={node.type}
                className="node-palette-item"
                onPointerDown={(e) => onPointerDown(e, node.type, node.label)}
                data-testid={`palette-${node.type}`}
                title={`${node.label} — drag onto the canvas`}
              >
                {node.label}
              </div>
            ))}
          </div>
        ))}
      </div>

      {drag && (
        <div
          className="palette-drag-ghost"
          style={{ left: drag.x, top: drag.y }}
          data-testid="palette-drag-ghost"
        >
          {drag.label}
        </div>
      )}

      <Button variant="outline-secondary" size="sm" onClick={onAddSwimlane}>
        + Swimlane
      </Button>

      <div className="ms-auto d-flex align-items-center gap-2">
        {onUndo && (
          <Button
            variant="outline-secondary"
            size="sm"
            aria-label="Undo"
            title="Undo (Ctrl/Cmd+Z)"
            disabled={!canUndo}
            onClick={onUndo}
          >
            ↶
          </Button>
        )}
        {onRedo && (
          <Button
            variant="outline-secondary"
            size="sm"
            aria-label="Redo"
            title="Redo (Ctrl/Cmd+Shift+Z)"
            disabled={!canRedo}
            onClick={onRedo}
          >
            ↷
          </Button>
        )}
        <SaveIndicator state={saveState} errorMessage={errorMessage} />
        <Button
          variant="primary"
          size="sm"
          onClick={onSaveNow}
          disabled={saveState === 'saving'}
        >
          Save
        </Button>
      </div>
    </div>
  );
}

export default Toolbar;
