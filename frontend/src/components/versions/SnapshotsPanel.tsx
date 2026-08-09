import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Form, Modal, Offcanvas } from 'react-bootstrap';
import { snapshotsApi, type Snapshot } from '../../services/api';

interface SnapshotsPanelProps {
  mapId: string;
  onClose: () => void;
  /** Fired after a restore or publish state change, so views can reload. */
  onChanged: () => void;
}

/**
 * The version list: create, restore, publish.
 *
 * Restore asks first — it replaces the working version, and "which version am
 * I looking at" is exactly the confusion this whole feature exists to end.
 */
function SnapshotsPanel({ mapId, onClose, onChanged }: SnapshotsPanelProps) {
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [restoring, setRestoring] = useState<Snapshot | null>(null);
  const [removing, setRemoving] = useState<Snapshot | null>(null);

  const load = useCallback(
    () =>
      snapshotsApi
        .list(mapId)
        .then(setSnapshots)
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Versions could not load');
        }),
    [mapId]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const apply = async (action: () => Promise<unknown>, changed = true) => {
    setError(null);
    try {
      await action();
      await load();
      if (changed) onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That was refused');
    }
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setCreating(true);
    // Taking a snapshot changes nothing anyone is looking at.
    await apply(() => snapshotsApi.create(mapId, name.trim()), false);
    setName('');
    setCreating(false);
  };

  return (
    <Offcanvas show onHide={onClose} placement="end">
      <Offcanvas.Header closeButton>
        <Offcanvas.Title>Versions</Offcanvas.Title>
      </Offcanvas.Header>
      <Offcanvas.Body>
        {error && (
          <Alert variant="danger" dismissible onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        <Form onSubmit={handleCreate} className="d-flex gap-2 mb-3">
          <Form.Control
            size="sm"
            placeholder="Name this version (optional)"
            aria-label="Snapshot name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={creating}>
            Snapshot
          </Button>
        </Form>

        {snapshots.length === 0 && (
          <p className="text-muted small">
            No versions yet. A snapshot records the whole blueprint as it
            stands; publishing one is what makes it visible to viewers.
          </p>
        )}

        <ul className="list-unstyled">
          {snapshots.map((snapshot) => (
            <li key={snapshot.id} className="border-bottom py-2">
              <div className="d-flex align-items-center gap-2">
                <strong>{snapshot.name}</strong>
                <span className="text-muted small">v{snapshot.version}</span>
                {snapshot.published && <Badge bg="success">published</Badge>}
              </div>
              <div className="text-muted small mb-1">
                {new Date(snapshot.created_at).toLocaleString()}
                {snapshot.created_by_label && ` · ${snapshot.created_by_label}`}
              </div>
              <div className="d-flex gap-2">
                <Button
                  variant="outline-secondary"
                  size="sm"
                  onClick={() => setRestoring(snapshot)}
                >
                  Restore
                </Button>
                {snapshot.published ? (
                  <Button
                    variant="outline-warning"
                    size="sm"
                    onClick={() => void apply(() => snapshotsApi.unpublish(mapId))}
                  >
                    Unpublish
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="outline-success"
                      size="sm"
                      onClick={() =>
                        void apply(() => snapshotsApi.publish(mapId, snapshot.id))
                      }
                    >
                      Publish
                    </Button>
                    <Button
                      variant="outline-danger"
                      size="sm"
                      onClick={() => setRemoving(snapshot)}
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Offcanvas.Body>

      <Modal show={restoring !== null} onHide={() => setRestoring(null)}>
        <Modal.Header closeButton>
          <Modal.Title>Restore version</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          Replace the working version with{' '}
          <strong>{restoring?.name}</strong> (v{restoring?.version})? What is
          on the canvas now will be overwritten — snapshot it first if it
          matters.
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setRestoring(null)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              const target = restoring;
              setRestoring(null);
              if (target) void apply(() => snapshotsApi.restore(mapId, target.id));
            }}
          >
            Restore
          </Button>
        </Modal.Footer>
      </Modal>

      <Modal show={removing !== null} onHide={() => setRemoving(null)}>
        <Modal.Header closeButton>
          <Modal.Title>Delete version</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          Delete <strong>{removing?.name}</strong> (v{removing?.version})? The
          working version is untouched; this version stops being restorable.
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setRemoving(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const target = removing;
              setRemoving(null);
              if (target) void apply(() => snapshotsApi.remove(mapId, target.id), false);
            }}
          >
            Delete
          </Button>
        </Modal.Footer>
      </Modal>
    </Offcanvas>
  );
}

export default SnapshotsPanel;
