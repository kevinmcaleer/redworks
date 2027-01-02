import {
  isDecision,
  isOptional,
  saidOf,
  triggerOf,
  type CaptureStep,
  type Trigger,
} from './capture';
import { exceptionPaths, routesThrough, sideBySide, type Route } from './flowPaths';
import { kindOf } from './stepKinds';

/**
 * The shapes BPMN needs that nobody has to draw.
 *
 * A step says "only sometimes needed" or "at the same time as the one above".
 * In BPMN those are diamonds around it, with lines of their own. This works
 * them out from what the steps say, so the map is BPMN without anybody having
 * to know it. `backend/app/services/bpmn_flow.py` is the same for the export.
 */

export const START = ':start';
export const END = ':end';

export type ImpliedKind =
  /** Steps at the same time part here, and meet again. */
  | 'split'
  | 'join'
  /** One of two lines arrives, so there is nothing to wait for. */
  | 'meet'
  /** Asks whether an optional step is needed. */
  | 'needed'
  /** Takes whichever event comes first. */
  | 'either'
  | 'instead'
  /** On the edge of a step, for when it goes wrong. */
  | 'edge'
  /** The end of a path whose step carried on. */
  | 'done';

export interface Implied {
  id: string;
  kind: ImpliedKind;
  /** The step it stands beside. */
  beside: string;
  /** The step that explains it, for opening. */
  about: string;
  name?: string;
  trigger?: Trigger;
  /** The step under an event on its edge never stops. */
  carriesOn?: boolean;
  /** Which of several on the same step, counted from its right. */
  place?: number;
}

export interface FlowLine {
  from: string;
  to: string;
  label?: 'Yes' | 'No';
  exception: boolean;
  /** Turns off the happy path, so it leaves a diamond by another corner. */
  aside?: boolean;
  /** Of steps that happen together, the one this line finishes. */
  finishes?: string;
}

export interface BpmnFlow {
  lines: FlowLine[];
  shapes: Implied[];
}

const lineOf = ({ from, to, kind, label }: Route): FlowLine => ({
  from: from ?? START,
  to: to ?? END,
  label,
  exception: kind === 'exception',
  aside: kind !== 'happy',
});

const UNSAID: Record<Trigger, string> = {
  fails: 'If it fails',
  late: 'If it takes too long',
  message: 'If a message arrives',
};

/** What sets an exception path off, in the words on the map. */
export function triggerName(step: CaptureStep['step'], trigger: Trigger): string {
  const detail = saidOf(step, 'trigger_detail');
  if (!detail) return UNSAID[trigger];
  return trigger === 'late' ? `After ${detail}` : detail;
}

/** An optional step's condition, as the question its diamond asks. */
export function neededWhen(step: CaptureStep['step']): string {
  const said = saidOf(step, 'needed_when');
  return said ? `${said.replace(/\?+$/, '')}?` : 'Needed?';
}

/** Waiting is not work, so it cannot fail; it can only go on too long. */
export function triggerFrom(host: CaptureStep, first: CaptureStep): Trigger {
  const trigger = triggerOf(first.step);
  return trigger === 'fails' && kindOf(host.step) === 'wait' ? 'late' : trigger;
}

