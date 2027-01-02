import type { DiscoveryActivity } from '../services/api';
import { bpmnFlow, END, START, type FlowLine, type Implied } from './bpmnFlow';
import {
  isDecision,
  isException,
  saidOf,
  waitsForArrival,
  type CapturePhase,
  type CaptureStep,
} from './capture';
import { sideBySide } from './flowPaths';
import { boxAt, routeBetween, type Box, type Path } from './lineRouting';
import {
  placeParties,
  POOL_ROW,
  type Meeting,
  type PlacedParty,
} from './outsideParties';
import {
  documentsHeight,
  stackDocuments,
  type DocumentStack,
  type PlacedDocument,
} from './mapDocuments';
import { kindOf } from './stepKinds';

/**
 * Where everything goes on the process map.
 *
 * One lane per role, in the order they are first mentioned unless somebody has
 * dragged them into another, and one column per step, which steps at the same
 * time share. The happy path runs along the top of each lane, and exceptions to
 * it sit on a row below. The map is a drawing of the capture table and nothing
 * else, so the same table always draws the same map.
 */

export const LANE_NAMES_WIDTH = 112;
export const HEADER_HEIGHT = 36;
export const STEP_WIDTH = 132;
export const STEP_HEIGHT = 54;
/** A decision is a diamond and a wait is a circle, each named beside it. */
export const DECISION_SIZE = 48;
export const WAIT_SIZE = 36;
export const WAIT_NAME_HEIGHT = 28;
const WAIT_NAME_WIDTH = 104;
export const SYSTEMS_WIDTH = 150;
export const EVENT_SIZE = 34;
/** How big each shape the steps imply is drawn. */
export const IMPLIED_SIZE: Record<Implied['kind'], number> = {
  split: 36,
  join: 36,
  meet: 28,
  needed: 42,
  either: 36,
  instead: 34,
  edge: 28,
  done: 26,
};
/** How wide the words under a diamond or a circle may be. */
export const NAME_WIDTH = 100;

const FIRST_COLUMN = 104;
const GUTTER = 36;
const LANE_HEIGHT = 136;
/** The middle of a step, measured from the top of its lane. */
const STEP_LINE = 52;
/** What a decision's name needs above it, past the room a step has. */
const DECISION_HEADROOM = 26;
/** The room a decision's name takes, between it and its documents. */
const DECISION_NAME = 34;
/** From one row of a lane to the next. */
const ROW_DROP = 104;
const CHIP_HEIGHT = 21;
const CHIP_PADDING = 18;
const CHIP_LETTER = 6.2;
const START_X = 50;
/** The question under an optional step's diamond, over two lines. */
const QUESTION_HEIGHT = 30;
/** The space a diamond takes beside a step: with words under it, or without. */
const ASKING = 104;
const SLOT = 46;

export interface PlacedStep {
  id: string;
  decision: boolean;
  exception: boolean;
  wait: boolean;
  /** The centre of the shape. */
  x: number;
  y: number;
  /** How much of its width, from the left, its systems have to themselves. */
  systemsWidth: number;
}

export interface PlacedShape extends Implied {
  x: number;
  y: number;
  size: number;
  exception: boolean;
  /** Where its name starts, for one beside its line rather than centred. */
  nameY?: number;
}

export interface Lane {
  /** Null for the lane of steps nobody has been named for. */
  role: string | null;
  y: number;
  height: number;
  /** The middle of its exception steps, which share a line with no others. */
  exceptionY: number;
}

export interface LinePaths {
  /** SVG path data: the lines, and the heads on them. */
  lines: string;
  arrows: string;
}

export interface MessagePaths extends LinePaths {
  /** The small circle a message starts from. */
  tails: string;
}

