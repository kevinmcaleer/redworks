import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Button, Spinner } from 'react-bootstrap';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  mapsApi,
  playbacksApi,
  type MapView,
  type Playback,
  type ProcessMap,
} from '../services/api';
import { drillPath, parseTrail } from '../utils/breadcrumbs';
import { useAuth } from '../hooks/useAuth';
import { useFollow } from '../hooks/useFollow';
import Workspace from './Workspace';
import MapEditor from './MapEditor';
import DocumentationView from './DocumentationView';
import DecisionShell from '../components/blueprint/DecisionShell';
import DeleteProcess from '../components/blueprint/DeleteProcess';
import DocumentsView from '../components/documents/DocumentsView';
import DiagramGate from '../components/blueprint/DiagramGate';
import MermaidSource from '../components/blueprint/MermaidSource';
import MoreMenu, { type ShellPanel } from '../components/blueprint/MoreMenu';
import ProcessName from '../components/blueprint/ProcessName';
import { ProcessCallers, ProcessTrail } from '../components/blueprint/ProcessTrail';
import { useLandscape } from '../hooks/useLandscape';
import { pathTo, placePath } from '../utils/landscape';
import ShareMenu from '../components/blueprint/ShareMenu';
import ViewTabs from '../components/blueprint/ViewTabs';
import PublishedDiagram from '../components/published/PublishedDiagram';
import SnapshotsPanel from '../components/versions/SnapshotsPanel';
import HistoryPanel from '../components/versions/HistoryPanel';
import { AnalyzeDiagram, AnalyzeOutline } from '../components/analysis/AnalyzeMode';
import { LegendOverlay, LegendPanel } from '../components/analysis/LegendControls';
import PlaybacksPanel from '../components/playbacks/PlaybacksPanel';
import PlaybackAuthor from '../components/playbacks/PlaybackAuthor';
import PlaybackRun from '../components/playbacks/PlaybackRun';

const VIEWS: MapView[] = [
  'discovery',
  'map',
  'procedure',
  'documents',
  'diagram',
  'documentation',
];

function isView(value: string | undefined): value is MapView {
  return VIEWS.some((view) => view === value);
}

/** What has been loaded, and which process it was. */
interface Loaded {
  mapId: string;
  map: ProcessMap | null;
  error: string | null;
}

/** Load a process by id, and what to show if it will not. */
function useMap(mapId: string | undefined) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const load = useCallback(async (id: string): Promise<Loaded> => {
    try {
      return { mapId: id, map: await mapsApi.get(id), error: null };
    } catch (err) {
      const error = err instanceof Error ? err.message : 'Could not load this process';
      return { mapId: id, map: null, error };
    }
  }, []);

  useEffect(() => {
    if (!mapId) return;
    let cancelled = false;
    void load(mapId).then((next) => {
      if (!cancelled) setLoaded(next);
    });
    return () => {
      cancelled = true;
    };
  }, [mapId, load]);

  const refresh = useCallback(async () => {
    if (!mapId) return;
    const next = await load(mapId);
    // A failed refresh leaves what is already on the screen.
    if (next.map) setLoaded(next);
  }, [mapId, load]);

  const rename = useCallback(
    async (name: string) => {
      const map = await mapsApi.update(mapId!, { name });
      setLoaded({ mapId: map.id, map, error: null });
    },
    [mapId]
  );

  // "Loading" is exactly "what we have is not this process", which is also
  // true for the moment after the address changes to a different one.
  return { loaded: loaded?.mapId === mapId ? loaded : null, refresh, rename };
}

/**
 * One process: its name, the way in and out of it, and whichever view of it is
 * showing.
 *
 * Editors work on the working copy and can look at the published version.
 * Viewers only ever have the published one.
 */
