import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Form, Spinner } from 'react-bootstrap';
import { Background, ReactFlow, type Node } from '@xyflow/react';
import { mapsApi, playbacksApi, type Canvas, type Playback } from '../../services/api';
import { toFlow } from '../../utils/canvasMapper';
import { extendPath, inferPath, prunePath, switchBranch } from '../../utils/playbackPath';
import { nodeTypes } from '../nodes';

interface PlaybackAuthorProps {
  mapId: string;
  /** Null authors a new playback; a playback edits it. */
  playback: Playback | null;
  onClose: () => void;
}

/**
 * Authoring a playback, on the diagram itself.
 *
 * Click connected elements to walk the path out; click a start then
 * shift-click an end to infer the most direct route; Ctrl/Cmd-click a stepped
 * activity to prune it, or a gateway's other branch to switch the story that
 * way — the downstream path re-infers. The rules live in
 * `utils/playbackPath.ts`, where they are tested without a canvas.
 */
function PlaybackAuthor({ mapId, playback, onClose }: PlaybackAuthorProps) {
  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [name, setName] = useState(playback?.name ?? '');
  const [description, setDescription] = useState(playback?.description ?? '');
  const [steps, setSteps] = useState<string[]>(playback?.steps ?? []);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    mapsApi
      .getCanvas(mapId)
      .then((loaded) => {
        if (!cancelled) setCanvas(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'The diagram could not load');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mapId]);

  const flow = useMemo(() => {
    if (!canvas) return null;
    const mapped = toFlow(canvas);
    const stepped = new Set(steps);
    const order = new Map(steps.map((step, index) => [step, index]));
    const nodes: Node[] = mapped.nodes.map((node) => {
      if (!stepped.has(node.id)) {
        return steps.length
          ? { ...node, data: { ...node.data }, style: { ...node.style, opacity: 0.45 } }
          : node;
      }
      return {
        ...node,
        style: { ...node.style, outline: '3px solid var(--rw-color-focus)', outlineOffset: 2 },
        data: {
          ...node.data,
          analyzeDisplay: `step ${(order.get(node.id) ?? 0) + 1}`,
        },
      };
    });
    return { ...mapped, nodes };
  }, [canvas, steps]);

  const handleNodeClick = (event: React.MouseEvent, node: Node) => {
    if (!canvas) return;
    setNotice(null);

    if (event.ctrlKey || event.metaKey) {
      if (steps.includes(node.id)) {
        setSteps(prunePath(steps, node.id));
        return;
      }
      // Ctrl-click on an unstepped element: try it as the other branch of a
      // stepped gateway feeding it.
      const feeder = canvas.edges.find(
        (edge) => edge.target_node_id === node.id && steps.includes(edge.source_node_id)
      );
      if (feeder) {
        const switched = switchBranch(steps, feeder.source_node_id, node.id, canvas.edges);
        if (switched) {
          setSteps(switched);
          return;
        }
      }
      setNotice('No stepped gateway leads there.');
      return;
    }

    if (event.shiftKey && steps.length > 0) {
      const inferred = inferPath(canvas.edges, steps[0], node.id);
      if (inferred) {
        setSteps(inferred);
      } else {
        setNotice('No route from the start to there, following the flow.');
      }
      return;
    }

    const extended = extendPath(steps, node.id, canvas.edges);
    if (extended) {
      setSteps(extended);
    } else if (!steps.includes(node.id)) {
      setNotice('Not connected to the end of the path. Shift-click to infer a route.');
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      if (playback) {
        await playbacksApi.update(mapId, playback.id, {
          name: name.trim() || playback.name,
          description: description.trim() || null,
          steps,
        });
      } else {
        await playbacksApi.create(mapId, {
          name: name.trim() || 'Untitled playback',
          description: description.trim() || null,
          steps,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The playback could not be saved');
      setSaving(false);
    }
  };

  if (error && !canvas) {
    return (
      <Alert variant="light" className="border m-4">
        {error}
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
    <div className="playback-author d-flex flex-column w-100 h-100">
      <div className="playback-author-bar d-flex align-items-center gap-2 px-3 py-2 border-bottom">
        <Form.Control
          size="sm"
          style={{ maxWidth: 220 }}
          placeholder="Name this playback"
          aria-label="Playback name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Form.Control
          size="sm"
          placeholder="The story it tells (optional)"
          aria-label="Playback description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
        <span className="text-muted small text-nowrap">{steps.length} steps</span>
        <Button
          variant="outline-secondary"
          size="sm"
          onClick={() => setSteps([])}
          disabled={steps.length === 0}
        >
          Clear path
        </Button>
        <Button size="sm" onClick={() => void save()} disabled={saving}>
          Save
        </Button>
        <Button variant="outline-secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </div>
      {(notice || error) && (
        <Alert variant="warning" className="m-2 mb-0 py-1 px-2 small">
          {notice ?? error}
        </Alert>
      )}
      <p className="text-muted small px-3 py-1 mb-0">
        Click connected elements to walk the path. Shift-click an end to infer
        the route. Ctrl/Cmd-click prunes a step or switches a gateway branch.
      </p>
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
          onNodeClick={handleNodeClick}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} />
        </ReactFlow>
      </div>
    </div>
  );
}

export default PlaybackAuthor;
