import type { DiscoveryActivity } from '../services/api';
import { isDecision, isException, type CapturePhase } from './capture';
import { routesThrough, type Route } from './flowPaths';
import { kindOf } from './stepKinds';

/**
 * Where everything goes on the process map.
 *
 * One column per step and one lane per role, both in the order they are first
 * mentioned unless somebody has dragged the lanes into another. The happy path
 * runs along the top of each lane, and exceptions to it sit on a row below. The
 * map is a drawing of the capture table and nothing else, so the same table
 * always draws the same map and there is nothing to regenerate.
 */

export const LANE_NAMES_WIDTH = 112;
export const HEADER_HEIGHT = 36;
export const STEP_WIDTH = 132;
export const STEP_HEIGHT = 54;
export const DECISION_WIDTH = 140;
export const DECISION_HEIGHT = 72;
/** A wait is a circle, as BPMN draws it, with its name underneath. */
export const WAIT_SIZE = 36;
export const WAIT_NAME_HEIGHT = 28;
export const SYSTEMS_WIDTH = 150;

const COLUMN = 168;
const FIRST_COLUMN = 64;
const LANE_HEIGHT = 136;
/** The middle of a step, measured from the top of its lane. */
const STEP_LINE = 52;
/** How far below the happy path a lane's exceptions sit. */
const EXCEPTION_DROP = 104;
/** From the edge of a step to the middle of the space beside it. */
const GAP = 14;
const CHIP_HEIGHT = 21;
const CHIP_PADDING = 18;
const CHIP_LETTER = 6.2;
const EVENT_RADIUS = 12;
const START_X = 26;

