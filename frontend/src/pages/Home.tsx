import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Container,
  Form,
  Modal,
  Row,
  Spinner,
} from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';
import { mapsApi, type ProcessMap } from '../services/api';
import { useAuth } from '../hooks/useAuth';

function statusVariant(status: string): string {
  if (status === 'published') return 'success';
  if (status === 'archived') return 'dark';
  return 'secondary';
}

function formatUpdated(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function Home() {
  const navigate = useNavigate();
  // A viewer can read every map but change none, so offering Rename or Delete
  // would only lead to a 403.
  const { can } = useAuth();
  const canEdit = can('editor');
  const [maps, setMaps] = useState<ProcessMap[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Archived blueprints are hidden by default; the shelf is opt-in.
  const [showArchived, setShowArchived] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  // Shown in the dialog: the page behind it is dimmed and partly covered.
  const [createError, setCreateError] = useState<string | null>(null);

  const [renaming, setRenaming] = useState<ProcessMap | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [deleting, setDeleting] = useState<ProcessMap | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setMaps(await mapsApi.list(showArchived));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your processes');
    } finally {
      setLoading(false);
    }
  }, [showArchived]);

  const setArchived = async (map: ProcessMap, archived: boolean) => {
    try {
      await mapsApi.update(map.id, { status: archived ? 'archived' : 'draft' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change that');
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!newName.trim()) return;

    setCreating(true);
    setCreateError(null);
    try {
      const created = await mapsApi.create({ name: newName.trim() });
      navigate(`/maps/${created.id}`);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Could not create the blueprint'
      );
      setCreating(false);
    }
  };

  const closeCreate = () => {
    setShowCreate(false);
    setCreateError(null);
  };

  const handleRename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!renaming || !renameValue.trim()) return;

    const target = renaming;
    setRenaming(null);
    try {
      const updated = await mapsApi.update(target.id, { name: renameValue.trim() });
      setMaps((current) => current.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename the blueprint');
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;

    const target = deleting;
    setDeleting(null);
    try {
      await mapsApi.delete(target.id);
      setMaps((current) => current.filter((m) => m.id !== target.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the blueprint');
    }
  };

  return (
    <Container className="py-4">
      <Row className="mb-4">
        <Col>
          <h1>Processes</h1>
          <p className="text-muted">
            Every process blueprint in your organization
          </p>
        </Col>
        <Col xs="auto" className="d-flex align-items-center gap-3">
          {canEdit && (
            <Form.Check
              type="switch"
              id="show-archived"
              label="Show archived"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
          )}
          {canEdit && (
            <Button variant="primary" onClick={() => setShowCreate(true)}>
              New blueprint
            </Button>
          )}
        </Col>
      </Row>

      {error && (
        <Alert variant="danger" dismissible onClose={() => setError(null)}>
          {error}{' '}
          <Button
            variant="link"
            size="sm"
            className="p-0 align-baseline"
            onClick={() => void load()}
          >
            Retry
          </Button>
        </Alert>
      )}

      {loading && (
        <div className="text-center py-5" role="status">
          <Spinner animation="border" />
          <p className="text-muted mt-2 mb-0">Loading processes…</p>
        </div>
      )}

      {!loading && maps.length === 0 && !error && (
        <Card body className="text-center text-muted py-5">
          <p className="mb-3">No process blueprints yet.</p>
          {canEdit && (
            <div>
              <Button variant="primary" onClick={() => setShowCreate(true)}>
                Create your first blueprint
              </Button>
            </div>
          )}
        </Card>
      )}

      <Row>
        {maps.map((map) => (
          <Col md={4} key={map.id} className="mb-4">
            <Card>
              <Card.Body>
                <Card.Title>{map.name}</Card.Title>
                <div className="mb-2">
                  <Badge bg={statusVariant(map.status)}>{map.status}</Badge>
                  {map.published_snapshot_id === null && map.status !== 'archived' && (
                    <Badge bg="light" text="dark" className="ms-1">
                      not visible to viewers
                    </Badge>
                  )}
                  <small className="text-muted ms-2">
                    Updated {formatUpdated(map.updated_at)}
                  </small>
                </div>
                {map.description && (
                  <Card.Text className="text-muted small">{map.description}</Card.Text>
                )}
                <div className="d-flex gap-2">
                  <Button
                    variant="outline-primary"
                    size="sm"
                    onClick={() => navigate(`/maps/${map.id}`)}
                  >
                    Open
                  </Button>
                  {canEdit && (
                    <>
                      <Button
                        variant="outline-secondary"
                        size="sm"
                        onClick={() => {
                          setRenaming(map);
                          setRenameValue(map.name);
                        }}
                      >
                        Rename
                      </Button>
                      <Button
                        variant="outline-secondary"
                        size="sm"
                        onClick={() =>
                          void setArchived(map, map.status !== 'archived')
                        }
                      >
                        {map.status === 'archived' ? 'Unarchive' : 'Archive'}
                      </Button>
                      <Button
                        variant="outline-danger"
                        size="sm"
                        onClick={() => setDeleting(map)}
                      >
                        Delete
                      </Button>
                    </>
                  )}
                </div>
              </Card.Body>
            </Card>
          </Col>
        ))}
      </Row>

      <Modal show={showCreate} onHide={closeCreate}>
        <Form onSubmit={handleCreate}>
          <Modal.Header closeButton>
            <Modal.Title>New blueprint</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            {createError && <Alert variant="danger">{createError}</Alert>}
            <Form.Group controlId="new-map-name">
              <Form.Label>Name</Form.Label>
              <Form.Control
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Customer Onboarding"
                required
              />
            </Form.Group>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="secondary" onClick={closeCreate}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={creating || !newName.trim()}>
              {creating ? 'Creating…' : 'Create'}
            </Button>
          </Modal.Footer>
        </Form>
      </Modal>

      <Modal show={renaming !== null} onHide={() => setRenaming(null)}>
        <Form onSubmit={handleRename}>
          <Modal.Header closeButton>
            <Modal.Title>Rename blueprint</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            <Form.Group controlId="rename-map-name">
              <Form.Label>Name</Form.Label>
              <Form.Control
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                required
              />
            </Form.Group>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="secondary" onClick={() => setRenaming(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!renameValue.trim()}>
              Save
            </Button>
          </Modal.Footer>
        </Form>
      </Modal>

      <Modal show={deleting !== null} onHide={() => setDeleting(null)}>
        <Modal.Header closeButton>
          <Modal.Title>Delete blueprint</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          Delete <strong>{deleting?.name}</strong>? This removes its discovery map, its
          diagram and everything on them, and cannot be undone.
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setDeleting(null)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void handleDelete()}>
            Delete
          </Button>
        </Modal.Footer>
      </Modal>
    </Container>
  );
}

export default Home;
