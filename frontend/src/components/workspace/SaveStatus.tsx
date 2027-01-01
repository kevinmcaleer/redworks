import { Button } from 'react-bootstrap';
import type { SaveState } from '../Toolbar';

const WORDS: Record<SaveState, string> = {
  idle: '',
  dirty: 'Saving…',
  saving: 'Saving…',
  saved: 'Saved',
  conflict: 'Not saved',
  error: 'Not saved',
};

/** Whether the last change is safe, and the ways to take it back or bring it back. */
function SaveStatus({
  state,
  message,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onRetry,
}: {
  state: SaveState;
  message: string | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onRetry: () => void;
}) {
  return (
    <>
      <span
        role="status"
        className={`small ${state === 'error' ? 'text-danger' : 'text-muted'}`}
        title={message ?? undefined}
      >
        {WORDS[state]}
      </span>
      {state === 'error' && (
        <Button variant="link" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
      <Button
        variant="link"
        size="sm"
        title="Undo (Ctrl/Cmd+Z)"
        disabled={!canUndo}
        onClick={onUndo}
      >
        Undo
      </Button>
      <Button
        variant="link"
        size="sm"
        title="Redo (Ctrl/Cmd+Shift+Z)"
        disabled={!canRedo}
        onClick={onRedo}
      >
        Redo
      </Button>
    </>
  );
}

export default SaveStatus;
