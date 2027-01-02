import { useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Dropdown, Form, Modal, Spinner } from 'react-bootstrap';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { mapFilingApi, mapsApi, spacesApi, landscapeApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useLandscape } from '../hooks/useLandscape';
import DeleteProcess from '../components/blueprint/DeleteProcess';
import { AreaMapView } from '../components/landscape/AreaMapView';
import DocumentsView from '../components/documents/DocumentsView';
import ProcessList from '../components/landscape/ProcessList';
import { AreaTree } from '../components/landscape/AreaTree';
import {
  areasIn,
  documentsPath,
  layoutArea,
  listPath,
  outlineOf,
  pathTo,
  placeBeside,
  placePath,
  plural,
  sumsOf,
  TOP,
  within,
  type AreaDrop,
  type Block,
} from '../utils/landscape';
import '../styles/landscape.css';

/** What a process is called until its name is typed over it. */
const NEW_NAME = 'Untitled process';

/** The ways to look at one place, in the order the switch offers them. */
const VIEWS = [
  { view: 'map', label: 'Map', pathOf: placePath },
  { view: 'documents', label: 'Documents', pathOf: documentsPath },
  { view: 'list', label: 'List', pathOf: listPath },
] as const;

type View = (typeof VIEWS)[number]['view'];

type Asking =
  | { kind: 'area' }
  | { kind: 'rename'; block: Block }
  | { kind: 'move'; block: Block }
  | { kind: 'delete'; block: Block };

/**
 * One level of the organisation, drawn from what is in it.
 *
 * The top shows the areas of the whole organisation, an area shows what is
 * inside it, and a process opens as its own map. Nobody draws these: the
 * blocks are the children and the arrows are the hand-overs entered in the
 * processes below. The same place also shows as the documents inside it, and as
 * a table of its processes.
 */