export interface PlacedStep {
  id: string;
  decision: boolean;
  exception: boolean;
  wait: boolean;
  /** The centre of the shape. */
  x: number;
  y: number;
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

export interface SwimlaneLayout {
  width: number;
  height: number;
  lanes: Lane[];
  phases: { id: string; name: string; x: number; width: number }[];
  steps: PlacedStep[];
  happy: LinePaths;
  exceptions: LinePaths;
  /** The middles of the small diamonds where a step that is no decision parts. */
  gateways: { x: number; y: number }[];
  labels: { x: number; y: number; text: 'Yes' | 'No' }[];
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/** How many rows a step's system chips wrap onto. */
function chipRows(systems: string[]): number {
  let rows = systems.length ? 1 : 0;
  let used = 0;
  for (const name of systems) {
    const width = Math.min(SYSTEMS_WIDTH, CHIP_PADDING + name.length * CHIP_LETTER);
    if (used > 0 && used + width > SYSTEMS_WIDTH) {
      rows += 1;
      used = 0;
    }
    used += width;
  }
  return rows;
}

/** The room taken by system chips past the first row. */
function extraRows(steps: DiscoveryActivity[]): number {
  const rows = Math.max(0, ...steps.map((step) => chipRows(step.systems ?? [])));
  return Math.max(0, rows - 1) * CHIP_HEIGHT;
}

const roleOf = (participant: string | null | undefined) => participant?.trim() || null;

export function layoutSwimlanes(
  phases: CapturePhase[],
  laneOrder: string[] = []
): SwimlaneLayout {
  // A step inside another is detail of it; the map runs through the top level.
  const columns = phases.map((phase) => ({
    ...phase,
    steps: phase.steps.filter((entry) => entry.depth === 0),
  }));
  const entries = columns.flatMap((phase) => phase.steps);

  const lanes = placeLanes(entries.map(({ step }) => step), laneOrder);
  const laneOf = (role: string | null) => lanes.find((lane) => lane.role === role)!;

  const steps = entries.map(({ id, step }, index): PlacedStep => {
    const lane = laneOf(roleOf(step.participant));
    const exception = isException(step);
    return {
      id,
      decision: isDecision(step),
      wait: kindOf(step) === 'wait',
      exception,
      x: FIRST_COLUMN + index * COLUMN + COLUMN / 2,
      y: exception ? lane.exceptionY : lane.y + STEP_LINE,
    };
  });

  const last = lanes[lanes.length - 1];
  const happySteps = steps.filter((step) => !step.exception);
  const onTheWay = happySteps.length > 0 ? happySteps : steps;
  const start = { x: START_X, y: onTheWay[0]?.y ?? 0 };
  const end = {
    x: FIRST_COLUMN + entries.length * COLUMN + 34,
    y: onTheWay[onTheWay.length - 1]?.y ?? 0,
  };

  const routes = entries.length ? routesThrough(entries, topLevelOf(phases)) : [];
  const drawing = new Drawing(steps, lanes, start, end);
  routes.forEach((route) => drawing.add(route));

  return {
    width: end.x + 30,
    height: last ? last.y + last.height : HEADER_HEIGHT,
    lanes,
    phases: placePhases(columns),
    steps,
    happy: drawing.happy,
    exceptions: drawing.exceptions,
    gateways: drawing.gateways(routes),
    labels: drawing.labels,
    start,
    end,
  };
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

function placeLanes(
  steps: DiscoveryActivity[],
  laneOrder: string[]
): Lane[] {
  const roles = [...new Set(steps.map((step) => roleOf(step.participant)))];
  // Roles nobody has placed follow those somebody has. The lane of unanswered
  // questions goes last unless it was moved, however early they came up.
  const placeOf = (role: string | null) => {
    const at = laneOrder.indexOf(role ?? '');
    if (at >= 0) return at;
    return laneOrder.length + Number(role === null);
  };
  roles.sort((a, b) => placeOf(a) - placeOf(b));

  let y = HEADER_HEIGHT;
  return roles.map((role) => {
    const inLane = steps.filter((step) => roleOf(step.participant) === role);
    const aside = inLane.filter(isException);
    const main = inLane.filter((step) => !isException(step));
    // A lane with nothing but exceptions has no happy path to keep clear of.
    const drop = aside.length && main.length ? EXCEPTION_DROP + extraRows(main) : 0;
    const height = LANE_HEIGHT + drop + extraRows(drop ? aside : inLane);
    const lane = { role, y, height, exceptionY: y + STEP_LINE + drop };
    y += height;
    return lane;
  });
}

function placePhases(columns: CapturePhase[]): SwimlaneLayout['phases'] {
  let column = 0;
  return columns
    .filter((phase) => phase.steps.length > 0)
    .map((phase) => {
      // The first phase also covers the start event.
      const lead = column === 0 ? FIRST_COLUMN : 0;
      const placed = {
        id: phase.id,
        name: phase.name.trim() || 'Unnamed phase',
        x: column === 0 ? 0 : FIRST_COLUMN + column * COLUMN,
        width: phase.steps.length * COLUMN + lead,
      };
      column += phase.steps.length;
      return placed;
    });
}

export function sizeOf(step: PlacedStep): { width: number; height: number } {
  if (step.decision) return { width: DECISION_WIDTH, height: DECISION_HEIGHT };
  if (step.wait) return { width: WAIT_SIZE, height: WAIT_SIZE };
  return { width: STEP_WIDTH, height: STEP_HEIGHT };
}

const halfWidth = (step: PlacedStep) => sizeOf(step).width / 2;

/** The room a step takes either side: a wait's name is as wide as a step. */
const halfRoom = (step: PlacedStep) => Math.max(halfWidth(step), STEP_WIDTH / 2);

interface Point {
  x: number;
  y: number;
}

/** One end of a line: where it meets the shape, and the column that is in. */
interface LineEnd extends Point {
  /** Where the space beside it starts, which is past the shape for a wait. */
  clear: number;
  column: number;
  step?: PlacedStep;
}

/** Turns routes into lines, keeping them in the gaps between the steps. */
class Drawing {
  happy: LinePaths = { lines: '', arrows: '' };
  exceptions: LinePaths = { lines: '', arrows: '' };
  labels: SwimlaneLayout['labels'] = [];

  private steps: PlacedStep[];
  private lanes: Lane[];
  private start: Point;
  private end: Point;
  /** How many exception lines already run along the foot of each lane. */
  private tracks = new Map<number, number>();

  constructor(steps: PlacedStep[], lanes: Lane[], start: Point, end: Point) {
    this.steps = steps;
    this.lanes = lanes;
    this.start = start;
    this.end = end;
  }

  add({ from: source, to: target, kind, label }: Route): void {
    const from = this.leaving(source);
    const to = this.entering(target);
    const isNext = to.column === from.column + 1;
    const exception = kind === 'exception';

    if (kind === 'happy') {
      // Level with the step it leaves, where only the happy path runs.
      this.direct(from, to, isNext ? from.clear + GAP : to.clear - 27, false);
      this.labelAhead(from, label);
    } else if (exception && isNext && (label !== 'No' || to.step?.exception)) {
      // Leaves through the diamond, but arrives clear of the happy path.
      this.direct(from, to, from.step?.exception ? to.clear - 19 : from.clear + GAP, true);
      this.labelBend(from, to, label);
    } else if (label === 'No') {
      this.drawNo(from, to, exception);
    } else {
      const foot = this.nextTrack(this.footOf(from, to));
      this.alongFoot(`M${from.x} ${from.y}H${from.clear + GAP}V${foot}`, to, true);
      this.labelAhead(from, label);
    }
  }

  /** A step that is no decision needs something to show where its paths part. */
  gateways(routes: Route[]): Point[] {
    const parting = new Set(
      routes
        .filter((route) => route.kind === 'exception')
        .map((route) => route.from)
        .filter((id) => routes.filter((route) => route.from === id).length > 1)
    );
    return this.steps
      .filter((step) => parting.has(step.id) && !step.decision)
      .map((step) => ({ x: step.x + halfRoom(step) + GAP, y: step.y }));
  }

  private leaving(id: string | null): LineEnd {
    const column = this.steps.findIndex((step) => step.id === id);
    const step = this.steps[column];
    return step
      ? {
          x: step.x + halfWidth(step),
          clear: step.x + halfRoom(step),
          y: step.y,
          column,
          step,
        }
      : {
          x: this.start.x + EVENT_RADIUS,
          clear: this.start.x + EVENT_RADIUS,
          y: this.start.y,
          column: -1,
        };
  }

  private entering(id: string | null): LineEnd {
    const column = this.steps.findIndex((step) => step.id === id);
    const step = this.steps[column];
    return step
      ? {
          x: step.x - halfWidth(step),
          clear: step.x - halfRoom(step),
          y: step.y,
          column,
          step,
        }
      : {
          x: this.end.x - EVENT_RADIUS - 2,
          clear: this.end.x - EVENT_RADIUS - 2,
          y: this.end.y,
          column: this.steps.length,
        };
  }

  /** The foot of the lane a line leaves, which no step stands on. */
  private footOf(from: Point, to: Point): number {
    const lane =
      this.lanes.find(({ y, height }) => from.y > y && from.y < y + height) ??
      this.lanes.find(({ y, height }) => to.y > y && to.y < y + height)!;
    return lane.y + lane.height;
  }

  /** A line of its own along a lane's foot, for as many as there is room for. */
  private nextTrack(foot: number): number {
    const taken = this.tracks.get(foot) ?? 0;
    this.tracks.set(foot, taken + 1);
    return foot - 13 - (taken % 3) * 7;
  }

  /** Straight along a lane, or with one bend between two. */
  private direct(from: Point, to: Point, bend: number, exception: boolean): void {
    const path =
      from.y === to.y
        ? `M${from.x} ${from.y}H${to.x - 6}`
        : `M${from.x} ${from.y}H${bend}V${to.y}H${to.x - 6}`;
    this.line(path, to, exception);
  }

  /** Down out of the decision, along the foot of its lane, and into the target. */
  private drawNo(from: LineEnd, to: LineEnd, exception: boolean): void {
    const { x, y } = from.step!;
    const foot = this.footOf(from, to) - 7;
    this.alongFoot(`M${x} ${y + DECISION_HEIGHT / 2}V${foot}`, to, exception);
    this.labels.push({ x: x + 6, y: foot - 17, text: 'No' });
  }

  /** From the foot of a lane, up or down the gap before the target and in. */
  private alongFoot(path: string, to: LineEnd, exception: boolean): void {
    // Below the middle, apart from the happy path; a wait is too small for that.
    const y = to.step && !to.step.wait ? to.y + 15 : to.y;
    const head = { x: to.x + (to.step?.decision ? 14 : 0), y };
    this.line(`${path}H${to.clear - 11}V${y}H${head.x - 6}`, head, exception);
  }

  private labelAhead(from: Point, text: Route['label']): void {
    if (text) this.labels.push({ x: from.x - 18, y: from.y - 26, text });
  }

  private labelBend(from: LineEnd, to: Point, text: Route['label']): void {
    if (from.y === to.y) return this.labelAhead(from, text);
    const away = to.y < from.y ? -44 : 28;
    if (text) this.labels.push({ x: from.clear + GAP + 3, y: from.y + away, text });
  }

  private line(path: string, head: Point, exception: boolean): void {
    const paths = exception ? this.exceptions : this.happy;
    paths.lines += path;
    paths.arrows += `M${head.x} ${head.y}l-8 -4.5v9z`;
  }
}
