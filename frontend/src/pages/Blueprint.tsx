import { useEffect, useMemo, useState } from 'react';
import { Alert, Breadcrumb, Button, ButtonGroup, Nav, Spinner } from 'react-bootstrap';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  followsApi,
  mapsApi,
  playbacksApi,
  type Caller,
  type MapView,
  type Playback,
  type ProcessMap,
} from '../services/api';
import { crumbPath, drillPath, parseTrail } from '../utils/breadcrumbs';
import { useAuth } from '../hooks/useAuth';
import DiscoveryView from './DiscoveryView';
import MapEditor from './MapEditor';
import DocumentationView from './DocumentationView';
import PublishedDiagram from '../components/published/PublishedDiagram';
import PublishedOutline from '../components/published/PublishedOutline';
import SnapshotsPanel from '../components/versions/SnapshotsPanel';
import HistoryPanel from '../components/versions/HistoryPanel';
import ExportMenu from '../components/exports/ExportMenu';
import DecisionEditor from './DecisionEditor';
import { AnalyzeDiagram, AnalyzeOutline } from '../components/analysis/AnalyzeMode';
import { LegendOverlay, LegendPanel } from '../components/analysis/LegendControls';
import PlaybacksPanel from '../components/playbacks/PlaybacksPanel';
import PlaybackAuthor from '../components/playbacks/PlaybackAuthor';
import PlaybackRun from '../components/playbacks/PlaybackRun';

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
 * The shell owns nothing but the name, which view is showing, and — since
 * Roadmap 12 — which *version* is showing. Edit mode is the working copy;
 * View mode is the published snapshot, exactly as a viewer sees it. Viewers
 * have no toggle: View mode is all there is for them.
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
  const { user, can } = useAuth();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // Names for the trail. One list call rather than one fetch per crumb: the
  // trail is short, but it changes on every drill-down and a fetch each would
  // make going down a level slower the deeper you were.
  const [names, setNames] = useState<Record<string, string>>({});
  // The steps in other blueprints that link to this one. Only wanted when
  // there is no trail — see where it is fetched.
  const [callers, setCallers] = useState<Caller[]>([]);

  const isViewer = user?.role === 'viewer';
  const [mode, setMode] = useState<'edit' | 'view'>(isViewer ? 'view' : 'edit');
  const [panel, setPanel] = useState<
    'versions' | 'history' | 'legend' | 'playbacks' | null
  >(null);
  // Bumped after a restore, so every view refetches what it shows.
  const [reloadKey, setReloadKey] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  // Bumped when the legend changes, so the palette and overlay re-read it.
  const [legendKey, setLegendKey] = useState(0);
  const [running, setRunning] = useState<Playback | null>(null);
  const [authoring, setAuthoring] = useState<{ playback: Playback | null } | null>(
    null
  );
  const [followingMap, setFollowingMap] = useState<boolean | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    if (!mapId) return;
    let cancelled = false;
    followsApi
      .list()
      .then((follows) => {
        if (!cancelled) {
          setFollowingMap(
            follows.some(
              (follow) => follow.target_kind === 'map' && follow.target_id === mapId
            )
          );
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapId]);

  const viewing = isViewer || mode === 'view';

  // A shared playback link opens directly in run mode.
  const linkedPlayback = searchParams.get('playback');
  useEffect(() => {
    if (!mapId || !linkedPlayback || running) return;
    let cancelled = false;
    playbacksApi
      .list(mapId, isViewer)
      .then((playbacks) => {
        if (cancelled) return;
        const wanted = playbacks.find((entry) => entry.id === linkedPlayback);
        if (wanted) setRunning(wanted);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapId, linkedPlayback, isViewer]);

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

  // Who links here, for a blueprint opened without a trail — from search, the
  // Library, or a bookmark. Arriving that way used to say nothing about being
  // a step of anything, which made a subprocess look like a stray blueprint.
  //
  // Not fetched when there is a trail: the trail already says how you got
  // here, and it says which parent, where this can only offer the choice.
  useEffect(() => {
    if (!mapId || trail.length) {
      setCallers([]);
      return;
    }
    let cancelled = false;
    mapsApi
      .getCallers(mapId)
      .then((found) => {
        if (!cancelled) setCallers(found);
      })
      // A hint, not the page. If it cannot be fetched, the blueprint still
      // opens and simply says nothing about who calls it.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapId, trail.length]);

  const map = loaded?.map ?? null;
  const error = loaded?.error ?? null;
  const active: MapView = isView(view) ? view : 'discovery';

  const refreshMap = () => {
    if (!mapId) return;
    mapsApi
      .get(mapId)
      .then((fresh) => setLoaded({ mapId, map: fresh, error: null }))
      .catch(() => undefined);
  };

  const refresh = () => {
    setReloadKey((key) => key + 1);
    refreshMap();
  };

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

  // A decision artifact is one surface, not three views — but the platform
  // chrome (follow, versions, history, export) applies exactly as it does to
  // a blueprint, because underneath it is one.
  if (map?.artifact_type === 'decision') {
    return (
      <div className="blueprint">
        <div className="blueprint-header d-flex align-items-center gap-3 px-3 py-2 border-bottom">
          <strong>{map.name}</strong>
          <div className="ms-auto d-flex align-items-center gap-2">
            {followingMap !== null && mapId && (
              <Button
                variant={followingMap ? 'secondary' : 'outline-secondary'}
                size="sm"
                onClick={() => {
                  const next = !followingMap;
                  setFollowingMap(next);
                  void (next
                    ? followsApi.follow('map', mapId, mapId)
                    : followsApi.unfollow('map', mapId)
                  ).catch(() => setFollowingMap(!next));
                }}
              >
                {followingMap ? 'Following' : 'Follow'}
              </Button>
            )}
            {mapId && <ExportMenu mapId={mapId} />}
            {can('editor') && (
              <Button
                variant="outline-secondary"
                size="sm"
                onClick={() => setPanel('versions')}
              >
                Versions
              </Button>
            )}
            {!isViewer && (
              <Button
                variant="outline-secondary"
                size="sm"
                onClick={() => setPanel('history')}
              >
                History
              </Button>
            )}
          </div>
        </div>
        <div className="blueprint-body" key={reloadKey}>
          {mapId && <DecisionEditor mapId={mapId} />}
        </div>
        {panel === 'versions' && mapId && (
          <SnapshotsPanel
            mapId={mapId}
            onClose={() => setPanel(null)}
            onChanged={refresh}
          />
        )}
        {panel === 'history' && mapId && (
          <HistoryPanel mapId={mapId} onClose={() => setPanel(null)} />
        )}
      </div>
    );
  }

  return (
    <div className="blueprint">
      {/* How you got here, when you came through another process. */}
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

      {/* Opened directly, but something calls it. A linked process is
          referenced rather than contained, so there may be several and the
          blueprint cannot know which one you meant — it offers the choice
          rather than guessing at a breadcrumb. */}
      {trail.length === 0 && callers.length > 0 && (
        <p
          className="blueprint-callers text-muted small px-3 pt-2 mb-0"
          aria-label="Called from"
        >
          A step of:{' '}
          {callers.map((caller, index) => (
            <span key={`${caller.map_id}-${caller.node_id}`}>
              {index > 0 && ', '}
              <Button
                variant="link"
                size="sm"
                className="p-0 align-baseline"
                onClick={() => navigate(`/maps/${caller.map_id}/${active}`)}
              >
                {caller.node_label
                  ? `${caller.map_name} — ${caller.node_label}`
                  : caller.map_name}
              </Button>
            </span>
          ))}
        </p>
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

        <div className="ms-auto d-flex align-items-center gap-2 pb-1">
          {!isViewer && (
            <ButtonGroup size="sm" aria-label="Edit or view mode">
              <Button
                variant={viewing ? 'outline-secondary' : 'secondary'}
                onClick={() => setMode('edit')}
              >
                Edit
              </Button>
              <Button
                variant={viewing ? 'secondary' : 'outline-secondary'}
                onClick={() => setMode('view')}
                title="The published version, exactly as viewers see it"
              >
                View
              </Button>
            </ButtonGroup>
          )}
          {followingMap !== null && mapId && (
            <Button
              variant={followingMap ? 'secondary' : 'outline-secondary'}
              size="sm"
              onClick={() => {
                const next = !followingMap;
                setFollowingMap(next);
                void (next
                  ? followsApi.follow('map', mapId, mapId)
                  : followsApi.unfollow('map', mapId)
                ).catch(() => setFollowingMap(!next));
              }}
              title="Followers hear about every change to this blueprint"
            >
              {followingMap ? 'Following' : 'Follow'}
            </Button>
          )}
          {active !== 'documentation' && (
            <Button
              variant={analyzing ? 'info' : 'outline-info'}
              size="sm"
              onClick={() => setAnalyzing((current) => !current)}
              title="Overlay documented values with per-attribute totals"
            >
              Analyze
            </Button>
          )}
          <Button
            variant={showLegend ? 'secondary' : 'outline-secondary'}
            size="sm"
            onClick={() =>
              isViewer ? setShowLegend((current) => !current) : setPanel('legend')
            }
          >
            Legend
          </Button>
          <Button
            variant="outline-secondary"
            size="sm"
            onClick={() => setPanel('playbacks')}
          >
            Playbacks
          </Button>
          {mapId && <ExportMenu mapId={mapId} />}
          {can('editor') && (
            <Button
              variant="outline-secondary"
              size="sm"
              onClick={() => setPanel('versions')}
            >
              Versions
            </Button>
          )}
          {!isViewer && (
            <Button
              variant="outline-secondary"
              size="sm"
              onClick={() => setPanel('history')}
            >
              History
            </Button>
          )}
        </div>
      </div>

      {viewing && !isViewer && map?.published_snapshot_id === null && (
        <Alert variant="light" className="border m-3">
          Nothing is published yet. Take a snapshot and publish it from the
          Versions panel; until then viewers cannot see this blueprint at all.
        </Alert>
      )}

      <div
        className="blueprint-body"
        key={`${reloadKey}-${legendKey}-${viewing ? 'view' : 'edit'}`}
      >
        {running && mapId ? (
          <PlaybackRun
            mapId={mapId}
            playback={running}
            published={isViewer}
            onExit={() => {
              setRunning(null);
              if (searchParams.get('playback')) {
                searchParams.delete('playback');
                setSearchParams(searchParams, { replace: true });
              }
            }}
          />
        ) : authoring && mapId ? (
          <PlaybackAuthor
            mapId={mapId}
            playback={authoring.playback}
            onClose={() => setAuthoring(null)}
          />
        ) : analyzing && active === 'diagram' && mapId ? (
          <AnalyzeDiagram mapId={mapId} published={viewing} />
        ) : analyzing && active === 'discovery' && mapId ? (
          <AnalyzeOutline mapId={mapId} published={viewing} />
        ) : (
          <>
            {active === 'discovery' &&
              (viewing ? (
                mapId && map?.published_snapshot_id ? (
                  <PublishedOutline mapId={mapId} />
                ) : null
              ) : (
                <DiscoveryView
                  mapId={mapId}
                  diagramGeneratedAt={map?.diagram_generated_at ?? null}
                  onDiagramCreated={() => {
                    // So the outline knows it has a diagram when you return.
                    refreshMap();
                    navigate(`/maps/${mapId}/diagram${location.search}`);
                  }}
                  onOpenLinked={(linked) =>
                    mapId && navigate(drillPath(trail, mapId, linked, 'discovery'))
                  }
                />
              ))}
            {active === 'diagram' &&
              (viewing ? (
                mapId && map?.published_snapshot_id ? (
                  <PublishedDiagram mapId={mapId} />
                ) : null
              ) : (
                <MapEditor />
              ))}
            {active === 'documentation' &&
              (!viewing || map?.published_snapshot_id ? (
                <DocumentationView published={viewing} readOnly={viewing} />
              ) : null)}
          </>
        )}
      </div>

      {showLegend && mapId && <LegendOverlay key={legendKey} mapId={mapId} />}

      {panel === 'versions' && mapId && (
        <SnapshotsPanel
          mapId={mapId}
          onClose={() => setPanel(null)}
          onChanged={refresh}
        />
      )}
      {panel === 'history' && mapId && (
        <HistoryPanel mapId={mapId} onClose={() => setPanel(null)} />
      )}
      {panel === 'legend' && mapId && (
        <LegendPanel
          mapId={mapId}
          readOnly={!can('editor')}
          shown={showLegend}
          onToggleShown={setShowLegend}
          onClose={() => setPanel(null)}
          onChanged={() => setLegendKey((key) => key + 1)}
        />
      )}
      {panel === 'playbacks' && mapId && (
        <PlaybacksPanel
          mapId={mapId}
          readOnly={viewing || !can('editor')}
          published={isViewer}
          onClose={() => setPanel(null)}
          onRun={(playback) => {
            setPanel(null);
            setRunning(playback);
          }}
          onAuthor={(playback) => {
            setPanel(null);
            setAuthoring({ playback });
            if (active !== 'diagram') {
              navigate(`/maps/${mapId}/diagram${location.search}`);
            }
          }}
        />
      )}
    </div>
  );
}

export default Blueprint;
