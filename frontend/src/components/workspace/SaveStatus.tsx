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

/** Whether the last change is safe, and a way to take it back. */
function SaveStatus({
  state,
  message,
  canUndo,
  onUndo,
  onRetry,
}: {
  state: SaveState;
  message: string | null;
  canUndo: boolean;
  onUndo: () => void;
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
      <Button variant="link" size="sm" disabled={!canUndo} onClick={onUndo}>
        Undo
      </Button>
    </>
  );
}

export default SaveStatus;