export interface SwimlaneLayout {
  width: number;
  height: number;
  /** Where the lanes start, under the phases and anybody outside, and end. */
  top: number;
  bottom: number;
  lanes: Lane[];
  phases: { id: string; name: string; x: number; width: number }[];
  steps: PlacedStep[];
  shapes: PlacedShape[];
  happy: LinePaths;
  exceptions: LinePaths;
  messages: MessagePaths;
  documents: PlacedDocument[];
  /** Between steps and documents: dotted, with open heads. */
  associations: LinePaths;
  labels: { x: number; y: number; text: string }[];
  parties: PlacedParty[];
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/** Another process this one hands over to, or picks up from. */
export interface LinkedProcess {
  id: string;
  name: string;
  what?: string | null;
}

export interface SwimlaneOptions {
  laneOrder?: string[];
  /** Who outside sends what starts the process, if anybody. */
  startParty?: string;
  /** A clock starts it, so a message cannot arrive there. */
  startsByClock?: boolean;
  incoming?: LinkedProcess[];
  outgoing?: LinkedProcess[];
}

const NOTHING_DRAWN = { lines: '', arrows: '' };

/** How many rows a step's system chips wrap onto. */
function chipRows(systems: string[], width = SYSTEMS_WIDTH): number {
  let rows = systems.length ? 1 : 0;
  let used = 0;
  for (const name of systems) {
    const chip = Math.min(width, CHIP_PADDING + name.length * CHIP_LETTER);
    if (used > 0 && used + chip > width) {
      rows += 1;
      used = 0;
    }
    used += chip;
  }
  return rows;
}

const roleOf = (participant: string | null | undefined) => participant?.trim() || null;

interface Cell {
  entry: CaptureStep;
  row: number;
  exception: boolean;
}

export function layoutSwimlanes(
  phases: CapturePhase[],
  {
    laneOrder = [],
    startParty = '',
    startsByClock = false,
    incoming = [],
    outgoing = [],
  }: SwimlaneOptions = {}
): SwimlaneLayout {
  // A step inside another is detail of it; the map runs through the top level.
  const columns = phases.map((phase) => ({
    ...phase,
    steps: phase.steps.filter((entry) => entry.depth === 0),
  }));
  const entries = columns.flatMap((phase) => phase.steps);
  const flow = entries.length
    ? bpmnFlow(entries, topLevelOf(phases))
    : { lines: [], shapes: [] };
  const cells = rowsOf(entries, flow.shapes);

  // Everybody outside is placed once the columns are, but takes room above.
  const across = placeColumns(columns, flow.shapes);
  const meetings = meetingsOf(entries, { startParty, startsByClock, incoming, outgoing });
  const met = placeParties(
    meetings,
    (id) => (id === START ? START_X : id === END ? across.end : across.middles.get(id)!),
    across.end + NAME_WIDTH / 2 + 10
  );
  const top = HEADER_HEIGHT + met.rowsAbove * POOL_ROW;
  const lanes = placeLanes(cells, laneOrder, top, flow.shapes);
  const laneOf = (role: string | null) => lanes.find((lane) => lane.role === role)!;

  const steps = cells.map(({ entry: { id, step }, exception, row }): PlacedStep => {
    const lane = laneOf(roleOf(step.participant));
    return {
      id,
      decision: isDecision(step),
      wait: kindOf(step) === 'wait',
      exception,
      x: across.middles.get(id)!,
      y: exception ? lane.exceptionY : lane.line + row * lane.drop,
      systemsWidth: systemsWidth(id, flow.shapes),
    };
  });

  const last = lanes[lanes.length - 1];
  const happySteps = steps.filter((step) => !step.exception);
  const onTheWay = happySteps.length > 0 ? happySteps : steps;
  const start = { x: START_X, y: onTheWay[0]?.y ?? 0 };
  const end = { x: across.end, y: firstRow(onTheWay, lanes) };
  const shapes = placeShapes(flow, steps, lanes, across);
  const lanesEnd = last ? last.y + last.height : top;

  const stacks = steps.flatMap((placed) => stackFor(placed, entries));
  const drawing = new Drawing(entries, steps, shapes, lanes, start, end, stacks);
  flow.lines.forEach((line) => drawing.add(line));

  return {
    width: Math.max(across.end + NAME_WIDTH / 2 + 10, met.width),
    height: lanesEnd + met.rowsBelow * POOL_ROW,
    top,
    bottom: lanesEnd,
    lanes: lanes.map(({ role, y, height, exceptionY }) => ({
      role,
      y,
      height,
      exceptionY,
    })),
    phases: across.phases,
    steps,
    shapes,
    happy: drawing.happy,
    exceptions: drawing.exceptions,
    messages: met.draw((id) => drawing.boxes.get(id)!, { top, bottom: lanesEnd }),
    documents: stacks.flatMap((stack) => stack.documents),
    associations: {
      lines: stacks.map((stack) => stack.lines).join(''),
      arrows: stacks.map((stack) => stack.arrows).join(''),
    },
    labels: drawing.labels,
    parties: met.parties(lanesEnd),
    start,
    end,
  };
}

/** The documents above a step, if it has any. */
function stackFor(placed: PlacedStep, entries: CaptureStep[]): DocumentStack[] {
  const documents = entries.find(({ id }) => id === placed.id)?.step.documents ?? [];
  if (!documents.length) return [];
  const host = {
    ...placed,
    ...sizeOf(placed),
    small: placed.decision || placed.wait,
    nameHeight: placed.decision ? DECISION_NAME - DECISION_SIZE / 2 + STEP_HEIGHT / 2 : 0,
  };
  return [stackDocuments(host, documents, STEP_WIDTH)];
}

/** The line of the lane that the last step is in, whatever row it is on. */
function firstRow(happy: PlacedStep[], lanes: RoomyLane[]): number {
  const y = happy[happy.length - 1]?.y ?? 0;
  const lane = lanes.find((each) => y > each.y && y < each.y + each.height);
  return lane?.line ?? y;
}

/** Which step on the map stands for each step: itself, or the one it is inside. */
function topLevelOf(phases: CapturePhase[]): Map<string, string> {
  const drawnAs = new Map<string, string>();
  let top = '';
  for (const { id, depth } of phases.flatMap((phase) => phase.steps)) {
    if (depth === 0) top = id;
    drawnAs.set(id, top);
  }
  return drawnAs;
}

// ------------------------------------------------------------------- columns

interface Columns {
  middles: Map<string, number>;
  end: number;
  phases: SwimlaneLayout['phases'];
}

/** How much room the diamonds ahead of a step take, nearest first. */
function roomBefore(id: string, shapes: Implied[]): number {
  const has = (kind: Implied['kind']) =>
    shapes.some((shape) => shape.kind === kind && shape.beside === id);
  return (has('either') ? SLOT : 0) + (has('needed') ? ASKING : 0);
}

function placeColumns(columns: CapturePhase[], shapes: Implied[]): Columns {
  const entries = columns.flatMap((phase) => phase.steps);
  const runOf = new Map(
    sideBySide(entries).flatMap((run) => run.map(({ id }) => [id, run] as const))
  );
  const middles = new Map<string, number>();
  const phases: Columns['phases'] = [];
  let x = FIRST_COLUMN;
  for (const phase of columns) {
    if (phase.steps.length === 0) continue;
    const from = phases.length === 0 ? 0 : x;
    for (const { id } of phase.steps) {
      if (middles.has(id)) continue;
      // Steps at the same time share a column, as far as they share a phase.
      const run = runOf.get(id) ?? [];
      const sharing = run.filter((other) => phase.steps.includes(other));
      const together = sharing.length ? sharing.map((other) => other.id) : [id];
      const beside = shapes.filter((shape) => together.includes(shape.beside));
      const has = (kind: string) => beside.some((shape) => shape.id.startsWith(kind));
      x += has('split') ? SLOT : 0;
      x += has('meet:split') ? SLOT : 0;
      x += Math.max(...together.map((each) => roomBefore(each, shapes)));
      together.forEach((each) => middles.set(each, x + GUTTER / 2 + STEP_WIDTH / 2));
      x += GUTTER + STEP_WIDTH;
      x += has('join') ? SLOT : 0;
      x += has('meet:join') ? SLOT : 0;
      x += has('done') ? SLOT : 0;
    }
    phases.push({
      id: phase.id,
      name: phase.name.trim() || 'Unnamed phase',
      x: from,
      width: x - from,
    });
  }
  return { middles, phases, end: x + NAME_WIDTH / 2 };
}

// --------------------------------------------------------------------- lanes

interface RoomyLane extends Lane {
  /** The middle of its first row, and how far down each next one is. */
  line: number;
  drop: number;
}

/** Steps at the same time, in the same lane and column, go under each other. */
function rowsOf(entries: CaptureStep[], shapes: Implied[]): Cell[] {
  const first = new Map(
    sideBySide(entries).flatMap((run) => run.map(({ id }) => [id, run[0].id] as const))
  );
  const taken = new Map<string, number>();
  return entries.map((entry) => {
    const exception = isException(entry.step);
    const cell = `${first.get(entry.id) ?? entry.id} ${roleOf(entry.step.participant)}`;
    const row = taken.get(cell) ?? 0;
    if (!exception) taken.set(cell, row + 1);
    return { entry, exception, row: shapes.length ? row : 0 };
  });
}

function systemsWidth(id: string, shapes: Implied[]): number {
  const events = shapes.filter(({ kind, beside }) => kind === 'edge' && beside === id);
  // Beside the events on its bottom edge, which have a line going down.
  return events.length
    ? Math.max(46, STEP_WIDTH - events.length * (IMPLIED_SIZE.edge + 8) - 6)
    : SYSTEMS_WIDTH;
}

/** The room taken by system chips past the first row. */
function extraRows(cells: Cell[], shapes: Implied[]): number {
  const rows = cells.map(({ entry: { id, step } }) =>
    chipRows(step.systems ?? [], systemsWidth(id, shapes))
  );
  return Math.max(0, Math.max(0, ...rows) - 1) * CHIP_HEIGHT;
}

/** The room taken above a row by the documents of the steps along it. */
function roomForDocuments(cells: Cell[]): number {
  return Math.max(
    0,
    ...cells.map(({ entry: { step } }) => {
      const height = documentsHeight(step.documents ?? []);
      return height && height + (isDecision(step) ? DECISION_NAME : 0);
    })
  );
}

function placeLanes(
  cells: Cell[],
  laneOrder: string[],
  top: number,
  shapes: Implied[]
): RoomyLane[] {
  const roleIn = ({ entry }: Cell) => roleOf(entry.step.participant);
  const roles = [...new Set(cells.map(roleIn))];
  // Roles nobody has placed follow those somebody has. The lane of unanswered
  // questions goes last unless it was moved, however early they came up.
  const placeOf = (role: string | null) => {
    const at = laneOrder.indexOf(role ?? '');
    if (at >= 0) return at;
    return laneOrder.length + Number(role === null);
  };
  roles.sort((a, b) => placeOf(a) - placeOf(b));

  let y = top;
  return roles.map((role) => {
    const inLane = cells.filter((cell) => roleIn(cell) === role);
    const aside = inLane.filter(({ exception }) => exception);
    const main = inLane.filter(({ exception }) => !exception);
    // What a wait might hear instead goes under it, as an exception would.
    const hears = shapes.some(
      ({ kind, beside }) =>
        kind === 'instead' && main.some(({ entry }) => entry.id === beside)
    );
    const rows = Math.max(1, ...main.map(({ row }) => row + 1));
    // A lane with nothing but exceptions has no happy path to keep clear of.
    const below = (aside.length > 0 || hears) && main.length > 0;
    const first = main.length ? main.filter(({ row }) => row === 0) : aside;
    const lower = main.length ? [...main.filter(({ row }) => row > 0), ...aside] : [];
    const drop = ROW_DROP + extraRows(main, shapes) + roomForDocuments(lower);
    const hasDecision = inLane.some(({ entry }) => isDecision(entry.step));
    const headroom = (hasDecision ? DECISION_HEADROOM : 0) + roomForDocuments(first);
    const line = y + STEP_LINE + headroom;
    const down = (rows - 1 + Number(below)) * drop;
    const height =
      LANE_HEIGHT + headroom + down + extraRows(below ? aside : inLane, shapes);
    const exceptionY = main.length ? line + rows * drop : line;
    const lane = { role, y, height, exceptionY, line, drop };
    y += height;
    return lane;
  });
}

// -------------------------------------------------------------------- shapes

export function sizeOf(step: PlacedStep): { width: number; height: number } {
  if (step.decision) return { width: DECISION_SIZE, height: DECISION_SIZE };
  if (step.wait) return { width: WAIT_SIZE, height: WAIT_SIZE };
  return { width: STEP_WIDTH, height: STEP_HEIGHT };
}

const boxOf = (step: PlacedStep): Box => {
  const { width, height } = sizeOf(step);
  return boxAt(step.x, step.y, width, height);
};

function placeShapes(
  { shapes }: { shapes: Implied[]; lines: FlowLine[] },
  steps: PlacedStep[],
  lanes: RoomyLane[],
  across: Columns
): PlacedShape[] {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const edgeOf = (id: string) => across.middles.get(id)! - STEP_WIDTH / 2;
  const has = (kind: string, beside: string) =>
    shapes.some((shape) => shape.kind === kind && shape.beside === beside);
  const mates = (split: Implied) =>
    steps.filter(({ id }) => across.middles.get(id) === across.middles.get(split.beside));

  return shapes.map((shape) => {
    const step = byId.get(shape.beside)!;
    const size = IMPLIED_SIZE[shape.kind];
    const left = edgeOf(step.id);
    const right = left + STEP_WIDTH;
    const at = (x: number, y = step.y, exception = step.exception): PlacedShape => ({
      ...shape,
      x,
      y,
      size,
      exception,
    });
    switch (shape.kind) {
      case 'either':
        return at(left - SLOT / 2 + 2);
      case 'needed':
        return at(left - (has('either', step.id) ? SLOT : 0) - ASKING / 2);
      case 'split':
        return at(
          left - Math.max(...mates(shape).map(({ id }) => roomBefore(id, shapes))) - SLOT / 2 - 10
        );
      case 'join': {
        const first = byId.get(shape.about)!;
        const ways = shapes.some(({ id }) => id.startsWith('meet:join'));
        return at(right + SLOT / 2 + 14 + (ways ? SLOT : 0), first.y);
      }
      case 'meet':
        return shape.id.startsWith('meet:split')
          ? at(
              left -
                Math.max(...mates(shape).map(({ id }) => roomBefore(id, shapes))) -
                SLOT * 1.5 -
                10
            )
          : at(right + SLOT / 2 + 12);
      case 'edge': {
        const y = step.y + STEP_HEIGHT / 2;
        // A line going up has to turn first, and the name goes under the turn.
        const goesUp = byId.get(shape.about)!.y <= y;
        return {
          ...at(right - 22 - shape.place! * (size + 8), y, true),
          nameY: y + size / 2 + (goesUp ? 18 : 2),
        };
      }
      case 'instead': {
        const lane = lanes.find(({ y, height }) => step.y > y && step.y < y + height)!;
        return at(step.x + shape.place! * (size + 30), lane.exceptionY, true);
      }
      case 'done':
        return at(right + SLOT / 2 + 4, step.y, true);
    }
  });
}

// --------------------------------------------------------------------- lines

function meetingsOf(
  entries: CaptureStep[],
  { startParty, startsByClock, incoming, outgoing }: Required<Omit<SwimlaneOptions, 'laneOrder'>>
): Meeting[] {
  const arrives = startsByClock ? null : START;
  return [
    ...outgoing.map((link): Meeting => ({
      party: link.name,
      link: link.id,
      what: link.what,
      near: END,
      at: END,
      incoming: false,
    })),
    ...incoming.map((link): Meeting => ({
      party: link.name,
      link: link.id,
      what: link.what,
      near: START,
      at: arrives,
      incoming: true,
    })),
    ...(startParty.trim() && !startsByClock
      ? [{ party: startParty.trim(), near: START, at: START, incoming: true }]
      : []),
    ...entries.flatMap(({ id, step }): Meeting[] => {
      const party = saidOf(step, 'external_participant');
      const kind = kindOf(step);
      const hears = kind === 'wait' && waitsForArrival(step);
      if (!party || !(hears || kind === 'message')) return [];
      return [{ party, near: id, at: id, incoming: hears }];
    }),
  ];
}

/** Turns what leads to what into lines, keeping them clear of everything else. */
class Drawing {
  happy: LinePaths = { ...NOTHING_DRAWN };
  exceptions: LinePaths = { ...NOTHING_DRAWN };
  labels: SwimlaneLayout['labels'] = [];
  boxes = new Map<string, Box>();