function Landscape({ view = 'map' }: { view?: View }) {
  const { areaId = TOP } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { landscape, tree, loading, error: loadError, reload } = useLandscape();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [deleting, setDeleting] = useState<Block | null>(null);
  const [text, setText] = useState('');
  const [target, setTarget] = useState(TOP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const map = useMemo(
    () => (landscape && tree?.has(areaId) ? layoutArea(tree, landscape, areaId) : null),
    [landscape, tree, areaId],
  );

  if (loading) {
    return (
      <div className="p-5 text-center">
        <Spinner animation="border" role="status" aria-label="Loading" />
      </div>
    );
  }
  if (!landscape || !tree) {
    return (
      <Alert variant="danger" className="m-4">
        {loadError ?? 'Could not load the processes'}
      </Alert>
    );
  }
  const { pathOf } = VIEWS.find((each) => each.view === view)!;
  const here = tree.get(areaId);
  if (!here || here.kind === 'process' || !map) {
    return (
      <Alert variant="warning" className="m-4">
        That area is not here any more. <Link to="/">Go to the top</Link>
      </Alert>
    );
  }

  const area = landscape.areas.find((each) => each.id === areaId);
  const canAdd = area ? area.can_add : landscape.can_add;
  const canEdit = can('editor');
  const sums = sumsOf(tree, landscape, areaId);
  const path = pathTo(tree, areaId);
  const summary = [
    here.kind === 'top' && landscape.areas.length
      ? plural(landscape.areas.length, 'area')
      : '',
    plural(sums.processes, 'process'),
    sums.steps !== null ? plural(sums.steps, 'step') : '',
    sums.painPoints ? plural(sums.painPoints, 'pain point') : '',
  ].filter(Boolean);

  const ask = (next: Asking) => {
    setError(null);
    setText(next.kind === 'rename' ? next.block.name : '');
    if (next.kind === 'move') setTarget(tree.get(next.block.id)?.parentId ?? TOP);
    setAsking(next);
  };

  /** Do one thing, read the result back, and say so when it is refused. */
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setAsking(null);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  };

  const order = areasIn(tree, areaId);
  const canOrder = canAdd && order.length > 1;

  const place = (id: string, drop: AreaDrop) => {
    const next = placeBeside(order, id, drop);
    if (next.join() !== order.join()) {
      void act(() => landscapeApi.orderAreas(areaId || null, next));
    }
  };

  const orderItems = (block: Block) => {
    const at = order.indexOf(block.id);
    return [
      { label: 'Move earlier', besideId: order[at - 1], after: false },
      { label: 'Move later', besideId: order[at + 1], after: true },
    ].map(({ label, ...drop }) => (
      <Dropdown.Item
        key={label}
        disabled={busy || !drop.besideId}
        onClick={() => place(block.id, drop)}
      >
        {label}
      </Dropdown.Item>
    ));
  };

  const addProcess = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await mapsApi.create({
        name: NEW_NAME,
        space_id: areaId || null,
        number_if_taken: true,
      });
      navigate(`/maps/${created.id}`, { state: { isNew: true } });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the process');
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!asking) return;
    const name = text.trim();
    if (asking.kind === 'area') {
      if (name) void act(() => landscapeApi.createArea(name, areaId || null));
    } else if (asking.kind === 'rename') {
      const { block } = asking;
      if (name) {
        void act(() =>
          block.kind === 'area'
            ? spacesApi.update(block.id, { name })
            : mapsApi.update(block.id, { name }),
        );
      }
    } else if (asking.kind === 'move') {
      const { block } = asking;
      void act(() =>
        block.kind === 'area'
          ? spacesApi.move(block.id, target || null)
          : mapFilingApi.move(block.id, target || null),
      );
    } else {
      void act(() => spacesApi.remove(asking.block.id));
    }
  };

  // An area cannot go inside itself, and a process only goes in an area.
  const destinations = (block: Block) => {
    const inside = new Set(block.kind === 'area' ? within(tree, block.id) : []);
    return outlineOf(tree).filter(
      ({ place }) => place.kind !== 'process' && !inside.has(place.id),
    );
  };

  const menuFor = (block: Block) => {
    const managed =
      block.kind === 'area'
        ? landscape.areas.find((each) => each.id === block.id)?.can_manage
        : canEdit;
    const ordered = block.kind === 'area' && canOrder;
    if (!managed && !ordered) return null;
    return (
      <Dropdown align="end">
        <Dropdown.Toggle
          variant="link"
          size="sm"
          className="ls-menu-toggle"
          aria-label={`Actions for ${block.name}`}
        >
          ⋯
        </Dropdown.Toggle>
        <Dropdown.Menu>
          {managed && (
            <Dropdown.Item onClick={() => ask({ kind: 'rename', block })}>
              Rename
            </Dropdown.Item>
          )}
          {ordered && orderItems(block)}
          {managed && (
            <Dropdown.Item onClick={() => ask({ kind: 'move', block })}>
              Move to…
            </Dropdown.Item>
          )}
          {managed && (
            <Dropdown.Item
              className="text-danger"
              onClick={() =>
                block.kind === 'area'
                  ? ask({ kind: 'delete', block })
                  : setDeleting(block)
              }
            >
              Delete
            </Dropdown.Item>
          )}
        </Dropdown.Menu>
      </Dropdown>
    );
  };

  return (
    <div className={`ls-page ls-page-${view}`}>
      <header className="ls-header">
        <div>
          <nav aria-label="Process hierarchy" className="process-trail">
            {path.slice(0, -1).map((place) => (
              <span key={place.id || 'top'}>
                <Link to={pathOf(place)}>{place.name}</Link>{' '}
                <span aria-hidden="true">/</span>
              </span>
            ))}
          </nav>
          <h1 className="ls-title">{here.name}</h1>
          <p className="ls-summary">{summary.join(' · ')}</p>
        </div>
        <div className="ls-actions">
          {canAdd && view !== 'documents' && (
            <>
              <Button variant="outline-primary" onClick={() => ask({ kind: 'area' })}>
                + Area
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => void addProcess()}
              >
                + Process
              </Button>
            </>
          )}
          {/* Last, so it stays put when a view has no buttons. */}
          <div className="ls-switch" role="group" aria-label="Show as">
            {VIEWS.map((each) =>
              each.view === view ? (
                <span key={each.view} aria-current="page">
                  {each.label}
                </span>
              ) : (
                <Link key={each.view} to={each.pathOf(here)}>
                  {each.label}
                </Link>
              ),
            )}
          </div>
        </div>
      </header>

      {error && !asking && (
        <Alert
          variant="danger"
          className="mx-4 mt-3 mb-0"
          dismissible
          onClose={() => setError(null)}
        >
          {error}
        </Alert>
      )}

      <div className="ls-body">
        <AreaTree tree={tree} current={areaId} pathOf={pathOf} />
        {view === 'documents' && (
          <DocumentsView
            key={areaId}
            areaId={areaId}
            name={here.name}
            landscape={landscape}
            tree={tree}
          />
        )}
        {view === 'list' && (
          <ProcessList
            areaId={areaId}
            name={here.name}
            tree={tree}
            onChanged={() => void reload()}
          />
        )}
        {view === 'map' && (
          <div className="ls-scroll">
            {map.blocks.length === 0 ? (
              <div className="ls-empty">
                <p className="ls-empty-title">Nothing in {here.name} yet</p>
                <p>
                  An area holds more maps, like Finance or Manufacturing. A process holds
                  the steps of one piece of work.
                </p>
              </div>
            ) : (
              <AreaMapView
                map={map}
                menu={menuFor}
                onPlace={canOrder && !busy ? place : undefined}
              />
            )}
          </div>
        )}
      </div>

      {deleting && (
        <DeleteProcess
          process={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            void reload();
          }}
        />
      )}

      <Modal show={asking !== null} onHide={() => setAsking(null)} centered>
        {asking && (
          <Form onSubmit={submit}>
            <Modal.Header closeButton>
              <Modal.Title as="h2" className="h5">
                {asking.kind === 'area' && `New area in ${here.name}`}
                {asking.kind === 'rename' && `Rename ${asking.block.name}`}
                {asking.kind === 'move' && `Move ${asking.block.name}`}
                {asking.kind === 'delete' && `Delete ${asking.block.name}?`}
              </Modal.Title>
            </Modal.Header>
            <Modal.Body>
              {error && <Alert variant="danger">{error}</Alert>}
              {(asking.kind === 'area' || asking.kind === 'rename') && (
                <Form.Group controlId="ls-name">
                  <Form.Label>Name</Form.Label>
                  <Form.Control
                    autoFocus
                    value={text}
                    maxLength={255}
                    placeholder={asking.kind === 'area' ? 'Finance' : undefined}
                    onChange={(event) => setText(event.target.value)}
                  />
                </Form.Group>
              )}
              {asking.kind === 'move' && (
                <Form.Group controlId="ls-target">
                  <Form.Label>Move to</Form.Label>
                  <Form.Select
                    value={target}
                    onChange={(event) => setTarget(event.target.value)}
                  >
                    {destinations(asking.block).map(({ place, depth }) => (
                      <option key={place.id || 'top'} value={place.id}>
                        {'\u00a0\u00a0'.repeat(depth)}
                        {place.name}
                      </option>
                    ))}
                  </Form.Select>
                </Form.Group>
              )}
              {asking.kind === 'delete' && (
                <p className="mb-0">
                  An area can only be deleted once it is empty. Move what is inside it
                  first.
                </p>
              )}
            </Modal.Body>
            <Modal.Footer>
              <Button variant="outline-secondary" onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={asking.kind === 'delete' ? 'danger' : 'primary'}
                disabled={busy}
              >
                {asking.kind === 'area' && 'Add area'}
                {asking.kind === 'rename' && 'Rename'}
                {asking.kind === 'move' && 'Move'}
                {asking.kind === 'delete' && 'Delete'}
              </Button>
            </Modal.Footer>
          </Form>
        )}
      </Modal>
    </div>
  );
}

export default Landscape;
