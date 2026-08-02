import { Badge, Button, Spinner } from 'react-bootstrap';
import { NODE_PALETTE } from './nodes';

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'conflict' | 'error';

interface ToolbarProps {
  mapName: string;
  saveState: SaveState;
  errorMessage?: string | null;
  onAddSwimlane: () => void;
  onSaveNow: () => void;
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

function Toolbar({
  mapName,
  saveState,
  errorMessage,
  onAddSwimlane,
  onSaveNow,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: ToolbarProps) {
  const onDragStart = (event: React.DragEvent, nodeType: string) => {
    event.dataTransfer.setData('application/reactflow', nodeType);
    event.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div className="toolbar d-flex align-items-center gap-3 flex-wrap">
      <strong className="me-2">{mapName}</strong>

      <div className="node-palette">
        {NODE_PALETTE.map((node) => (
          <div
            key={node.type}
            className="node-palette-item"
            draggable
            onDragStart={(e) => onDragStart(e, node.type)}
            data-testid={`palette-${node.type}`}
          >
            {node.label}
          </div>
        ))}
      </div>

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
