import type { Trigger } from '../../utils/capture';
import { EVENT_SIZE, NAME_WIDTH, type PlacedShape } from '../../utils/swimlaneLayout';
import type { PlacedParty } from '../../utils/outsideParties';
import StepSymbol, { type Mark } from './StepSymbol';
import type { StepKind } from '../../utils/stepKinds';

/**
 * Everything on the process map that is not a step: circles for what happens,
 * diamonds for where the lines part and meet, bars for everybody outside.
 */

const TRIGGER_MARK: Record<Trigger, StepKind | Mark> = {
  fails: 'error',
  late: 'wait',
  message: 'receive',
};

const DIAMOND_MARK: Partial<Record<PlacedShape['kind'], Mark>> = {
  split: 'plus',
  join: 'plus',
  needed: 'x',
  meet: 'x',
  either: 'either',
};

const DIAMOND_SAYS: Partial<Record<PlacedShape['kind'], string>> = {
  split: 'These steps happen at the same time',
  join: 'Carries on when all of them are done',
  meet: 'Carries on whichever way it came',
  either: 'Takes whichever happens first',
};

/** A diamond or circle that the steps imply. Opens the step it comes from. */
export function ImpliedShape({
  shape,
  onOpen,
}: {
  shape: PlacedShape;
  onOpen: (id: string) => void;
}) {
  const { kind, name, size, x, y, trigger, carriesOn, exception } = shape;
  const diamond = DIAMOND_MARK[kind];
  const says = name ?? DIAMOND_SAYS[kind] ?? 'This path ends here';
  return (
    <>
      <button
        type="button"
        className={[
          'ws-shape',
          diamond ? 'is-diamond' : 'is-event',
          `is-${kind}`,
          exception && 'is-exception',
          carriesOn && 'is-dashed',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{ left: x - size / 2, top: y - size / 2, width: size, height: size }}
        title={says}
        aria-label={says}
        onClick={() => onOpen(shape.about)}
      >
        {diamond && <StepSymbol kind={diamond} />}
        {trigger && <StepSymbol kind={TRIGGER_MARK[trigger]} />}
      </button>
      {name && <ShapeName shape={shape} />}
    </>
  );
}

/** Under a diamond or a circle, or beside the line down from a step's edge. */
function ShapeName({ shape: { kind, name, size, x, y, nameY } }: { shape: PlacedShape }) {
  const beside = nameY !== undefined;
  return (
    <span
      className={`ws-shape-name${beside ? ' is-beside' : ''}${kind === 'needed' ? ' is-question' : ''}`}
      style={
        beside
          ? { left: x + 6, top: nameY, maxWidth: NAME_WIDTH - 16 }
          : { left: x - (NAME_WIDTH - 12) / 2, top: y + size / 2 + 3, width: NAME_WIDTH - 12 }
      }
      aria-hidden="true"
    >
      {name}
    </span>
  );
}

/** The circle at either end of the process. */
export function EndEvent({
  side,
  at: { x, y },
  name,
  mark,
  onOpen,
}: {
  side: 'start' | 'end';
  at: { x: number; y: number };
  name: string;
  mark?: StepKind | Mark;
  onOpen?: () => void;
}) {
  const isEnd = side === 'end';
  const label = name || (isEnd ? 'End' : 'Start');
  // A message leaves from under the end, so its name goes above.
  const above = isEnd && mark !== undefined;
  return (
    <>
      <button
        type="button"
        className={`ws-shape is-event is-${side}`}
        style={{
          left: x - EVENT_SIZE / 2,
          top: y - EVENT_SIZE / 2,
          width: EVENT_SIZE,
          height: EVENT_SIZE,
        }}
        aria-label={isEnd ? `How it ends: ${label}` : `What starts it: ${label}`}
        title={isEnd ? 'How does it end?' : 'What starts it?'}
        disabled={!onOpen}
        onClick={onOpen}
      >
        {mark && <StepSymbol kind={mark} />}
      </button>
      <span
        className={`ws-shape-name${above ? ' is-above' : ''}`}
        style={{
          left: x - NAME_WIDTH / 2,
          top: above ? y - EVENT_SIZE / 2 - 4 : y + EVENT_SIZE / 2 + 4,
          width: NAME_WIDTH,
        }}
        aria-hidden="true"
      >
        {label}
      </span>
    </>
  );
}

/** Somebody outside the process, or another process it deals with. */
export function PartyBar({
  party,
  selected,
  onOpen,
}: {
  party: PlacedParty;
  selected: boolean;
  onOpen?: (linkId: string) => void;
}) {
  const { link, name, what, below, x: left, y: top, width, height } = party;
  const look = { className: 'ws-party', style: { left, top, width, height } };
  if (!link || !onOpen) {
    return (
      <div {...look}>
        <strong>{name}</strong>
      </div>
    );
  }
  return (
    <button
      type="button"
      {...look}
      data-link={link}
      aria-pressed={selected}
      aria-label={`${below ? 'Hands over to' : 'Picks up from'} ${name}`}
      onClick={() => onOpen(link)}
    >
      <strong>{name}</strong>
      {what && <span>{what}</span>}
    </button>
  );
}
