import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Spinner } from 'react-bootstrap';
import { Background, ReactFlow, type Node } from '@xyflow/react';
import {
  analyzeApi,
  mapsApi,
  type AnalyzeAttribute,
  type Canvas,
  type ElementDetails,
  type Playback,
} from '../../services/api';
import { toFlow } from '../../utils/canvasMapper';
import { accumulate, expandSubprocesses } from '../../utils/playbackPath';
import { renderMarkdown } from '../../utils/richText';
import { nodeTypes } from '../nodes';

function minutesAsWords(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 60 * 24) return `${(minutes / 60).toFixed(1)} hours`;
  return `${(minutes / (60 * 24)).toFixed(1)} days`;
}

interface PlaybackRunProps {
  mapId: string;
  playback: Playback;
  published: boolean;
  onExit: () => void;
}

/**
 * Running a playback: the authored path, stepped through element by element.
 *
 * The right panel tells the current step's story — its details and
 * documentation — while the numeric properties accumulate along the stepped
 * path, so "what has this cost so far" grows as the walk advances. A
 * subprocess descends into its steps, basic and depth-first.
 */
function PlaybackRun({ mapId, playback, published, onExit }: PlaybackRunProps) {
  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [attributes, setAttributes] = useState<AnalyzeAttribute[]>([]);
  const [at, setAt] = useState(0);
  const [details, setDetails] = useState<ElementDetails | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([mapsApi.getCanvas(mapId, published), analyzeApi.get(mapId, published)])
      .then(([loadedCanvas, analyze]) => {
        if (cancelled) return;
        setCanvas(loadedCanvas);
        setAttributes(analyze.attributes);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'The playback could not load');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mapId, published]);

  const steps = useMemo(() => {
    if (!canvas) return playback.steps;
    const present = new Set(canvas.nodes.map((node) => node.id));
    return expandSubprocesses(
      playback.steps.filter((step) => present.has(step)),
      canvas.nodes
    );
  }, [canvas, playback.steps]);

  const currentId = steps[at] ?? null;
  const stepped = steps.slice(0, at + 1);

  useEffect(() => {
    if (!currentId) return;
    let cancelled = false;
    mapsApi
      .getDetails(mapId, 'node', currentId, published)
      .then((loaded) => {
        if (!cancelled) setDetails(loaded);
      })
      .catch(() => {
        if (!cancelled) setDetails(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mapId, currentId, published]);

  const totals = useMemo(() => accumulate(stepped, attributes), [stepped, attributes]);

  const flow = useMemo(() => {
    if (!canvas) return null;
    const mapped = toFlow(canvas);
    const pathSet = new Set(steps);
    const walked = new Set(stepped);
    const nodes: Node[] = mapped.nodes.map((node) => {
      if (node.id === currentId) {
        return {
          ...node,
          style: { ...node.style, outline: '3px solid var(--rw-color-focus)', outlineOffset: 2 },
        };
      }
      if (walked.has(node.id)) {
        return {
          ...node,
          style: { ...node.style, outline: '2px solid var(--rw-color-focus-soft)', outlineOffset: 2 },
        };
      }
      if (!pathSet.has(node.id)) {
        return { ...node, style: { ...node.style, opacity: 0.35 } };
      }
      return node;
    });
    return { ...mapped, nodes };
  }, [canvas, steps, stepped, currentId]);

  if (error) {
    return (
      <Alert variant="light" className="border m-4">
        {error}{' '}
        <Button variant="link" size="sm" onClick={onExit}>
          Back to the diagram
        </Button>
      </Alert>
    );
  }

  if (!flow) {
    return (
      <div className="text-center py-5 w-100" role="status">
        <Spinner animation="border" />
      </div>
    );
  }

  return (
    <div className="playback-run d-flex flex-column w-100 h-100">
      <div className="playback-run-bar d-flex align-items-center gap-3 px-3 py-2 border-bottom">
        <strong>{playback.name}</strong>
        {playback.description && (
          <span className="text-muted small">{playback.description}</span>
        )}
        <div className="ms-auto d-flex align-items-center gap-2">
          <Button
            size="sm"
            variant="outline-secondary"
            disabled={at === 0}
            onClick={() => setAt((current) => Math.max(0, current - 1))}
          >
            ← Back
          </Button>
          <span className="text-muted small text-nowrap" data-testid="playback-position">
            Step {steps.length ? at + 1 : 0} of {steps.length}
          </span>
          <Button
            size="sm"
            variant="outline-secondary"
            disabled={at >= steps.length - 1}
            onClick={() => setAt((current) => Math.min(steps.length - 1, current + 1))}
          >
            Forward →
          </Button>
          <Button size="sm" variant="outline-secondary" onClick={onExit}>
            Exit
          </Button>
        </div>
      </div>

      <div className="d-flex flex-grow-1" style={{ minHeight: 0 }}>
        <div className="flex-grow-1">
          <ReactFlow
            nodes={flow.nodes}
            edges={flow.edges}
            nodeTypes={nodeTypes}
            fitView
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            deleteKeyCode={null}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} />
          </ReactFlow>
        </div>

        <aside className="playback-run-panel border-start p-3 overflow-auto">
          {details ? (
            <>
              <h5>{details.name}</h5>
              {Object.keys(details.properties).length > 0 && (
                <dl className="doc-properties">
                  {Object.entries(details.properties).map(([key, value]) => (
                    <div className="doc-property" key={key}>
                      <dt>{key.replace(/_/g, ' ')}</dt>
                      <dd>{Array.isArray(value) ? value.join(', ') : String(value)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {details.documentation && (
                <div
                  className="doc-prose"
                  // Safe: renderMarkdown escapes before adding its own tags.
                  dangerouslySetInnerHTML={{
                    __html: renderMarkdown(details.documentation),
                  }}
                />
              )}
            </>
          ) : (
            <p className="text-muted small">Nothing documented on this step.</p>
          )}

          <h6 className="text-muted text-uppercase small mt-3">So far</h6>
          {totals.length === 0 && (
            <p className="text-muted small mb-0">
              Nothing numeric accumulated yet.
            </p>
          )}
          <ul className="list-unstyled" data-testid="playback-totals">
            {totals.map((total) => (
              <li key={total.key} className="d-flex justify-content-between">
                <span>{total.label}</span>
                <Badge bg="light" text="dark">
                  {total.value_type === 'duration'
                    ? minutesAsWords(total.total)
                    : Math.round(total.total * 100) / 100}
                </Badge>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}

export default PlaybackRun;
