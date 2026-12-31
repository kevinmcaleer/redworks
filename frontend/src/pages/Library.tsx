import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Dropdown,
  Form,
  Modal,
  Spinner,
} from 'react-bootstrap';
import { Link, useNavigate } from 'react-router-dom';
import {
  exportsApi,
  followsApi,
  mapFilingApi,
  mapsApi,
  spacesApi,
  type ProcessMap,
  type Space,
} from '../services/api';
import { useAuth } from '../hooks/useAuth';
import SpaceMembersPanel from '../components/library/SpaceMembersPanel';
import TagEditor from '../components/library/TagEditor';
import ImportBpmn from '../components/exports/ImportBpmn';
import '../styles/library.css';

/**
 * The Library: the organisation's process architecture as a browsable tree.
 *
 * Everything here is permission-aware from the server — the tree only holds
 * spaces the caller may see, and the affordances follow the per-space
 * privilege flags rather than guessing.
 */
function Library() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [maps, setMaps] = useState<ProcessMap[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [followedOnly, setFollowedOnly] = useState(false);
  const [followedMapIds, setFollowedMapIds] = useState<Set<string>>(new Set());

  /** null = the unfiled top level. */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedMaps, setSelectedMaps] = useState<Set<string>>(new Set());
  const [tagFilter, setTagFilter] = useState<string | null>(null);

  const [naming, setNaming] = useState<{
    title: string;
    submit: (name: string) => Promise<unknown>;
  } | null>(null);
  const [nameValue, setNameValue] = useState('');
  const [picking, setPicking] = useState<{
    title: string;
    submit: (spaceId: string | null) => Promise<unknown>;
  } | null>(null);
  const [pickValue, setPickValue] = useState<string>('');
  const [membersOf, setMembersOf] = useState<Space | null>(null);

  const load = useCallback(
    () =>
      Promise.all([spacesApi.list(), mapsApi.list(true)])
        .then(([spaceList, mapList]) => {
          setSpaces(spaceList);
          setMaps(mapList);
          setError(null);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'The Library could not load');
        })
        .finally(() => setLoading(false)),
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    followsApi
      .list()
      .then((follows) => setFollowedMapIds(new Set(follows.map((f) => f.map_id))))
      .catch(() => undefined);
  }, []);

  const apply = async (action: () => Promise<unknown>, success?: string) => {
    setError(null);
    setNotice(null);
    try {
      await action();
      if (success) setNotice(success);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That was refused');
    }
  };

  const byParent = useMemo(() => {
    const grouped = new Map<string | null, Space[]>();
    for (const space of spaces) {
      if (!showArchived && space.archived) continue;
      grouped.set(space.parent_space_id, [
        ...(grouped.get(space.parent_space_id) ?? []),
        space,
      ]);
    }
    return grouped;
  }, [spaces, showArchived]);

  const selected = spaces.find((space) => space.id === selectedId) ?? null;
  const shownMaps = useMemo(
    () =>
      maps.filter(
        (map) =>
          map.space_id === selectedId &&
          (!tagFilter || map.tags.includes(tagFilter)) &&
          (!followedOnly || followedMapIds.has(map.id)) &&
          (showArchived || map.status !== 'archived')
      ),
    [maps, selectedId, tagFilter, followedOnly, followedMapIds, showArchived]
  );

  const recent = useMemo(
    () =>
      [...maps]
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .slice(0, 5),
    [maps]
  );

  const askName = (title: string, submit: (name: string) => Promise<unknown>) => {
    setNameValue('');
    setNaming({ title, submit });
  };

  const askSpace = (
    title: string,
    submit: (spaceId: string | null) => Promise<unknown>
  ) => {
    setPickValue('');
    setPicking({ title, submit });
  };

  const toggleSelected = (mapId: string) => {
    setSelectedMaps((current) => {
      const next = new Set(current);
      if (next.has(mapId)) next.delete(mapId);
      else next.add(mapId);
      return next;
    });
  };

  const bulk = (action: 'move' | 'copy' | 'archive' | 'publish_current') => {
    const ids = [...selectedMaps];
    const run = async (spaceId: string | null = null) => {
      const result = await mapFilingApi.bulk(action, ids, spaceId);
      setSelectedMaps(new Set());
      if (result.refused.length) {
        setNotice(
          `${result.done} done; refused: ${result.refused.join('; ')}`
        );
      } else {
        setNotice(`${result.done} done`);
      }
    };
    if (action === 'move' || action === 'copy') {
      askSpace(`${action === 'move' ? 'Move' : 'Copy'} ${ids.length} blueprints to…`, (spaceId) =>
        apply(() => run(spaceId))
      );
    } else {
      void apply(() => run());
    }
  };

  function SpaceNode({ space, depth }: { space: Space; depth: number }) {
    return (
      <>
        <button
          type="button"
          className={`library-space${space.id === selectedId ? ' active' : ''}`}
          style={{ paddingLeft: `${depth * 1.1 + 0.5}rem` }}
          onClick={() => {
            setSelectedId(space.id);
            setTagFilter(null);
            setSelectedMaps(new Set());
          }}
        >
          <span className="library-space-name">
            {space.archived ? '🗃 ' : ''}
            {space.name}
          </span>
          <Badge bg="light" text="dark">
            {space.blueprint_count}
          </Badge>
        </button>
        {(byParent.get(space.id) ?? []).map((child) => (
          <SpaceNode key={child.id} space={child} depth={depth + 1} />
        ))}
      </>
    );
  }

  if (loading) {
    return (
      <div className="text-center py-5" role="status">
        <Spinner animation="border" />
        <p className="text-muted mt-2">Opening the Library…</p>
      </div>
    );
  }

  return (
    <div className="library d-flex">
      <aside className="library-tree border-end">
        <div className="d-flex align-items-center justify-content-between px-3 pt-3">
          <h5 className="mb-0">Library</h5>
          {can('editor') && (
            <Button
              size="sm"
              variant="outline-primary"
              onClick={() =>
                askName('New space', (name) =>
                  apply(() => spacesApi.create(name, selectedId), `Space '${name}' created`)
                )
              }
            >
              New space
            </Button>
          )}
        </div>
        <Form.Check
          type="switch"
          id="library-archived"
          className="mx-3 mt-2 small"
          label="Show archived"
          checked={showArchived}
          onChange={(event) => setShowArchived(event.target.checked)}
        />
        <Form.Check
          type="switch"
          id="library-followed"
          className="mx-3 small"
          label="Followed only"
          checked={followedOnly}
          onChange={(event) => setFollowedOnly(event.target.checked)}
        />
        <nav className="mt-2" aria-label="Spaces">
          <button
            type="button"
            className={`library-space${selectedId === null ? ' active' : ''}`}
            style={{ paddingLeft: '0.5rem' }}
            onClick={() => {
              setSelectedId(null);
              setTagFilter(null);
              setSelectedMaps(new Set());
            }}
          >
            <span className="library-space-name">Unfiled</span>
            <Badge bg="light" text="dark">
              {maps.filter((map) => map.space_id === null).length}
            </Badge>
          </button>
          {(byParent.get(null) ?? []).map((space) => (
            <SpaceNode key={space.id} space={space} depth={1} />
          ))}
        </nav>

        <div className="px-3 py-3 border-top mt-3">
          <h6 className="text-muted text-uppercase small">Recent</h6>
          <ul className="list-unstyled small mb-0">
            {recent.map((map) => (
              <li key={map.id}>
                <Link to={`/maps/${map.id}`}>{map.name}</Link>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <main className="library-main flex-grow-1 p-4 overflow-auto">
        {error && (
          <Alert variant="danger" dismissible onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {notice && (
          <Alert variant="success" dismissible onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}

        <div className="d-flex align-items-start gap-3 mb-3">
          <div className="flex-grow-1">
            <h2 className="mb-1">{selected?.name ?? 'Unfiled'}</h2>
            {selected?.description && (
              <p className="text-muted mb-1">{selected.description}</p>
            )}
            {selected && (
              <TagEditor
                tags={selected.tags}
                readOnly={!selected.can_manage}
                onChange={(names) =>
                  void apply(() => spacesApi.setTags(selected.id, names))
                }
              />
            )}
          </div>

          {selected && (
            <Dropdown align="end">
              <Dropdown.Toggle variant="outline-secondary" size="sm">
                Space actions
              </Dropdown.Toggle>
              <Dropdown.Menu>
                {selected.can_manage && (
                  <>
                    <Dropdown.Item
                      onClick={() =>
                        askName('Rename space', (name) =>
                          apply(() => spacesApi.update(selected.id, { name }))
                        )
                      }
                    >
                      Rename
                    </Dropdown.Item>
                    <Dropdown.Item onClick={() => setMembersOf(selected)}>
                      Participants…
                    </Dropdown.Item>
                    <Dropdown.Item
                      onClick={() =>
                        askSpace('Move space into…', (spaceId) =>
                          apply(() => spacesApi.move(selected.id, spaceId))
                        )
                      }
                    >
                      Move…
                    </Dropdown.Item>
                  </>
                )}
                <Dropdown.Item
                  onClick={() =>
                    askSpace('Copy space into…', (spaceId) =>
                      apply(
                        () => spacesApi.copy(selected.id, spaceId),
                        'Space copied'
                      )
                    )
                  }
                >
                  Copy…
                </Dropdown.Item>
                <Dropdown.Item
                  onClick={() => window.open(exportsApi.spaceUrl(selected.id), '_blank')}
                >
                  Export inventory (.xlsx)
                </Dropdown.Item>
                {selected.can_manage && (
                  <>
                    <Dropdown.Item
                      onClick={() =>
                        void apply(() =>
                          selected.archived
                            ? spacesApi.restore(selected.id)
                            : spacesApi.archive(selected.id)
                        )
                      }
                    >
                      {selected.archived ? 'Restore' : 'Archive'}
                    </Dropdown.Item>
                    <Dropdown.Item
                      className="text-danger"
                      onClick={() =>
                        void apply(
                          () => spacesApi.remove(selected.id),
                          'Space deleted'
                        ).then(() => setSelectedId(null))
                      }
                    >
                      Delete
                    </Dropdown.Item>
                  </>
                )}
              </Dropdown.Menu>
            </Dropdown>
          )}

          {(selected ? selected.can_blueprint : can('editor')) && (
            <>
              <ImportBpmn spaceId={selectedId} />
              <Button
                size="sm"
                onClick={() =>
                  askName('New blueprint', async (name) => {
                    const created = await mapsApi.create({
                      name,
                      space_id: selectedId,
                    });
                    navigate(`/maps/${created.id}`);
                  })
                }
              >
                New blueprint
              </Button>
              <Button
                size="sm"
                variant="outline-primary"
                onClick={() =>
                  askName('New decision', async (name) => {
                    const created = await mapsApi.create({
                      name,
                      space_id: selectedId,
                      artifact_type: 'decision',
                    });
                    navigate(`/maps/${created.id}`);
                  })
                }
              >
                New decision
              </Button>
            </>
          )}
        </div>

        {tagFilter && (
          <p className="small">
            Filtered by tag <Badge bg="info">{tagFilter}</Badge>{' '}
            <Button variant="link" size="sm" onClick={() => setTagFilter(null)}>
              clear
            </Button>
          </p>
        )}

        {selectedMaps.size > 0 && (
          <div className="library-bulk d-flex align-items-center gap-2 mb-2">
            <strong className="small">{selectedMaps.size} selected</strong>
            <Button size="sm" variant="outline-secondary" onClick={() => bulk('move')}>
              Move
            </Button>
            <Button size="sm" variant="outline-secondary" onClick={() => bulk('copy')}>
              Copy
            </Button>
            <Button size="sm" variant="outline-secondary" onClick={() => bulk('archive')}>
              Archive
            </Button>
            <Button
              size="sm"
              variant="outline-success"
              onClick={() => bulk('publish_current')}
            >
              Publish current version
            </Button>
          </div>
        )}

        <ul className="list-unstyled">
          {shownMaps.map((map) => (
            <li key={map.id} className="library-blueprint d-flex align-items-center gap-2">
              <Form.Check
                aria-label={`Select ${map.name}`}
                checked={selectedMaps.has(map.id)}
                onChange={() => toggleSelected(map.id)}
              />
              <Link to={`/maps/${map.id}`} className="fw-semibold">
                {map.name}
              </Link>
              <Badge
                bg={
                  map.status === 'published'
                    ? 'success'
                    : map.status === 'archived'
                      ? 'dark'
                      : 'secondary'
                }
              >
                {map.status}
              </Badge>
              {map.tags.map((tag) => (
                <Badge
                  key={tag}
                  bg="info"
                  text="dark"
                  role="button"
                  onClick={() => setTagFilter(tag)}
                >
                  {tag}
                </Badge>
              ))}
              <span className="ms-auto d-flex gap-1">
                <TagEditor
                  compact
                  tags={map.tags}
                  readOnly={!can('editor')}
                  onChange={(names) =>
                    void apply(() => mapFilingApi.setTags(map.id, names))
                  }
                />
              </span>
            </li>
          ))}
          {shownMaps.length === 0 && (
            <li className="text-muted">Nothing on this shelf.</li>
          )}
        </ul>
      </main>

      <Modal show={naming !== null} onHide={() => setNaming(null)}>
        <Form
          onSubmit={(event) => {
            event.preventDefault();
            const target = naming;
            setNaming(null);
            if (target && nameValue.trim()) void target.submit(nameValue.trim());
          }}
        >
          <Modal.Header closeButton>
            <Modal.Title>{naming?.title}</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            <Form.Control
              autoFocus
              aria-label="Name"
              value={nameValue}
              onChange={(event) => setNameValue(event.target.value)}
              required
            />
          </Modal.Body>
          <Modal.Footer>
            <Button variant="secondary" onClick={() => setNaming(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!nameValue.trim()}>
              OK
            </Button>
          </Modal.Footer>
        </Form>
      </Modal>

      <Modal show={picking !== null} onHide={() => setPicking(null)}>
        <Modal.Header closeButton>
          <Modal.Title>{picking?.title}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Form.Select
            aria-label="Destination space"
            value={pickValue}
            onChange={(event) => setPickValue(event.target.value)}
          >
            <option value="">Top level / Unfiled</option>
            {spaces
              .filter((space) => !space.archived)
              .map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
          </Form.Select>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setPicking(null)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              const target = picking;
              setPicking(null);
              if (target) void target.submit(pickValue || null);
            }}
          >
            OK
          </Button>
        </Modal.Footer>
      </Modal>

      {membersOf && (
        <SpaceMembersPanel space={membersOf} onClose={() => setMembersOf(null)} />
      )}
    </div>
  );
}

export default Library;
