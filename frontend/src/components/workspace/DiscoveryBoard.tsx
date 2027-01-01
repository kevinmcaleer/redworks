import { useRef } from 'react';
import { Button } from 'react-bootstrap';
import { useDrag } from '../../hooks/useDrag';
import { distinct, type CapturePhase } from '../../utils/capture';
import type { RankedPain } from '../../utils/painPoints';
import DragGhost from './DragGhost';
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

interface DiscoveryBoardProps extends MapViewProps {
  /** Put a step before another, or last in a phase. */
  onMoveStep?: (id: string, phaseId: string, beforeId: string | null) => void;
}

interface DropPlace {
  phaseId: string;
  beforeId: string | null;
}

/** The column under the pointer, and the card a drop would go above. */
function placeAt(board: HTMLElement | null, x: number, y: number): DropPlace | null {
  const columns = [...(board?.querySelectorAll<HTMLElement>('[data-phase]') ?? [])];
  // Between two columns counts as the one to the left.
  const column =
    columns.filter((each) => each.getBoundingClientRect().left <= x).at(-1) ??
    columns[0];
  if (!column) return null;
  const below = [...column.querySelectorAll<HTMLElement>('[data-step]')].find((card) => {
    const { top, height } = card.getBoundingClientRect();
    return y < top + height / 2;
  });
  return { phaseId: column.dataset.phase!, beforeId: below?.dataset.step ?? null };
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
  onMoveStep,
}: DiscoveryBoardProps) {
  const boardRef = useRef<HTMLDivElement>(null);
  const { drag, start } = useDrag<DropPlace>({
    targetAt: (x, y) => placeAt(boardRef.current, x, y),
    onDrop: (id, { phaseId, beforeId }) => onMoveStep?.(id, phaseId, beforeId),
  });
  const target = drag?.target;

  return (
    <div className={`ws-board${drag ? ' is-dragging' : ''}`} ref={boardRef}>
      {phases.map((phase) => {
        const steps = phase.steps.map((entry) => entry.step);
        const roles = distinct(steps.map((step) => step.participant));
        const systems = distinct(steps.flatMap((step) => step.systems ?? []));
        const name = phase.name || 'Unnamed phase';
        return (
          <section
            key={phase.id}
            className="ws-column"
            aria-label={name}
            data-phase={phase.id}
          >
            <h3 title={name}>
              <span>{name}</span>
            </h3>
            {phase.steps.map(({ id, depth, step }) => (
              <button
                key={id}
                type="button"
                className={[
                  'ws-card',
                  onMoveStep && 'is-movable',
                  id === drag?.id && 'is-lifted',
                  id === target?.beforeId && 'is-drop-before',
                  id === selectedId && 'is-selected',
                  highlight && !step.systems?.includes(highlight) && 'is-dimmed',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ marginLeft: `calc(${depth} * var(--rw-space-4))` }}
                data-step={id}
                onPointerDown={onMoveStep && ((event) => start(event, id))}
                onClick={() => onOpenStep(id)}
              >
                {step.label || 'Unnamed step'}
                <StepMarks marks={marksFor(id, step, pains, changes[id])} />
              </button>
            ))}
            {target?.phaseId === phase.id && target.beforeId === null && (
              <div className="ws-drop-end" />
            )}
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
      {drag && (
        <DragGhost x={drag.x} y={drag.y}>
          {phases
            .flatMap((phase) => phase.steps)
            .find((entry) => entry.id === drag.id)?.step.label || 'Unnamed step'}
        </DragGhost>
      )}
    </div>
  );
}

export default DiscoveryBoard;
