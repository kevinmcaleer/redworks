import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Spinner } from 'react-bootstrap';
import { mapsApi } from '../../services/api';
import { savesSettled } from '../../utils/pendingSaves';

/** Draw the diagram from the captured steps, unless there already is one. */
async function drawIfNeeded(mapId: string): Promise<void> {
  // The step typed just before opening the diagram belongs on it.
  await savesSettled(mapId);
  const map = await mapsApi.get(mapId);
  if (map.diagram_generated_at) return;

  // Anything already joined up was laid out by hand, so it is left alone.
  const canvas = await mapsApi.getCanvas(mapId);
  if (canvas.nodes.length > 0 && canvas.edges.length === 0) {
    await mapsApi.createDiagram(mapId);
  }
}

/** Anything that works on the diagram, held back until there is one. */
function DiagramGate({
  mapId,
  canEdit,
  children,
}: {
  mapId: string;
  canEdit: boolean;
  children: ReactNode;
}) {
  const [ready, setReady] = useState(!canEdit);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canEdit) return;
    let cancelled = false;
    drawIfNeeded(mapId)
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'The diagram could not be drawn');
      });
    return () => {
      cancelled = true;
    };
  }, [mapId, canEdit]);

  if (error) {
    return (
      <div className="p-4">
        <Alert variant="danger">{error}</Alert>
      </div>
    );
  }
  if (!ready) {
    return (
      <div className="text-center py-5" role="status">
        <Spinner animation="border" />
        <p className="text-muted mt-2">Drawing the diagram…</p>
      </div>
    );
  }
  return children;
}

export default DiagramGate;