  private kinds = new Map<string, Implied['kind'] | 'decision' | 'wait' | 'step'>();
  private words: Box[] = [];
  private stacks: DocumentStack[];
  private feet: Box[];
  private drawn: { from: string; to: string; path: Path }[] = [];

  constructor(
    entries: CaptureStep[],
    steps: PlacedStep[],
    shapes: PlacedShape[],
    lanes: Lane[],
    start: { x: number; y: number },
    end: { x: number; y: number },
    stacks: DocumentStack[]
  ) {
    this.stacks = stacks;
    const byId = new Map(entries.map(({ id, step }) => [id, step]));
    for (const step of steps) {
      this.boxes.set(step.id, boxOf(step));
      this.kinds.set(step.id, step.decision ? 'decision' : step.wait ? 'wait' : 'step');
      this.words.push(...wordsBeside(step, byId.get(step.id)!));
    }
    for (const shape of shapes) {
      this.boxes.set(shape.id, boxAt(shape.x, shape.y, shape.size));
      this.kinds.set(shape.id, shape.kind);
      if (shape.kind === 'needed') {
        this.words.push(
          boxAt(shape.x, shape.y + shape.size / 2 + 16, NAME_WIDTH - 12, 24)
        );
      }
      if (shape.kind === 'edge') {
        const top = shape.nameY!;
        const left = shape.x + 6;
        this.words.push({ left, right: left + NAME_WIDTH - 16, top, bottom: top + 16 });
      }
    }
    this.boxes.set(START, boxAt(start.x, start.y, EVENT_SIZE));
    this.boxes.set(END, boxAt(end.x, end.y, EVENT_SIZE));
    // The foot of each lane, where lines that go round are out of the way.
    this.feet = lanes.map(({ y, height }) => ({
      left: 0,
      right: 0,
      top: y + height - 2,
      bottom: y + height - 2,
    }));
  }

