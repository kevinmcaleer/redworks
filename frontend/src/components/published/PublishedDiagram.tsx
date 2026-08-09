import { useEffect, useState } from 'react';
import { Alert, Spinner } from 'react-bootstrap';
import { Background, ReactFlow, type Edge, type Node } from '@xyflow/react';
import { mapsApi } from '../../services/api';
import { toFlow } from '../../utils/canvasMapper';
import { nodeTypes } from '../nodes';

/**
 * The published diagram, drawn read-only.
 *
 * The same node renderers and mapper the editor uses, minus every way to
 * change anything: what a viewer sees is what the editor drew, not a
 * different picture of it.
 */
function PublishedDiagram({ mapId }: { mapId: string }) {
  const [flow, setFlow] = useState<{ nodes: Node[]; edges: Edge[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    mapsApi
      .getCanvas(mapId, true)
      .then((canvas) => {
        if (!cancelled) setFlow(toFlow(canvas));
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'The published diagram could not load'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mapId]);

  if (error) {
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
    <div className="published-diagram" style={{ width: '100%', height: '100%' }}>
      <ReactFlow
        nodes={flow.nodes}
        edges={flow.edges}
        nodeTypes={nodeTypes}
        fitView
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        edgesFocusable={false}
        deleteKeyCode={null}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} />
      </ReactFlow>
    </div>
  );
}

export default PublishedDiagram;
