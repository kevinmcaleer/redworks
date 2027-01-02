import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Container,
  Dropdown,
  Form,
  Modal,
  Spinner,
  Table,
} from 'react-bootstrap';
import { Link, useNavigate } from 'react-router-dom';
import { mapsApi, type MapOverview, type ProcessMap } from '../services/api';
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

function painWords(overview: MapOverview): string {
  if (overview.pain_points === 0) return 'None open';
  const severe = overview.severe ? `, ${overview.severe} severe` : '';
  return `${overview.pain_points} open${severe}`;
}

/** Whether a process is one somebody typing `query` is after. */
function matches(
  map: ProcessMap,
  overview: MapOverview | undefined,
  query: string
): boolean {
  const wanted = query.trim().toLowerCase();
  return [map.name, ...(overview?.systems ?? [])].some((text) =>
    text.toLowerCase().includes(wanted)
  );
}

/** What a process is called until its name is typed over it. */
const NEW_NAME = 'Untitled process';

function Home() {
  const navigate = useNavigate();
  // A viewer can read every map but change none, so offering Rename or Delete
  // would only lead to a 403.
  const { can } = useAuth();
  const canEdit = can('editor');
  const [maps, setMaps] = useState<ProcessMap[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Archived processes are hidden by default; the shelf is opt-in.
  const [showArchived, setShowArchived] = useState(false);

  const [query, setQuery] = useState('');
  const [overviews, setOverviews] = useState<Record<string, MapOverview>>({});
  const [creating, setCreating] = useState(false);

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

  // A second request, so the list never waits for the sums beside it.
  useEffect(() => {
    let cancelled = false;
    mapsApi
      .overview()
      .then((found) => {
        if (cancelled) return;
        setOverviews(Object.fromEntries(found.map((entry) => [entry.map_id, entry])));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!renaming || !renameValue.trim()) return;

    const target = renaming;
    setRenaming(null);
    try {
      const updated = await mapsApi.update(target.id, { name: renameValue.trim() });
      setMaps((current) => current.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename the process');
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
      setError(err instanceof Error ? err.message : 'Could not delete the process');
    }
  };

  const createProcess = async () => {
    setCreating(true);
    setError(null);
    try {
      const created = await mapsApi.create({ name: NEW_NAME, number_if_taken: true });
      navigate(`/maps/${created.id}`, { state: { isNew: true } });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the process');
      setCreating(false);
    }
  };

  const shown = maps.filter((map) => matches(map, overviews[map.id], query));

  return (
    <Container className="py-4 overflow-auto">
      <div className="d-flex flex-wrap align-items-center gap-3 mb-4">
        <h1 className="me-auto mb-0">Processes</h1>
        <Link to="/">Show as a map</Link>
        {canEdit && (
          <Form.Check
            type="switch"
            id="show-archived"
            label="Show archived"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
        )}
        <Form.Control
          type="search"
          style={{ width: 260 }}
          placeholder="Find a process or system"
          aria-label="Find a process or system"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {canEdit && (
          <Button disabled={creating} onClick={() => void createProcess()}>
            {creating ? 'Creating…' : 'New process'}
          </Button>
        )}
      </div>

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

      {!loading && !error && maps.length === 0 && (
        <div className="text-center py-5">
          <h2>No processes yet</h2>
          <p className="text-muted">
            {canEdit
              ? 'Start one and type what happens first. The maps draw themselves.'
              : 'Nothing has been published for you to read yet.'}
          </p>
        </div>
      )}

      {!loading && maps.length > 0 && shown.length === 0 && (
        <p className="text-muted">
          Nothing matches. Try another name, or start a new process.
        </p>
      )}

      {!loading && shown.length > 0 && (
        <div className="data-table">
          <Table hover responsive>
            <thead>
              <tr>
                <th scope="col">Process</th>
                <th scope="col">Status</th>
                <th scope="col">Steps</th>
                <th scope="col">Systems</th>
                <th scope="col">Pain points</th>
                {canEdit && <th scope="col" aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {shown.map((map) => (
                <ProcessRow
                  key={map.id}
                  map={map}
                  overview={overviews[map.id]}
                  currentName={
                    maps.find((other) => other.id === map.current_state_id)?.name
                  }
                  canEdit={canEdit}
                  onRename={() => {
                    setRenaming(map);
                    setRenameValue(map.name);
                  }}
                  onArchive={() => void setArchived(map, map.status !== 'archived')}
                  onDelete={() => setDeleting(map)}
                />
              ))}
            </tbody>
          </Table>
        </div>
      )}

      <Modal show={renaming !== null} onHide={() => setRenaming(null)}>
        <Form onSubmit={handleRename}>
          <Modal.Header closeButton>
            <Modal.Title>Rename process</Modal.Title>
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
          <Modal.Title>Delete process</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          Delete <strong>{deleting?.name}</strong>? This removes its maps, its pain
          points and its documentation, and cannot be undone.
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

interface ProcessRowProps {
  map: ProcessMap;
  /** Missing for a viewer, or while it is still on its way. */
  overview: MapOverview | undefined;
  /** On a future state, the process it proposes to replace. */
  currentName?: string;
  canEdit: boolean;
  onRename: () => void;
  onArchive: () => void;
  onDelete: () => void;
}

function ProcessRow({
  map,
  overview,
  currentName,
  canEdit,
  onRename,
  onArchive,
  onDelete,
}: ProcessRowProps) {
  return (
    <tr>
      <th scope="row">
        <Link to={`/maps/${map.id}`}>{map.name}</Link>
        {map.description && (
          <div className="text-muted small fw-normal">{map.description}</div>
        )}
        {currentName && (
          <div className="text-muted small fw-normal">Future state of {currentName}</div>
        )}
        <div className="text-muted small fw-normal">
          Updated {formatUpdated(map.updated_at)}
        </div>
      </th>
      <td>
        <Badge bg={statusVariant(map.status)}>{map.status}</Badge>
        {map.published_snapshot_id === null && map.status !== 'archived' && (
          <div className="text-muted small">not visible to viewers</div>
        )}
      </td>
      <td>{overview?.steps ?? '—'}</td>
      <td className="small">{overview?.systems.join(', ') || '—'}</td>
      <td>{overview ? painWords(overview) : '—'}</td>
      {canEdit && (
        <td className="text-end">
          {/* Fixed, or the table's own scrolling would clip the menu. */}
          <Dropdown align="end">
            <Dropdown.Toggle
              variant="outline-secondary"
              size="sm"
              aria-label={`Actions for ${map.name}`}
            />
            <Dropdown.Menu popperConfig={{ strategy: 'fixed' }} renderOnMount>
              <Dropdown.Item onClick={onRename}>Rename</Dropdown.Item>
              <Dropdown.Item onClick={onArchive}>
                {map.status === 'archived' ? 'Unarchive' : 'Archive'}
              </Dropdown.Item>
              <Dropdown.Divider />
              <Dropdown.Item className="text-danger" onClick={onDelete}>
                Delete
              </Dropdown.Item>
            </Dropdown.Menu>
          </Dropdown>
        </td>
      )}
    </tr>
  );
}

export default Home;
