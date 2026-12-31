import { Button } from 'react-bootstrap';
import { distinct, type CapturePhase } from '../../utils/capture';
import type { RankedPain } from '../../utils/painPoints';
import { marksFor, type MarkedChange } from './marks';
import StepMarks from './StepMarks';

export interface MapViewProps {
  phases: CapturePhase[];
  pains: RankedPain[];
  /** On a future state, the steps that differ from the current one. */
  changes?: Record<string, MarkedChange>;
  selectedId: string | null;
  highlight: string | null;
  onHighlight: (system: string) => void;
  onOpenStep: (id: string) => void;
  /** Absent when the map is only being read. */
  onAddStep?: (phaseId: string) => void;
  onAddAfter?: (id: string) => void;
}

/** What happens in each phase, with who and which systems summed up below. */
function DiscoveryBoard({
  phases,
  pains,
  changes = {},
  selectedId,
  highlight,
  onHighlight,
  onOpenStep,
  onAddStep,
}: MapViewProps) {
  return (
    <div className="ws-board">
      {phases.map((phase) => {
        const steps = phase.steps.map((entry) => entry.step);
        const roles = distinct(steps.map((step) => step.participant));
        const systems = distinct(steps.flatMap((step) => step.systems ?? []));
        const name = phase.name || 'Unnamed phase';
        return (
          <section key={phase.id} className="ws-column" aria-label={name}>
            <h3>{name}</h3>
            {phase.steps.map(({ id, depth, step }) => (
              <button
                key={id}
                type="button"
                className={[
                  'ws-card',
                  id === selectedId && 'is-selected',
                  highlight && !step.systems?.includes(highlight) && 'is-dimmed',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ marginLeft: `calc(${depth} * var(--rw-space-4))` }}
                onClick={() => onOpenStep(id)}
              >
                {step.label || 'Unnamed step'}
                <StepMarks marks={marksFor(id, step, pains, changes[id])} />
              </button>
            ))}
            {onAddStep && (
              <Button variant="link" size="sm" onClick={() => onAddStep(phase.id)}>
                + Step
              </Button>
            )}
            <dl className="ws-rollup">
              <dt>Who</dt>
              <dd>{roles.join(', ') || 'Not set yet'}</dd>
              <dt>Systems</dt>
              <dd className="d-flex flex-wrap gap-1">
                {systems.map((system) => (
                  <button
                    key={system}
                    type="button"
                    className="ws-chip"
                    aria-pressed={system === highlight}
                    onClick={() => onHighlight(system)}
                  >
                    {system}
                  </button>
                ))}
                {systems.length === 0 && 'None yet'}
              </dd>
            </dl>
          </section>
        );
      })}
    </div>
  );
}

export default DiscoveryBoard;
