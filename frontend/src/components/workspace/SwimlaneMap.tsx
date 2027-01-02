import { useMemo, useRef } from 'react';
import { OUTLINE_FIELD } from '../../hooks/useUndoKeys';
import { useDrag } from '../../hooks/useDrag';
import {
  HEADER_HEIGHT,
  LANE_NAMES_WIDTH,
  layoutSwimlanes,
  sizeOf,
  SYSTEMS_WIDTH,
  WAIT_NAME_HEIGHT,
  type LinkedProcess,
  type PlacedStep,
} from '../../utils/swimlaneLayout';
import type { MapViewProps } from './DiscoveryBoard';
import type { CaptureStep } from '../../utils/capture';
import { UNASSIGNED } from '../../utils/outline';
import { kindName, kindOf } from '../../utils/stepKinds';
import type { Procedure } from '../../services/api';
import type { CapturePhase } from '../../utils/capture';
import { repeatOf, symbolOf } from '../../utils/stepMarks';
import DragGhost from './DragGhost';
import { EndEvent, ImpliedShape, PartyBar } from './MapShapes';
import MapDocument from './MapDocument';
import { marksFor, type MarkedChange } from './marks';
import StepMarks from './StepMarks';
import StepSymbol from './StepSymbol';

const SMALLEST = 0.6;
const LARGEST = 1.15;

interface SwimlaneMapProps extends MapViewProps {
  /** Shrink or grow the map to this width; null draws it at its own size. */
  fitWidth: number | null;
  /** Lanes as they were dragged, top first. */
  laneOrder?: string[];
  /** Put a lane before another, or last. Every lane is named, in order. */
  onMoveLane?: (lanes: string[], lane: string, before: string | null) => void;
  /** Absent when the map is only being read. */
  phaseEditing?: PhaseEditing;
  /** What starts the process, and what its two ends are called. */
  ends?: Pick<Procedure, 'start_kind' | 'start_name' | 'end_name' | 'start_party'>;
  /** The processes it picks up from and hands over to. */
  incoming?: LinkedProcess[];
  outgoing?: LinkedProcess[];
  /** The link being looked at. */
  selectedLink?: string | null;
  onOpenLink?: (linkId: string) => void;
  onOpenEnd?: (side: 'start' | 'end') => void;
  showSystems?: boolean;
  showDocuments?: boolean;
}

/** What an editor can do to the phases along the top. */
export interface PhaseEditing {
  onRename: (id: string, name: string) => void;
  onAddAfter: (id: string) => void;
  /** Go from a phase's name to its first step. */
  onEnter: (id: string) => void;
}

const NO_ROLE = 'Who does this?';

