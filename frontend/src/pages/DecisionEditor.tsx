import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Spinner } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { Background, ReactFlow, type Edge, type Node } from '@xyflow/react';
import {
  decisionsApi,
  mapsApi,
  type Canvas,
  type CanvasSaveNode,
} from '../services/api';
import { layoutDecisionTree } from '../utils/decisionLayout';
// Not `crypto.randomUUID`: that does not exist on insecure origins, and an
// editor that throws when opened over plain HTTP is a poor trade.
import { newLocalId } from '../utils/outline';
import { nodeTypes } from '../components/nodes';
import DetailsDialog from '../components/details/DetailsDialog';
import DecisionTableEditor from '../components/decisions/DecisionTableEditor';

/**
 * The decision editor: a root decision, its sub-decisions, and the data
 * inputs they consider, in a top-down dependency diagram.
 *
 * Everything persists through the ordinary canvas contract — decisions are
 * nodes, dependencies are edges — which is what buys snapshots, publishing,
 * comments and search without a second infrastructure.
 */
function DecisionEditor({ mapId }: { mapId: string }) {
  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailsOf, setDetailsOf] = useState<string | null>(null);
  const [tableOf, setTableOf] = useState<string | null>(null);
  const [usedBy, setUsedBy] = useState<
    { map_id: string; map_name: string; node_label: string | null }[]
  >([]);

  const load = useCallback(
    () =>
      mapsApi
        .getCanvas(mapId)
        .then(setCanvas)
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'The decision could not load');
        }),
    [mapId]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    decisionsApi
      .usedBy(mapId)
      .then(setUsedBy)
      .catch(() => undefined);
  }, [mapId]);

  const decisions = useMemo(
    () =>
      (canvas?.nodes ?? []).filter(
        (node) => node.kind === 'decision' && node.subtype === 'decision'
      ),
    [canvas]
  );

  /** Returns whether it saved, so a caller can skip the work that follows. */
  const save = async (
    nodes: CanvasSaveNode[],
    edges: { local_id: string; source_local_id: string; target_local_id: string }[]
  ): Promise<boolean> => {
    if (!canvas) return false;
    setError(null);
    try {
      await mapsApi.saveCanvas(mapId, {
        version: canvas.version,
        swimlanes: [],
        milestones: [],
        nodes,
        edges,
      });
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That could not be saved');
      await load();
      return false;
    }
  };

  const currentPayload = () => {
    const nodes: CanvasSaveNode[] = (canvas?.nodes ?? []).map((node) => ({
      local_id: node.id,
      kind: node.kind,
      subtype: node.subtype,
      label: node.label,
      color: node.color,
      position_x: node.position_x,
      position_y: node.position_y,
      order_index: node.order_index,
    }));
    const edges = (canvas?.edges ?? []).map((edge) => ({
      local_id: edge.id,
      source_local_id: edge.source_node_id,
      target_local_id: edge.target_node_id,
    }));
    return { nodes, edges };
  };

  const addElement = async (subtype: 'decision' | 'input') => {
    const { nodes, edges } = currentPayload();
    const target =
      selectedId && decisions.some((node) => node.id === selectedId)
        ? selectedId
        : decisions[0]?.id;

    const localId = newLocalId();
    nodes.push({
      local_id: localId,
      kind: 'decision',
      subtype,
      label: subtype === 'decision' ? 'New decision' : 'New data input',
      position_x: 0,
      position_y: 0,
    });
    if (target) {
      edges.push({
        local_id: newLocalId('new-edge'),
        source_local_id: localId,
        target_local_id: target,
      });
    }
    // Only tidy up if the element actually landed; laying out after a failed
    // save fires a second doomed request and buries the first error.
    if (await save(nodes, edges)) await autoLayout();
  };

  const addRoot = async () => {
    const { nodes, edges } = currentPayload();
    nodes.push({
      local_id: newLocalId(),
      kind: 'decision',
      subtype: 'decision',
      label: 'Root decision',
      position_x: 300,
      position_y: 40,
    });
    await save(nodes, edges);
  };

  const autoLayout = async () => {
    // Errors are caught here rather than left to the caller: both callers
    // invoke this with `void`, so a rejection would be an unhandled one and
    // the failure would reach the user as nothing happening at all.
    setError(null);
    try {
      const fresh = await mapsApi.getCanvas(mapId);
      const placed = new Map(
        layoutDecisionTree(fresh.nodes, fresh.edges).map((entry) => [entry.id, entry])
      );
      const nodes: CanvasSaveNode[] = fresh.nodes.map((node) => ({
        local_id: node.id,
        kind: node.kind,
        subtype: node.subtype,
        label: node.label,
        color: node.color,
        position_x: placed.get(node.id)?.x ?? node.position_x,
        position_y: placed.get(node.id)?.y ?? node.position_y,
        order_index: node.order_index,
      }));
      const edges = fresh.edges.map((edge) => ({
        local_id: edge.id,
        source_local_id: edge.source_node_id,
        target_local_id: edge.target_node_id,
      }));
      setCanvas(fresh);
      await mapsApi.saveCanvas(mapId, {
        version: fresh.version,
        swimlanes: [],
        milestones: [],
        nodes,
        edges,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The layout could not be applied');
    }
  };

  const flow = useMemo(() => {
    if (!canvas) return null;
    const nodes: Node[] = canvas.nodes.map((node) => ({
      id: node.id,
      type: `${node.kind}/${node.subtype}`,
      position: { x: node.position_x, y: node.position_y },
      data: { label: node.label ?? '', color: node.color },
      selected: node.id === selectedId,
    }));
    const edges: Edge[] = canvas.edges.map((edge) => ({
      id: edge.id,
      source: edge.source_node_id,
      target: edge.target_node_id,
      type: 'smoothstep',
    }));
    return { nodes, edges };
  }, [canvas, selectedId]);

  if (error && !canvas) {
    return (
      <Alert variant="danger" className="m-4">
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

  const selectedIsDecision = decisions.some((node) => node.id === selectedId);

  return (
    <div className="decision-editor d-flex flex-column w-100 h-100">
      <div className="d-flex align-items-center gap-2 px-3 py-2 border-bottom">
        {decisions.length === 0 ? (
          <Button size="sm" onClick={() => void addRoot()}>
            Add root decision
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              variant="outline-primary"
              onClick={() => void addElement('decision')}
            >
              Add sub-decision
            </Button>
            <Button
              size="sm"
              variant="outline-secondary"
              onClick={() => void addElement('input')}
            >
              Add data input
            </Button>
          </>
        )}
        <Button size="sm" variant="outline-secondary" onClick={() => void autoLayout()}>
          Auto-layout
        </Button>
        {selectedId && (
          <>
            <Button
              size="sm"
              variant="outline-secondary"
              onClick={() => setDetailsOf(selectedId)}
            >
              Details
            </Button>
            {selectedIsDecision && (
              <Button
                size="sm"
                variant="outline-secondary"
                onClick={() => setTableOf(selectedId)}
              >
                Decision table…
              </Button>
            )}
          </>
        )}
        {error && <span className="text-danger small">{error}</span>}
        {usedBy.length > 0 && (
          <span className="ms-auto small text-muted">
            Made by:{' '}
            {usedBy.map((task, index) => (
              <span key={`${task.map_id}-${index}`}>
                {index > 0 && ', '}
                <Link to={`/maps/${task.map_id}`}>
                  {task.node_label || task.map_name}
                </Link>
              </span>
            ))}
          </span>
        )}
      </div>

      {decisions.length === 0 && (
        <Alert variant="light" className="border m-3">
          A decision artifact starts with its root decision — the question the
          whole diagram answers. Sub-decisions and data inputs hang beneath it.
        </Alert>
      )}

      <div className="flex-grow-1">
        <ReactFlow
          nodes={flow.nodes}
          edges={flow.edges}
          nodeTypes={nodeTypes}
          fitView
          nodesConnectable={false}
          deleteKeyCode={null}
          onNodeClick={(_, node) => setSelectedId(node.id)}
          onNodeDoubleClick={(_, node) => setDetailsOf(node.id)}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} />
        </ReactFlow>
      </div>

      {detailsOf && (
        <DetailsDialog
          mapId={mapId}
          targetKind="node"
          targetId={detailsOf}
          onClose={() => setDetailsOf(null)}
          onSaved={() => void load()}
        />
      )}
      {tableOf && canvas && (
        <DecisionTableEditor
          mapId={mapId}
          nodeId={tableOf}
          nodeLabel={
            canvas.nodes.find((node) => node.id === tableOf)?.label ?? 'Decision'
          }
          inputs={canvas.nodes
            .filter(
              (node) =>
                node.kind === 'decision' &&
                node.subtype === 'input' &&
                canvas.edges.some(
                  (edge) =>
                    edge.source_node_id === node.id &&
                    edge.target_node_id === tableOf
                )
            )
            .map((node) => ({ id: node.id, label: node.label ?? 'Input' }))}
          onClose={() => setTableOf(null)}
        />
      )}
      <Badge bg="secondary" className="decision-editor-badge">
        Decision artifact
      </Badge>
    </div>
  );
}

export default DecisionEditor;