function Blueprint() {
  const { mapId, view } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, can } = useAuth();
  const { loaded, refresh, rename } = useMap(mapId);
  const { following, toggleFollow } = useFollow(mapId);
  // Where this process sits, and what it hands over to. A page that cannot
  // read it still opens the process: it only loses the levels around it.
  const levels = useLandscape();

  const isViewer = user?.role === 'viewer';
  const canEdit = can('editor');
  const [showPublished, setShowPublished] = useState(false);
  const viewing = isViewer || showPublished;

  const [panel, setPanel] = useState<ShellPanel | null>(null);
  const [deleting, setDeleting] = useState(false);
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
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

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

  const reloadViews = () => {
    setReloadKey((key) => key + 1);
    void refresh();
  };

  if (!mapId || !loaded) {
    return (
      <div className="d-flex flex-column align-items-center justify-content-center h-100 w-100">
        <Spinner animation="border" role="status" />
        <p className="text-muted mt-2">Loading the process…</p>
      </div>
    );
  }

  const { map, error } = loaded;
  if (!map) {
    return (
      <Alert variant="danger" className="m-4">
        {error}
      </Alert>
    );
  }

  if (map.artifact_type === 'decision') {
    return <DecisionShell map={map} reloadKey={reloadKey} onChanged={reloadViews} />;
  }

  const active: MapView = isView(view) ? view : 'discovery';
  const isMapView =
    active === 'discovery' || active === 'map' || active === 'procedure';
  const show = (next: MapView) => {
    // A link to a step opens it once, not every time a view is opened.
    const query = new URLSearchParams(location.search);
    query.delete('step');
    navigate(`/maps/${mapId}/${next}${query.size ? `?${query}` : ''}`);
  };
  const tabs = <ViewTabs active={active} onChange={show} />;
  /** One level up: where you land once this process is gone. */
  const levelAbove = () => {
    if (map.current_state_id) return `/maps/${map.current_state_id}`;
    const above = levels.tree && pathTo(levels.tree, mapId).at(-2);
    return above ? placePath(above) : '/';
  };
  const nothingPublished = viewing && map.published_snapshot_id === null;

  /** Work on the diagram needs there to be one. */
  const onDiagram = (work: ReactNode) => (
    <DiagramGate mapId={mapId} canEdit={canEdit && !viewing}>
      {work}
    </DiagramGate>
  );

  const renderView = () => {
    if (running) {
      return (
        <PlaybackRun
          mapId={mapId}
          playback={running}
          published={isViewer}
          onExit={() => {
            setRunning(null);
            if (linkedPlayback) {
              searchParams.delete('playback');
              setSearchParams(searchParams, { replace: true });
            }
          }}
        />
      );
    }
    if (authoring) {
      return onDiagram(
        <PlaybackAuthor
          mapId={mapId}
          playback={authoring.playback}
          onClose={() => setAuthoring(null)}
        />
      );
    }
    if (analyzing && active === 'diagram') {
      return onDiagram(<AnalyzeDiagram mapId={mapId} published={viewing} />);
    }
    if (analyzing && isMapView && active !== 'procedure') {
      return <AnalyzeOutline mapId={mapId} published={viewing} />;
    }
    if (nothingPublished) return null;
    if (active === 'documentation') {
      return <DocumentationView published={viewing} readOnly={viewing} />;
    }
    if (active === 'documents') {
      const { landscape, tree, error: levelsError } = levels;
      if (!landscape || !tree) {
        return levelsError && <Alert variant="danger">{levelsError}</Alert>;
      }
      return (
        <DocumentsView
          key={mapId}
          mapId={mapId}
          name={map.name}
          landscape={landscape}
          tree={tree}
          published={viewing}
          standIn={
            map.current_state_id
              ? { mapId, insteadOf: map.current_state_id }
              : undefined
          }
        />
      );
    }
    if (active === 'diagram') {
      return viewing ? (
        <PublishedDiagram mapId={mapId} />
      ) : (
        onDiagram(<MapEditor />)
      );
    }
    return (
      <Workspace
        key={mapId}
        mapId={mapId}
        view={active === 'map' || active === 'procedure' ? active : 'discovery'}
        name={map.name}
        published={viewing}
        readOnly={viewing || !canEdit}
        organizationName={user?.organization_name ?? 'your list'}
        initialHighlight={searchParams.get('system')}
        initialStep={searchParams.get('step')}
        tabs={tabs}
        statusSlot={statusSlot}
        onOpenLinked={(linked) =>
          navigate(drillPath(parseTrail(location.search), mapId, linked, active))
        }
        onOpenState={(id) => navigate(`/maps/${id}/${active}`)}
        onOpenDiagram={() => show('diagram')}
        levels={
          levels.landscape && levels.tree
            ? { landscape: levels.landscape, tree: levels.tree, reload: levels.reload }
            : null
        }
        initialLink={searchParams.get('link')}
        onOpenProcess={(id, link) =>
          navigate(`/maps/${id}/${active}${link ? `?link=${link}` : ''}`)
        }
      />
    );
  };

  // The workspace draws the tabs over its maps. Anything else gets them here.
  const inWorkspace =
    isMapView &&
    !running &&
    !authoring &&
    !(analyzing && active !== 'procedure') &&
    !nothingPublished;

  return (
    <div className="blueprint">
      <div className="blueprint-header d-flex align-items-center flex-wrap gap-2 px-3 py-2 border-bottom">
        <ProcessTrail
          view={active}
          above={levels.tree && mapId ? pathTo(levels.tree, mapId).slice(1, -1) : []}
        />
        <ProcessName
          key={mapId}
          name={map.name}
          readOnly={viewing || !canEdit}
          isNew={location.state?.isNew === true}
          onRename={rename}
          onDone={() => bodyRef.current?.querySelector('input')?.focus()}
        />
        <ProcessCallers key={`callers-${mapId}`} mapId={mapId} view={active} />
        <div className="ms-auto d-flex align-items-center gap-2">
          <span ref={setStatusSlot} className="d-flex align-items-center gap-2" />
          <MoreMenu
            canEdit={canEdit}
            isViewer={isViewer}
            analyzing={analyzing}
            following={following}
            onView={show}
            onPanel={(next) => {
              if (next === 'legend' && isViewer) setShowLegend(!showLegend);
              else setPanel(next);
            }}
            onAnalyze={() => setAnalyzing(!analyzing)}
            onFollow={toggleFollow}
            onDelete={() => setDeleting(true)}
          />
          <ShareMenu
            mapId={mapId}
            canPublish={canEdit}
            viewingPublished={showPublished}
            onTogglePublished={
              isViewer ? undefined : () => setShowPublished(!showPublished)
            }
            onPublish={() => setPanel('versions')}
          />
        </div>
      </div>

      {showPublished && !isViewer && (
        <Alert variant="light" className="blueprint-banner">
          {nothingPublished
            ? 'Nothing is published yet, so viewers cannot see this process. Publish a version from Share.'
            : 'This is the published version, as viewers see it.'}{' '}
          <Button
            variant="link"
            size="sm"
            className="p-0 align-baseline"
            onClick={() => setShowPublished(false)}
          >
            Back to editing
          </Button>
        </Alert>
      )}
      {!inWorkspace && <div className="blueprint-tabs">{tabs}</div>}

      <div
        className="blueprint-body"
        ref={bodyRef}
        key={`${reloadKey}-${legendKey}-${viewing ? 'view' : 'edit'}`}
      >
        {renderView()}
      </div>

      {showLegend && <LegendOverlay key={legendKey} mapId={mapId} />}

      {deleting && (
        <DeleteProcess
          process={map}
          onClose={() => setDeleting(false)}
          onDeleted={() => navigate(levelAbove(), { replace: true })}
        />
      )}
      {panel === 'versions' && (
        <SnapshotsPanel
          mapId={mapId}
          onClose={() => setPanel(null)}
          onChanged={reloadViews}
        />
      )}
      {panel === 'history' && (
        <HistoryPanel mapId={mapId} onClose={() => setPanel(null)} />
      )}
      {panel === 'mermaid' && (
        <MermaidSource
          mapId={mapId}
          view={
            active === 'discovery' || !map.diagram_generated_at ? 'discovery' : 'diagram'
          }
          published={viewing}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'legend' && (
        <LegendPanel
          mapId={mapId}
          readOnly={!canEdit}
          shown={showLegend}
          onToggleShown={setShowLegend}
          onClose={() => setPanel(null)}
          onChanged={() => setLegendKey((key) => key + 1)}
        />
      )}
      {panel === 'playbacks' && (
        <PlaybacksPanel
          mapId={mapId}
          readOnly={viewing || !canEdit}
          published={isViewer}
          onClose={() => setPanel(null)}
          onRun={(playback) => {
            setPanel(null);
            setRunning(playback);
          }}
          onAuthor={(playback) => {
            setPanel(null);
            setAuthoring({ playback });
            if (active !== 'diagram') show('diagram');
          }}
        />
      )}
    </div>
  );
}

export default Blueprint;