/** The lane a drop would go above; null for below them all. */
function laneAt(names: HTMLElement | null, y: number): { before: string | null } {
  const below = [...(names?.querySelectorAll<HTMLElement>('[data-lane]') ?? [])].find(
    (lane) => {
      const { top, height } = lane.getBoundingClientRect();
      return y < top + height / 2;
    }
  );
  return { before: below?.dataset.lane ?? null };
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
  laneOrder,
  onMoveLane,
  phaseEditing,
  ends = {},
  incoming,
  outgoing,
  selectedLink = null,
  onOpenLink,
  onOpenEnd,
  showSystems = true,
  showDocuments = false,
}: SwimlaneMapProps) {
  const { start_kind: startKind, start_party: startParty } = ends;
  const layout = useMemo(
    () =>
      layoutSwimlanes(onlyShown(phases, showSystems, showDocuments), {
        laneOrder,
        startParty: startKind === 'message' ? startParty : '',
        startsByClock: startKind === 'timer',
        incoming,
        outgoing,
      }),
    [phases, laneOrder, startKind, startParty, incoming, outgoing, showSystems, showDocuments]
  );
  const startMark =
    startKind === 'timer'
      ? 'wait'
      : startKind === 'message' || incoming?.length
        ? 'receive'
        : undefined;
  const namesRef = useRef<HTMLDivElement>(null);
  const lanes = layout.lanes.map((lane) => lane.role ?? '');
  const { drag, start } = useDrag<{ before: string | null }>({
    targetAt: (_, y) => laneAt(namesRef.current, y),
    onDrop: (lane, { before }) => onMoveLane?.(lanes, lane, before),
  });
  const dropY =
    drag?.target &&
    (layout.lanes.find((lane) => (lane.role ?? '') === drag.target?.before)?.y ??
      layout.height);

  /** Alt and an arrow moves a lane, as it does a step in the table. */
  const handleLaneKey = (event: React.KeyboardEvent, index: number) => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!event.altKey || !by) return;
    event.preventDefault();
    if (index + by < 0) return;
    onMoveLane?.(lanes, lanes[index], lanes[by < 0 ? index - 1 : index + 2] ?? null);
  };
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
    <div className={`ws-map${drag ? ' is-dragging' : ''}`} style={{ zoom }}>
      <div
        className="ws-lane-names"
        style={{ width: LANE_NAMES_WIDTH }}
        ref={namesRef}
      >
        <div className="ws-lane-head" style={{ height: layout.top }}>
          Role
        </div>
        {layout.lanes.map((lane, index) => {
          const name = lane.role ?? '';
          const look = {
            className: [
              'ws-lane-name',
              !lane.role && 'is-missing',
              onMoveLane && 'is-movable',
              name === drag?.id && 'is-lifted',
            ]
              .filter(Boolean)
              .join(' '),
            style: { height: lane.height },
          };
          return onMoveLane ? (
            <button
              key={name}
              type="button"
              {...look}
              data-lane={name}
              title="Drag to move this lane, or press Alt and an arrow key"
              onPointerDown={(event) => start(event, name)}
              onKeyDown={(event) => handleLaneKey(event, index)}
            >
              {lane.role ?? NO_ROLE}
            </button>
          ) : (
            <div key={name} {...look}>
              {lane.role ?? NO_ROLE}
            </div>
          );
        })}
        {dropY != null && <div className="ws-drop-lane" style={{ top: dropY }} />}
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
        {layout.phases
          .filter((_, index) => index % 2)
          .map(({ id, x, width }) => (
            <div
              key={id}
              className="ws-stage-tint"
              style={{
                left: x,
                width,
                top: layout.top,
                height: layout.bottom - layout.top,
              }}
            />
          ))}
        {layout.phases.map((phase) => (
          <div
            key={phase.id}
            className="ws-stage-line"
            style={{ left: phase.x, width: phase.width }}
          >
            {phaseEditing && phase.id !== UNASSIGNED ? (
              <PhaseHead
                id={phase.id}
                name={phases.find((each) => each.id === phase.id)?.name ?? ''}
                editing={phaseEditing}
              />
            ) : (
              <span style={{ height: HEADER_HEIGHT, lineHeight: `${HEADER_HEIGHT}px` }}>
                {phase.name}
              </span>
            )}
          </div>
        ))}
        <svg
          width={layout.width}
          height={layout.height}
          role="img"
          aria-label="Lines joining the steps in order"
        >
          <path className="ws-line is-exception" d={layout.exceptions.lines} />
          <path className="ws-arrow is-exception" d={layout.exceptions.arrows} />
          <path className="ws-line" d={layout.happy.lines} />
          <path className="ws-arrow" d={layout.happy.arrows} />
          <path className="ws-association" d={layout.associations.lines} />
          <path className="ws-association-head" d={layout.associations.arrows} />
          <path className="ws-message" d={layout.messages.lines} />
          <path className="ws-message-end" d={layout.messages.tails} />
          <path className="ws-message-end" d={layout.messages.arrows} />
        </svg>
        {layout.parties.map((party) => (
          <PartyBar
            key={party.id}
            party={party}
            selected={party.link === selectedLink}
            onOpen={onOpenLink}
          />
        ))}
        {layout.steps.length > 0 && (
          <>
            <EndEvent
              side="start"
              at={layout.start}
              name={ends.start_name ?? ''}
              mark={startMark}
              onOpen={onOpenEnd && (() => onOpenEnd('start'))}
            />
            <EndEvent
              side="end"
              at={layout.end}
              name={ends.end_name ?? ''}
              mark={outgoing?.length ? 'message' : undefined}
              onOpen={onOpenEnd && (() => onOpenEnd('end'))}
            />
          </>
        )}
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
              showSystems={showSystems}
              hasDocuments={showDocuments && Boolean(entry.step.documents?.length)}
            />
          );
        })}
        {layout.documents.map((document) => (
          <MapDocument
            key={document.key}
            document={document}
            stepName={entries.get(document.step)!.step.label}
            onOpen={onOpenStep}
          />
        ))}
        {layout.shapes.map((shape) => (
          <ImpliedShape key={shape.id} shape={shape} onOpen={onOpenStep} />
        ))}
        {dropY != null && <div className="ws-drop-lane" style={{ top: dropY }} />}
        {drag && (
          <DragGhost x={drag.x} y={drag.y}>
            {drag.id || NO_ROLE}
          </DragGhost>
        )}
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