  add(line: FlowLine): void {
    const { from, to, label, exception, aside } = line;
    const [source, target] = [this.boxes.get(from)!, this.boxes.get(to)!];
    const kind = this.kinds.get(from);
    const fromBelow = kind === 'edge';
    const around = [...this.boxes]
      .filter(([id, box]) => id !== from && id !== to && !(fromBelow && meets(box, source)))
      .map(([, box]) => box)
      .concat(this.stacks.map((stack) => stack.box));
    const path = routeBetween(source, target, {
      around,
      words: [...this.words, ...this.feet],
      drawn: this.drawn
        .filter((other) => other.to !== to && other.from !== from)
        .map((other) => other.path),
      fromBelow,
      turnsOff: aside && (kind === 'decision' || kind === 'needed'),
      turn:
        kind === 'wait'
          ? { after: middleOf(source) + STEP_WIDTH / 2, before: target.left }
          : undefined,
    });
    this.drawn.push({ from, to, path });
    this.draw(path, exception);
    if (label) this.label(path, label, kind === 'needed' ? QUESTION_HEIGHT : 0);
  }

  /** `clear` is the height of any words under where the line starts. */
  private label(path: Path, text: string, clear: number): void {
    const [[x, y], [nextX, nextY]] = path;
    const at =
      y === nextY
        ? { x: x + 3, y: y - 19 }
        : { x: nextX + 5, y: nextY > y ? y + 2 + clear : y - 20 };
    this.labels.push({ ...at, text });
  }

