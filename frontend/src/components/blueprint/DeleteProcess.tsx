import { useEffect, useState } from 'react';
import { Alert, Button, Modal } from 'react-bootstrap';
import { mapsApi, type Caller, type ProcessMap } from '../../services/api';

interface DeleteProcessProps {
  process: { id: string; name: string };
  onClose: () => void;
  onDeleted: () => void;
}

/** The processes that only lose their tie to this one: maps below it, its future state. */
function setFree(maps: ProcessMap[], id: string): string[] {
  return maps
    .filter((map) => map.parent_map_id === id || map.current_state_id === id)
    .map((map) => map.name);
}

function stepWords({ node_label, map_name }: Caller): string {
  return node_label ? `${node_label} (in ${map_name})` : `a step in ${map_name}`;
}

/** Asks before deleting a process, saying what goes with it and what stays. */
function DeleteProcess({ process, onClose, onDeleted }: DeleteProcessProps) {
  const { id, name } = process;
  const [freed, setFreed] = useState<string[]>([]);
  const [callers, setCallers] = useState<Caller[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Worth knowing, but not a reason to hold up the question.
  useEffect(() => {
    let cancelled = false;
    mapsApi
      .list(true)
      .then((maps) => {
        if (!cancelled) setFreed(setFree(maps, id));
      })
      .catch(() => undefined);
    mapsApi
      .getCallers(id)
      .then((found) => {
        if (!cancelled) setCallers(found);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [id]);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await mapsApi.delete(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the process');
      setBusy(false);
      return;
    }
    onDeleted();
  };

  return (
    <Modal show onHide={onClose} centered>
      <Modal.Header closeButton>
        <Modal.Title as="h2" className="h5">
          Delete process
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger">{error}</Alert>}
        <p>
          Delete <strong>{name}</strong>? This removes its maps, its links to other
          processes, its pain points and its documentation, and cannot be undone.
        </p>
        {freed.length > 0 && (
          <p>Kept, as processes of their own: {freed.join(', ')}.</p>
        )}
        {callers.length > 0 && (
          <p>
            Kept, but with no map below them: {callers.map(stepWords).join(', ')}.
          </p>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => void remove()}>
          Delete
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

export default DeleteProcess;