/** The steps without what has been switched off, which then takes no room. */
const onlyShown = (
  phases: CapturePhase[],
  systems: boolean,
  documents: boolean
): CapturePhase[] =>
  phases.map((phase) => ({
    ...phase,
    steps: phase.steps.map((entry) => ({
      ...entry,
      step: {
        ...entry.step,
        systems: systems ? entry.step.systems : [],
        documents: documents ? entry.step.documents : [],
      },
    })),
  }));

/** A phase's name, and the "+" at its far edge that puts another after it. */
function PhaseHead({
  id,
  name,
  editing,
}: {
  id: string;
  name: string;
  editing: PhaseEditing;
}) {
  return (
    <div className="ws-phase-head" style={{ height: HEADER_HEIGHT }}>
      <input
        {...OUTLINE_FIELD}
        data-focus={`map-phase-${id}`}
        aria-label="Phase name on the map"
        placeholder="Name this phase"
        title={name}
        value={name}
        maxLength={255}
        onChange={(event) => editing.onRename(id, event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          editing.onEnter(id);
        }}
      />
      <button
        type="button"
        className="ws-add-phase"
        aria-label={`Add a phase after ${name || 'this one'}`}
        title="Add a phase here"
        onClick={() => editing.onAddAfter(id)}
      >
        <span aria-hidden="true">+</span>
      </button>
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
  showSystems,
  hasDocuments,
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
  showSystems: boolean;
  /** Whether lines to its documents leave from the left of its top edge. */
  hasDocuments: boolean;
}) {
  const { width, height } = sizeOf(placed);
  const kind = kindOf(step);
  const symbol = symbolOf(step);
  const repeats = repeatOf(step);
  const left = placed.x - width / 2;
  const top = placed.y - height / 2;
  const isNarrow = placed.systemsWidth < SYSTEMS_WIDTH;
  const dimmed = highlight !== null && !step.systems?.includes(highlight);

  return (
    <div className={dimmed ? 'is-dimmed' : undefined}>
      <button
        type="button"
        data-step={id}
        className={[
          'ws-node',
          placed.decision && 'is-decision',
          placed.wait && 'is-wait',
          placed.exception && 'is-exception',
          kind === 'check' && 'is-check',
          (step.linked_map_id || repeats) && 'has-below',
          selected && 'is-selected',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{ left, top, width, height }}
        title={kind === 'normal' ? undefined : kindName(step)}
        onClick={() => onOpen(id)}
      >
        {symbol && <StepSymbol kind={symbol} />}
        {kind === 'check' && <StepSymbol kind="tick" />}
        <span>{step.label || 'Unnamed step'}</span>
        {repeats && (
          <span className="ws-node-repeat" title={repeats.says}>
            <StepSymbol kind={repeats.mark} />
          </span>
        )}
        {step.linked_map_id && (
          <span className="ws-node-below" title="Has a map below">
            +
          </span>
        )}
      </button>
      <div
        className="ws-node-marks"
        style={
          // A decision's name is above it, so what hurts goes underneath.
          placed.decision
            ? { left: placed.x + 30, top: placed.y + 14 }
            : { left: left + (hasDocuments ? 24 : 6), top: top - 11 }
        }
      >
        <StepMarks marks={marksFor(id, step, pains, change)} />
      </div>
      <div
        className={`ws-node-systems${isNarrow ? ' is-narrow' : ''}`}
        style={{
          left: isNarrow ? left : placed.x - SYSTEMS_WIDTH / 2,
          top: top + height + 4 + (placed.wait ? WAIT_NAME_HEIGHT : 0),
          width: placed.systemsWidth,
        }}
      >
        {(showSystems ? (step.systems ?? []) : []).map((system) => (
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
          style={{ left: left + width - 9, top: top - 17 }}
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
