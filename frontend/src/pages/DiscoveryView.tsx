import { useState } from 'react';
import { Alert, Badge, Button, Spinner } from 'react-bootstrap';
import DiscoveryMap from '../components/discovery/DiscoveryMap';
import ProcessOutline from '../components/discovery/ProcessOutline';
import MermaidPane from '../components/MermaidPane';
import { useDiscovery } from '../hooks/useDiscovery';
import { mapsApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { generateDiscoveryMermaid } from '../utils/mermaidGenerator';
import type { SaveState } from '../components/Toolbar';
import '../styles/discovery.css';
import { savesSettled } from '../utils/pendingSaves';

function SaveIndicator({ state, message }: { state: SaveState; message?: string | null }) {
  switch (state) {
    case 'saving':
      return (
        <span className="text-muted d-inline-flex align-items-center gap-1">
          <Spinner animation="border" size="sm" role="status" aria-hidden="true" />
          Saving…
        </span>
      );
    case 'saved':
      return <Badge bg="success">Saved</Badge>;
    case 'dirty':
      return <Badge bg="secondary">Unsaved changes</Badge>;
    case 'conflict':
      return <Badge bg="warning text-dark">Conflict</Badge>;
    case 'error':
      return <Badge bg="danger">{message || 'Save failed'}</Badge>;
    default:
      return null;
  }
}

/**
 * The Discovery Map view: outline panel, board, and the Mermaid pane.
 *
 * The panel and the board render the same `outline` object and call the same
 * `update`, so they are two views of one model rather than two copies kept in
 * step — which is what "bidirectionally synced" has to mean if it is to be
 * true rather than merely mostly true.
 */
interface DiscoveryViewProps {
  mapId: string | undefined;
  /** Null until Create Diagram has run — the button says so either way. */
  diagramGeneratedAt?: string | null;
  onDiagramCreated?: () => void;
  /** Drill into the process a step calls. Navigation is the shell's job. */
  onOpenLinked?: (mapId: string) => void;
}

function DiscoveryView({
  mapId,
  diagramGeneratedAt = null,
  onDiagramCreated,
  onOpenLinked,
}: DiscoveryViewProps) {
  const { can } = useAuth();
  const readOnly = !can('editor');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [mermaidCollapsed, setMermaidCollapsed] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  const {
    outline,
    update,
    loading,
    loadError,
    saveState,
    saveError,
    saveNow,
    reload,
  } = useDiscovery(mapId);

  const createDiagram = async () => {
    if (!mapId) return;
    setGenerating(true);
    setGenerateError(null);
    try {
      // Saved first: generation reads the outline from the database, so
      // anything still sitting in the debounce would not be in the diagram.
      await saveNow();
      await savesSettled(mapId);
      await mapsApi.createDiagram(mapId);
      onDiagramCreated?.();
    } catch (err) {
      setGenerateError(
        err instanceof Error ? err.message : 'Could not create the diagram'
      );
    } finally {
      setGenerating(false);
    }
  };

  if (loading) {
    return (
      <div className="d-flex flex-column align-items-center justify-content-center h-100 w-100">
        <Spinner animation="border" role="status" />
        <p className="text-muted mt-2">Loading outline…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <Alert variant="danger" className="m-4">
        {loadError}{' '}
        <Button
          variant="link"
          size="sm"
          className="p-0 align-baseline"
          onClick={() => void reload()}
        >
          Try again
        </Button>
      </Alert>
    );
  }

  return (
    <div className="d-flex flex-column h-100">
      <div className="toolbar d-flex align-items-center gap-3 flex-wrap">
        <span className="text-muted small">
          Enter adds a step · Tab makes it part of the one above · Shift+Delete removes it
        </span>
        <div className="ms-auto d-flex align-items-center gap-2">
          <SaveIndicator state={saveState} message={saveError} />
          {!readOnly && (
            <>
              <Button
                variant={diagramGeneratedAt ? 'outline-primary' : 'success'}
                size="sm"
                onClick={() => void createDiagram()}
                disabled={generating}
                title={
                  diagramGeneratedAt
                    ? 'Lay the diagram out again from this outline, discarding manual layout'
                    : 'Turn this outline into a process diagram'
                }
              >
                {generating
                  ? 'Creating…'
                  : diagramGeneratedAt
                    ? 'Regenerate diagram'
                    : 'Create diagram'}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void saveNow()}
                disabled={saveState === 'saving'}
              >
                Save
              </Button>
            </>
          )}
        </div>
      </div>

      {generateError && (
        <Alert
          variant="danger"
          className="m-0 rounded-0 py-2"
          dismissible
          onClose={() => setGenerateError(null)}
        >
          {generateError}
        </Alert>
      )}

      {diagramGeneratedAt && (
        <Alert variant="light" className="m-0 rounded-0 py-2 small border-bottom mb-0">
          Steps you add, rename or remove here also change on the diagram.{' '}
          <strong>Regenerate diagram</strong> tidies the layout and follows this order,
          but keeps the flow as it is if you have added decisions or drawn lines.
        </Alert>
      )}

      {saveState === 'conflict' && (
        <Alert variant="warning" className="m-0 rounded-0 d-flex align-items-center gap-3">
          <div className="flex-grow-1">
            <strong>Someone else saved this blueprint first.</strong>{' '}
            {saveError || 'Your changes were not applied.'} Reloading discards your
            unsaved edits.
          </div>
          <Button variant="warning" size="sm" onClick={() => void reload()}>
            Reload from server
          </Button>
        </Alert>
      )}

      <div className="discovery-layout flex-grow-1">
        <ProcessOutline
          outline={outline}
          onChange={update}
          focusId={focusId}
          onFocus={setFocusId}
          readOnly={readOnly}
        />
        <DiscoveryMap
          outline={outline}
          onChange={update}
          focusId={focusId}
          onFocusChange={setFocusId}
          readOnly={readOnly}
          onOpenLinked={onOpenLinked}
        />
      </div>

      <MermaidPane
        code={generateDiscoveryMermaid(outline.milestones, outline.unassigned)}
        collapsed={mermaidCollapsed}
        onToggle={() => setMermaidCollapsed(!mermaidCollapsed)}
      />
    </div>
  );
}

export default DiscoveryView;