export function bpmnFlow(
  entries: CaptureStep[],
  drawnAs: Map<string, string>
): BpmnFlow {
  const shapes: Implied[] = [];
  let lines = routesThrough(entries, drawnAs).map(lineOf);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const entering = (id: string) => lines.filter((line) => line.to === id);
  const onward = (id: string) =>
    lines.filter((line) => line.from === id && !line.exception);
  const add = (shape: Implied) => {
    shapes.push(shape);
    return shape.id;
  };
  const join = (from: string, to: string, more: Partial<FlowLine> = {}) =>
    lines.push({ from, to, exception: false, ...more });
  const redirect = (these: FlowLine[], to: string) =>
    these.forEach((line) => (line.to = to));

  // ---- steps at the same time
  const joins = new Map<string, string>();
  for (const run of sideBySide(entries)) {
    const ids = run.map(({ id }) => id);
    const first = ids[0];
    const split = add({ id: `split:${first}`, kind: 'split', beside: first, about: first });
    const last = ids[ids.length - 1];
    const met = add({ id: `join:${first}`, kind: 'join', beside: last, about: first });
    lines = lines.filter(
      ({ from, to, exception }) => exception || !follows(ids, from, to)
    );
    redirect(entering(first), split);
    onward(last).forEach((line) => (line.from = met));
    for (const id of ids) {
      join(split, id);
      join(id, met, { finishes: id });
      joins.set(id, met);
    }
  }

  // ---- what goes wrong
  const places = new Map<string, number>();
  for (const path of exceptionPaths(entries, new Set(drawnAs.keys()))) {
    const host = byId.get(path.host ?? '');
    if (!host || isDecision(host.step)) continue;
    const first = path.steps[0];
    const last = path.steps[path.steps.length - 1];
    const wayOut = lines.find(({ from, to }) => from === host.id && to === first.id);
    if (wayOut) {
      const place = places.get(host.id) ?? 0;
      places.set(host.id, place + 1);
      const trigger = triggerFrom(host, first);
      const isWait = kindOf(host.step) === 'wait';
      const kind = isWait ? 'instead' : 'edge';
      if (isWait && place === 0) {
        const arriving = entering(host.id);
        const id = `either:${host.id}`;
        redirect(arriving, add({ id, kind: 'either', beside: host.id, about: host.id }));
        join(id, host.id);
      }
      wayOut.from = add({
        id: `${kind}:${first.id}`,
        kind,
        beside: host.id,
        about: first.id,
        name: triggerName(first.step, trigger),
        trigger,
        carriesOn: path.carriesOn,
        place,
      });
      if (isWait) join(`either:${host.id}`, wayOut.from, { exception: true });
    }
    if (path.carriesOn) {
      const id = `done:${last.id}`;
      add({ id, kind: 'done', beside: last.id, about: last.id });
      const label = isDecision(last.step) ? 'Yes' : undefined;
      join(last.id, id, { exception: true, label });
    } else if (joins.has(host.id) && !path.saysWhereNext) {
      const back = lines.find(
        ({ from, to }) => from === last.id && to === (path.rejoins ?? END)
      );
      if (back) Object.assign(back, { to: joins.get(host.id), finishes: host.id });
    }
  }

  // ---- what is not always needed
  for (const { id, step } of entries) {
    const [on] = onward(id);
    if (!isOptional(step) || !on) continue;
    const either = `either:${id}`;
    const front = shapes.some((shape) => shape.id === either) ? either : id;
    const gateway = `needed:${id}`;
    redirect(entering(front), gateway);
    add({ id: gateway, kind: 'needed', beside: id, about: id, name: neededWhen(step) });
    join(gateway, front, { label: 'Yes' });
    join(gateway, on.to, { label: 'No', aside: true, finishes: on.finishes });
  }

  // ---- only ever wait for what is sure to come
  const meetFirst = (arriving: FlowLine[], shape: Implied, beside: string) => {
    const id = `meet:${shape.kind}:${beside}`;
    redirect(arriving, add({ id, kind: 'meet', beside, about: beside }));
    join(id, shape.id);
  };
  for (const shape of shapes.slice()) {
    const arriving = entering(shape.id);
    if (shape.kind === 'split' && arriving.length > 1) {
      meetFirst(arriving, shape, shape.beside);
    }
    if (shape.kind !== 'join') continue;
    for (const step of new Set(arriving.map(({ finishes }) => finishes!))) {
      const ways = arriving.filter(({ finishes }) => finishes === step);
      if (ways.length > 1) meetFirst(ways, shape, step);
    }
  }
  return { lines, shapes };
}

/** Whether one step of a run comes straight after another. */
function follows(ids: string[], from: string, to: string): boolean {
  const at = ids.indexOf(from);
  return at >= 0 && ids[at + 1] === to;
}
