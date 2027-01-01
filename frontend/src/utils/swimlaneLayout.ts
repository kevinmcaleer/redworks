import { isDecision, noRouteOf, type CapturePhase } from './capture';
import { kindOf } from './stepKinds';

/**
 * Where everything goes on the process map.
 *
 * One column per step and one lane per role, both in the order they are first
 * mentioned unless somebody has dragged the lanes into another. The map is a drawing of the capture table and nothing else, so
 * the same table always draws the same map and there is nothing to regenerate.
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
const CHIP_HEIGHT = 21;
const CHIP_PADDING = 18;
const CHIP_LETTER = 6.2;
const EVENT_RADIUS = 12;
const START_X = 26;

export interface PlacedStep {
  id: string;
  decision: boolean;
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
}

export interface SwimlaneLayout {
  width: number;
  height: number;
  lanes: Lane[];
  phases: { id: string; name: string; x: number; width: number }[];
  steps: PlacedStep[];
  /** SVG path data: the lines, and the heads on them. */
  lines: string;
  arrows: string;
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

  const steps = entries.map(({ id, step }, index) => ({
    id,
    decision: isDecision(step),
    wait: kindOf(step) === 'wait',
    x: FIRST_COLUMN + index * COLUMN + COLUMN / 2,
    y: laneOf(roleOf(step.participant)).y + STEP_LINE,
  }));

  const last = lanes[lanes.length - 1];
  const start = { x: START_X, y: steps[0]?.y ?? 0 };
  const end = {
    x: FIRST_COLUMN + entries.length * COLUMN + 34,
    y: steps[steps.length - 1]?.y ?? 0,
  };

  const drawnAs = topLevelOf(phases);
  const pen = new Pen();
  const labels: SwimlaneLayout['labels'] = [];
  joinInOrder(pen, steps, start, end, labels);
  entries.forEach(({ step }, index) => {
    const target = isDecision(step)
      ? steps.find((entry) => entry.id === drawnAs.get(noRouteOf(step) ?? ''))
      : undefined;
    if (!target) return;
    const lane = laneOf(roleOf(step.participant));
    drawNoRoute(pen, steps[index], target, lane.y + lane.height - 7);
    labels.push({ x: steps[index].x + 6, y: steps[index].y + 40, text: 'No' });
  });

  return {
    width: end.x + 30,
    height: last ? last.y + last.height : HEADER_HEIGHT,
    lanes,
    phases: placePhases(columns),
    steps,
    lines: pen.lines,
    arrows: pen.arrows,
    labels,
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
  steps: { participant?: string | null; systems?: string[] | null }[],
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
    const rows = steps
      .filter((step) => roleOf(step.participant) === role)
      .map((step) => chipRows(step.systems ?? []));
    const height = LANE_HEIGHT + Math.max(0, Math.max(...rows) - 1) * CHIP_HEIGHT;
    const lane = { role, y, height };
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

/** Collects path data as lines are drawn. */
class Pen {
  lines = '';
  arrows = '';

  line(path: string, headX: number, headY: number) {
    this.lines += path;
    this.arrows += `M${headX} ${headY}l-8 -4.5v9z`;
  }
}

function joinInOrder(
  pen: Pen,
  steps: PlacedStep[],
  start: { x: number; y: number },
  end: { x: number; y: number },
  labels: SwimlaneLayout['labels']
): void {
  if (steps.length === 0) return;
  let from = { x: start.x + EVENT_RADIUS, y: start.y };
  for (const step of steps) {
    connect(pen, from, { x: step.x - halfWidth(step), y: step.y });
    from = { x: step.x + halfWidth(step), y: step.y };
    if (step.decision) labels.push({ x: step.x + 52, y: step.y - 26, text: 'Yes' });
  }
  connect(pen, from, { x: end.x - EVENT_RADIUS - 2, y: end.y });
}

/** Straight along a lane, or with one bend between two. */
function connect(
  pen: Pen,
  from: { x: number; y: number },
  to: { x: number; y: number }
): void {
  const bend = Math.round((from.x + to.x) / 2) - 4;
  const path =
    from.y === to.y
      ? `M${from.x} ${from.y}H${to.x - 6}`
      : `M${from.x} ${from.y}H${bend}V${to.y}H${to.x - 6}`;
  pen.line(path, to.x, to.y);
}

/** Down out of the decision, along the foot of its lane, and into the target. */
function drawNoRoute(
  pen: Pen,
  from: PlacedStep,
  target: PlacedStep,
  foot: number
): void {
  const edge = target.x - halfWidth(target);
  const y = target.y + 15;
  pen.line(
    `M${from.x} ${from.y + DECISION_HEIGHT / 2}V${foot}H${edge - 11}V${y}H${edge - 5}`,
    edge + (target.decision ? 14 : 0),
    y
  );
}