  private draw(path: Path, exception: boolean): void {
    const paths = exception ? this.exceptions : this.happy;
    const [x, y] = path[path.length - 1];
    const [first, ...rest] = path;
    const points = rest.map(([px, py], index) =>
      index === rest.length - 1 ? `L${px - 6} ${py}` : `L${px} ${py}`
    );
    paths.lines += `M${first[0]} ${first[1]}${points.join('')}`;
    paths.arrows += `M${x} ${y}l-8 -4.5v9z`;
  }
}

const middleOf = ({ left, right }: Box) => (left + right) / 2;

const meets = (one: Box, other: Box) =>
  one.left < other.right &&
  other.left < one.right &&
  one.top < other.bottom &&
  other.top < one.bottom;

/** The words beside a step, which lines should not run through. */
function wordsBeside(placed: PlacedStep, step: DiscoveryActivity): Box[] {
  const { height } = sizeOf(placed);
  const found: Box[] = [];
  let foot = placed.y + height / 2 + 4;
  if (placed.decision) {
    found.push(boxAt(placed.x, placed.y - height / 2 - 18, STEP_WIDTH - 20, 30));
  }
  if (placed.exception && !placed.decision) {
    // The tag on its top edge.
    found.push(boxAt(placed.x, placed.y - height / 2 - 6, STEP_WIDTH, 12));
  }
  if (placed.wait) {
    found.push(boxAt(placed.x, foot + 14, WAIT_NAME_WIDTH, 26));
    foot += WAIT_NAME_HEIGHT;
  }
  const rows = chipRows(step.systems ?? [], placed.systemsWidth);
  if (rows) {
    const left = placed.x - STEP_WIDTH / 2;
    const width = Math.min(STEP_WIDTH, placed.systemsWidth);
    found.push({
      left,
      right: left + width,
      top: foot,
      bottom: foot + rows * CHIP_HEIGHT - 4,
    });
  }
  return found;
}
