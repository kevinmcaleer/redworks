import { useMemo } from 'react';
import {
  DECISION_HEIGHT,
  DECISION_WIDTH,
  HEADER_HEIGHT,
  LANE_NAMES_WIDTH,
  layoutSwimlanes,
  STEP_HEIGHT,
  STEP_WIDTH,
  SYSTEMS_WIDTH,
  type PlacedStep,
} from '../../utils/swimlaneLayout';
import type { MapViewProps } from './DiscoveryBoard';
import type { CaptureStep } from '../../utils/capture';
import { marksFor, type MarkedChange } from './marks';
import StepMarks from './StepMarks';

const SMALLEST = 0.6;
const LARGEST = 1.15;

interface SwimlaneMapProps extends MapViewProps {
  /** Shrink or grow the map to this width; null draws it at its own size. */
  fitWidth: number | null;
}

/** How it happens: every step in the lane of whoever does it. */
function SwimlaneMap({
  phases,
  pains,
  changes = {},
  selectedId,
  highlight,
  onHighlight,
  onOpenStep,
  onAddAfter,
  fitWidth,
}: SwimlaneMapProps) {
  const layout = useMemo(() => layoutSwimlanes(phases), [phases]);
  const entries = new Map(
    phases.flatMap((phase) => phase.steps).map((entry) => [entry.id, entry])
  );
  const zoom = fitWidth
    ? Math.max(
        SMALLEST,
        Math.min(LARGEST, (fitWidth - 6) / (layout.width + LANE_NAMES_WIDTH))
      )
    : 1;

  return (
    <div className="ws-map" style={{ zoom }}>
      <div className="ws-lane-names" style={{ width: LANE_NAMES_WIDTH }}>
        <div className="ws-lane-head" style={{ height: HEADER_HEIGHT }}>
          Role
        </div>
        {layout.lanes.map((lane) => (
          <div
            key={lane.role ?? ''}
            className={`ws-lane-name${lane.role ? '' : ' is-missing'}`}
            style={{ height: lane.height }}
          >
            {lane.role ?? 'Who does this?'}
          </div>
        ))}
      </div>
      <div className="ws-flow" style={{ width: layout.width, height: layout.height }}>
        <div className="ws-band" style={{ top: 0, height: HEADER_HEIGHT }} />
        {layout.lanes.map((lane) => (
          <div
            key={lane.role ?? ''}
            className="ws-band"
            style={{ top: lane.y, height: lane.height }}
          />
        ))}
        {layout.phases.map((phase) => (
          <div
            key={phase.id}
            className="ws-stage-line"
            style={{ left: phase.x, width: phase.width }}
          >
            <span style={{ height: HEADER_HEIGHT, lineHeight: `${HEADER_HEIGHT}px` }}>
              {phase.name}
            </span>
          </div>
        ))}
        <svg
          width={layout.width}
          height={layout.height}
          role="img"
          aria-label="Lines joining the steps in order"
        >
          <path className="ws-line" d={layout.lines} />
          <path className="ws-arrow" d={layout.arrows} />
          <circle className="ws-start" cx={layout.start.x} cy={layout.start.y} r={12} />
          <circle className="ws-end" cx={layout.end.x} cy={layout.end.y} r={12} />
        </svg>
        {layout.steps.map((placed) => {
          const entry = entries.get(placed.id)!;
          return (
            <MapStep
              key={placed.id}
              placed={placed}
              entry={entry}
              pains={pains}
              change={changes[placed.id]}
              selected={placed.id === selectedId}
              highlight={highlight}
              onHighlight={onHighlight}
              onOpen={onOpenStep}
              onAddAfter={onAddAfter}
            />
          );
        })}
        {layout.labels.map((label) => (
          <span
            key={`${label.x}-${label.y}`}
            className="ws-route"
            style={{ left: label.x, top: label.y }}
          >
            {label.text}
          </span>
        ))}
      </div>
    </div>
  );
}

function MapStep({
  placed,
  entry: { id, step },
  pains,
  change,
  selected,
  highlight,
  onHighlight,
  onOpen,
  onAddAfter,
}: {
  placed: PlacedStep;
  entry: CaptureStep;
  pains: RankedPains;
  change?: MarkedChange;
  selected: boolean;
  highlight: string | null;
  onHighlight: (system: string) => void;
  onOpen: (id: string) => void;
  onAddAfter?: (id: string) => void;
}) {
  const width = placed.decision ? DECISION_WIDTH : STEP_WIDTH;
  const height = placed.decision ? DECISION_HEIGHT : STEP_HEIGHT;
  const left = placed.x - width / 2;
  const top = placed.y - height / 2;
  const dimmed = highlight !== null && !step.systems?.includes(highlight);

  return (
    <div className={dimmed ? 'is-dimmed' : undefined}>
      <button
        type="button"
        data-step={id}
        className={`ws-node${placed.decision ? ' is-decision' : ''}${selected ? ' is-selected' : ''}`}
        style={{ left, top, width, height }}
        onClick={() => onOpen(id)}
      >
        <span>{step.label || 'Unnamed step'}</span>
      </button>
      <div className="ws-node-marks" style={{ left: left + 6, top: top - 11 }}>
        <StepMarks marks={marksFor(id, step, pains, change)} />
      </div>
      <div
        className="ws-node-systems"
        style={{
          left: placed.x - SYSTEMS_WIDTH / 2,
          top: top + height + 4,
          width: SYSTEMS_WIDTH,
        }}
      >
        {(step.systems ?? []).map((system) => (
          <button
            key={system}
            type="button"
            aria-pressed={system === highlight}
            title={system}
            onClick={() => onHighlight(system)}
          >
            {system}
          </button>
        ))}
      </div>
      {selected && onAddAfter && (
        <button
          type="button"
          className="ws-add-after"
          style={{ left: left + width + 5, top: placed.y - 13 }}
          aria-label="Add a step after this one"
          title="Add a step after this one"
          onClick={() => onAddAfter(id)}
        >
          +
        </button>
      )}
    </div>
  );
}

type RankedPains = MapViewProps['pains'];

export default SwimlaneMap;
