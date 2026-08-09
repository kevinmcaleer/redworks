import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Form } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { decisionsApi, mapsApi } from '../../services/api';

interface DecisionsTabProps {
  mapId: string;
  nodeId: string;
  readOnly?: boolean;
}

/**
 * The Decisions tab of a Decision task: which decision artifacts this step
 * makes. Linked artifacts navigate to their diagrams; the artifacts list the
 * tasks back — governance runs both directions.
 */
function DecisionsTab({ mapId, nodeId, readOnly = false }: DecisionsTabProps) {
  const [links, setLinks] = useState<{ map_id: string; name: string }[]>([]);
  const [available, setAvailable] = useState<{ id: string; name: string }[]>([]);
  const [picked, setPicked] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      Promise.all([decisionsApi.taskLinks(mapId, nodeId), mapsApi.list()])
        .then(([linked, maps]) => {
          setLinks(linked);
          setAvailable(
            maps
              .filter((map) => map.artifact_type === 'decision')
              .map((map) => ({ id: map.id, name: map.name }))
          );
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Decisions could not load');
        }),
    [mapId, nodeId]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const change = async (decisionMapIds: string[]) => {
    setError(null);
    try {
      setLinks(await decisionsApi.setTaskLinks(mapId, nodeId, decisionMapIds));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That could not be linked');
    }
  };

  const linkedIds = new Set(links.map((link) => link.map_id));

  return (
    <div>
      {error && (
        <Alert variant="danger" dismissible onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      <p className="text-muted small">
        The decisions this task makes. The linked artifacts know their tasks
        too — navigation runs both ways.
      </p>

      {links.length === 0 && (
        <p className="text-muted small">No decisions linked yet.</p>
      )}
      <ul className="list-unstyled">
        {links.map((link) => (
          <li key={link.map_id} className="d-flex align-items-center py-1">
            <Link to={`/maps/${link.map_id}`}>{link.name}</Link>
            {!readOnly && (
              <Button
                variant="link"
                size="sm"
                className="text-danger ms-auto"
                aria-label={`Unlink ${link.name}`}
                onClick={() =>
                  void change(
                    links
                      .filter((entry) => entry.map_id !== link.map_id)
                      .map((entry) => entry.map_id)
                  )
                }
              >
                Unlink
              </Button>
            )}
          </li>
        ))}
      </ul>

      {!readOnly && (
        <div className="d-flex gap-2">
          <Form.Select
            size="sm"
            aria-label="Link a decision"
            value={picked}
            onChange={(event) => setPicked(event.target.value)}
          >
            <option value="">Link a decision…</option>
            {available
              .filter((decision) => !linkedIds.has(decision.id))
              .map((decision) => (
                <option key={decision.id} value={decision.id}>
                  {decision.name}
                </option>
              ))}
          </Form.Select>
          <Button
            size="sm"
            disabled={!picked}
            onClick={() => {
              const wanted = picked;
              setPicked('');
              void change([...linkedIds, wanted]);
            }}
          >
            Link
          </Button>
        </div>
      )}
    </div>
  );
}

export default DecisionsTab;
