import { useEffect, useMemo, useState } from 'react';
import { Alert, Breadcrumb, Nav, Spinner } from 'react-bootstrap';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { mapsApi, type MapView, type ProcessMap } from '../services/api';
import { crumbPath, drillPath, parseTrail } from '../utils/breadcrumbs';
import DiscoveryView from './DiscoveryView';
import MapEditor from './MapEditor';
import DocumentationView from './DocumentationView';

const VIEWS: { key: MapView; label: string }[] = [
  { key: 'discovery', label: 'Discovery Map' },
  { key: 'diagram', label: 'Process Diagram' },
  { key: 'documentation', label: 'Documentation' },
];

function isView(value: string | undefined): value is MapView {
  return VIEWS.some((view) => view.key === value);
}

/**
 * A blueprint: one process, three views of it.
 *
 * The shell owns nothing but the name and which view is showing. Each view
 * loads and saves its own slice, because the discovery map and the diagram
 * hold different shapes of the same activities and a shared loader would have
 * to serve both badly. They share the map's `version`, so editing one while
 * the other is open conflicts rather than one silently winning.
 */
/** What has been loaded, and which blueprint it was. */
interface Loaded {
  mapId: string;
  map: ProcessMap | null;
  error: string | null;
}

function Blueprint() {
  const { mapId, view } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // Names for the trail. One list call rather than one fetch per crumb: the
  // trail is short, but it changes on every drill-down and a fetch each would
  // make going down a level slower the deeper you were.
  const [names, setNames] = useState<Record<string, string>>({});

  const trail = useMemo(() => parseTrail(location.search), [location.search]);

  // Derived rather than stored: "loading" is exactly "what we have is not this
  // blueprint", which is also true for the moment after the address changes to
  // a different one. A separate loading flag would have to be set from inside
  // the effect to stay honest about that, and setting state there costs a
  // cascading render.
  const loading = loaded?.mapId !== mapId;

  useEffect(() => {
    let cancelled = false;
    if (!mapId) return;

    mapsApi
      .get(mapId)
      .then((map) => {
        if (!cancelled) setLoaded({ mapId, map, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoaded({
            mapId,
            map: null,
            error: err instanceof Error ? err.message : 'Could not load this blueprint',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [mapId]);

  useEffect(() => {
    if (!trail.length) return;
    let cancelled = false;
    mapsApi
      .list()
      .then((maps) => {
        if (cancelled) return;
        setNames(Object.fromEntries(maps.map((m) => [m.id, m.name])));
      })
      // A trail that cannot be named still navigates: the ids are what make it
      // work, and the names are only there to make it readable.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [trail.length]);

  const map = loaded?.map ?? null;
  const error = loaded?.error ?? null;
  const active: MapView = isView(view) ? view : 'discovery';

  if (loading) {
    return (
      <div className="d-flex flex-column align-items-center justify-content-center h-100 w-100">
        <Spinner animation="border" role="status" />
        <p className="text-muted mt-2">Loading blueprint…</p>
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="danger" className="m-4">
        {error}
      </Alert>
    );
  }

  return (
    <div className="blueprint">
      {/* How you got here. Shown only when you came through another process,
          because a blueprint opened directly has no path to retrace. */}
      {trail.length > 0 && (
        <Breadcrumb className="blueprint-trail px-3 pt-2 mb-0" aria-label="Process hierarchy">
          {trail.map((id, index) => (
            <Breadcrumb.Item
              key={id}
              onClick={() => navigate(crumbPath(trail, index, active))}
            >
              {names[id] ?? 'Blueprint'}
            </Breadcrumb.Item>
          ))}
          <Breadcrumb.Item active>{map?.name ?? 'Here'}</Breadcrumb.Item>
        </Breadcrumb>
      )}

      <div className="blueprint-header d-flex align-items-center gap-3 px-3 pt-2 border-bottom">
        <strong className="me-2">{map?.name ?? 'Untitled blueprint'}</strong>
        {/* Explicitly a tablist: these switch what is shown rather than
            navigating away, and a screen reader should say so. */}
        <Nav
          variant="tabs"
          role="tablist"
          activeKey={active}
          className="border-bottom-0"
          aria-label="Blueprint views"
        >
          {VIEWS.map((entry) => (
            <Nav.Item key={entry.key}>
              <Nav.Link
                eventKey={entry.key}
                onClick={() => navigate(`/maps/${mapId}/${entry.key}${location.search}`)}
              >
                {entry.label}
              </Nav.Link>
            </Nav.Item>
          ))}
        </Nav>
      </div>

      <div className="blueprint-body">
        {active === 'discovery' && (
          <DiscoveryView
            mapId={mapId}
            diagramGeneratedAt={map?.diagram_generated_at ?? null}
            onDiagramCreated={() => navigate(`/maps/${mapId}/diagram${location.search}`)}
            onOpenLinked={(linked) =>
              mapId && navigate(drillPath(trail, mapId, linked, 'discovery'))
            }
          />
        )}
        {active === 'diagram' && <MapEditor />}
        {active === 'documentation' && <DocumentationView />}
      </div>
    </div>
  );
}

export default Blueprint;
