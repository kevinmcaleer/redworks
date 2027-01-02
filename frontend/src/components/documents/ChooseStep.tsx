import { useEffect, useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import type { DiscoveryActivity } from '../../services/api';
import { readOutline } from '../../utils/addDocumentToStep';
import { allActivities } from '../../utils/outline';

interface ChooseStepProps {
  processes: { id: string; name: string }[];
  /** Where to start looking: the process of the change nobody approved. */
  initialProcess?: string;
  onChoose: (mapId: string, stepId: string) => Promise<void>;
  onCancel: () => void;
}

/** Pick a step from any process: the process first, then one of its steps. */
function ChooseStep({ processes, initialProcess = '', onChoose, onCancel }: ChooseStepProps) {
  const [mapId, setMapId] = useState(initialProcess);
  const [found, setFound] = useState<{ mapId: string; steps: DiscoveryActivity[] } | null>(
    null,
  );
  const [stepId, setStepId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!mapId) return;
    let cancelled = false;
    readOutline(mapId)
      .then(({ outline }) => {
        if (!cancelled) setFound({ mapId, steps: allActivities(outline) });
      })
      .catch(() => {
        if (!cancelled) setError('Its steps could not load.');
      });
    return () => {
      cancelled = true;
    };
  }, [mapId]);

  const steps = found?.mapId === mapId ? found.steps.filter((step) => step.label.trim()) : null;

  const choose = async () => {
    setBusy(true);
    setError(null);
    try {
      await onChoose(mapId, stepId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That could not be saved');
      setBusy(false);
    }
  };

  return (
    <div className="doc-choose">
      <Form.Select
        size="sm"
        aria-label="Which process?"
        value={mapId}
        onChange={(event) => {
          setMapId(event.target.value);
          setStepId('');
          setError(null);
        }}
      >
        <option value="">Which process?</option>
        {processes.map((process) => (
          <option key={process.id} value={process.id}>
            {process.name}
          </option>
        ))}
      </Form.Select>
      {mapId && !error && (
        <Form.Select
          size="sm"
          aria-label="Which step?"
          disabled={!steps?.length}
          value={stepId}
          onChange={(event) => setStepId(event.target.value)}
        >
          <option value="">
            {steps === null ? 'Loading…' : steps.length ? 'Which step?' : 'It has no steps yet'}
          </option>
          {steps?.map((step) => (
            <option key={step.local_id} value={step.id ?? ''}>
              {step.label}
            </option>
          ))}
        </Form.Select>
      )}
      {error && <span role="alert">{error}</span>}
      <div className="d-flex gap-2">
        <Button size="sm" disabled={!stepId || busy} onClick={() => void choose()}>
          Add
        </Button>
        <Button size="sm" variant="link" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export default ChooseStep;
