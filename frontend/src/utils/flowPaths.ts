import {
  isDecision,
  isException,
  noRouteOf,
  thenToOf,
  THE_END,
  triggerOf,
  type CaptureStep,
} from './capture';

/**
 * Which step leads to which.
 *
 * The happy path runs through the steps in the order they are listed, passing
 * over those marked as exceptions. Exception steps listed together are one
 * path: it leaves from the happy step above it and comes back at the happy step
 * below, unless it says where else to go. Saying so also ends the path, so the
 * next exception step starts another from the same place.
 *
 * Steps said to happen together are one stretch of the happy path: an exception
 * to any of them comes back after all of them. A path whose step carries on
 * regardless comes back nowhere, because the happy path never stopped.
 *
 * `backend/app/services/paths.py` is the same rule for the detailed diagram.
 */

export interface Route {
  /** Null for the start of the process. */
  from: string | null;
  /** Null for the end of the process. */
  to: string | null;
  /** The happy path, a "no" to somewhere else on it, or an exception. */
  kind: 'happy' | 'no' | 'exception';
  label?: 'Yes' | 'No';
}

export interface ExceptionPath {
  /** The happy step it leaves from; null for the start. */
  host: string | null;
  steps: CaptureStep[];
  /** Where it goes when it has not said. */
  rejoins: string | null;
  /** Whether the step it leaves never stopped. */
  carriesOn: boolean;
  saysWhereNext: boolean;
}

/** Every run of happy steps that happen at the same time. */
export function sideBySide(entries: CaptureStep[]): CaptureStep[][] {
  const runs: CaptureStep[][] = [];
  for (const entry of entries.filter(({ step }) => !isException(step))) {
    const run = runs[runs.length - 1];
    if (run && runsWith(run[run.length - 1], entry) && saysTogether(entry)) {
      run.push(entry);
    } else runs.push([entry]);
  }
  return runs.filter((run) => run.length > 1);
}

const saysTogether = ({ step }: CaptureStep) => step.data?.with_previous === true;

/** A decision has nothing to run beside: what comes next depends on it. */
const runsWith = (above: CaptureStep, { step }: CaptureStep) =>
  !isDecision(above.step) && !isDecision(step);

/** The happy step a step could happen at the same time as. */
export function couldRunWith(
  entries: CaptureStep[],
  entry: CaptureStep
): CaptureStep | null {
  const above = entries
    .slice(0, entries.findIndex(({ id }) => id === entry.id))
    .filter(({ depth, step }) => depth === 0 && !isException(step))
    .pop();
  return above && runsWith(above, entry) ? above : null;
}

/** Steps and the exception paths between them, in the order they are listed. */
export function exceptionPaths(
  entries: CaptureStep[],
  known: Set<string>
): ExceptionPath[] {
  const paths: ExceptionPath[] = [];
  const alongside = new Set(
    sideBySide(entries).flatMap((run) => run.slice(1).map(({ id }) => id))
  );
  const waiting = new Set<ExceptionPath>();
  let host: CaptureStep | null = null;
  let open: ExceptionPath | null = null;
  for (const entry of entries) {
    if (!isException(entry.step)) {
      if (!alongside.has(entry.id)) {
        waiting.forEach((path) => (path.rejoins = entry.id));
        waiting.clear();
      }
      host = entry;
      open = null;
      continue;
    }
    if (!open) {
      open = {
        host: host?.id ?? null,
        steps: [],
        rejoins: null,
        carriesOn: carriesOn(host, entry),
        saysWhereNext: false,
      };
      paths.push(open);
      waiting.add(open);
    }
    open.steps.push(entry);
    open.saysWhereNext = saysWhereNext(entry, known);
    if (open.saysWhereNext) open = null;
  }
  return paths;
}

/** A step that failed has stopped, and so has the process at a decision. */
function carriesOn(host: CaptureStep | null, { step }: CaptureStep): boolean {
  return (
    host !== null &&
    !isDecision(host.step) &&
    step.data?.carries_on === true &&
    triggerOf(step) !== 'fails'
  );
}

function saysWhereNext({ step }: CaptureStep, known: Set<string>): boolean {
  const target = thenToOf(step);
  return target === THE_END || (target !== null && known.has(target));
}

/**
 * Every line on the process map.
 *
 * `drawnAs` says which step on the map stands for each step: itself, or the one
 * it is inside.
 */
export function routesThrough(
  entries: CaptureStep[],
  drawnAs: Map<string, string>
): Route[] {
  const known = new Set(drawnAs.keys());
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const paths = exceptionPaths(entries, known);
  const decides = (id: string | null) =>
    id !== null && isDecision(byId.get(id)!.step);
  const isOff = (id: string | null) => id !== null && isException(byId.get(id)!.step);
  const isAbove = (id: string, other: string) =>
    entries.findIndex((entry) => entry.id === id) <
    entries.findIndex((entry) => entry.id === other);
  const yes = (id: string | null) => (decides(id) ? { label: 'Yes' as const } : {});

  const happy = entries.filter(({ step }) => !isException(step)).map(({ id }) => id);
  const routes: Route[] = [null, ...happy].map((from, index) => ({
    from,
    to: happy[index] ?? null,
    kind: 'happy',
    ...yes(from),
  }));

  const spoken = entries.flatMap(({ id, step }): Route[] => {
    const to = isDecision(step) ? drawnAs.get(noRouteOf(step) ?? '') : undefined;
    const kind = isOff(id) || (to && isOff(to)) ? 'exception' : 'no';
    return to ? [{ from: id, to, kind, label: 'No' }] : [];
  });
  // "Any problems?" is good news when the answer is no: where "no" is the happy
  // path and an exception follows, the exception is the "yes".
  const goodNoes = new Set<string>();
  for (const { from, to } of spoken) {
    const onward = routes.find((route) => route.from === from);
    if (onward?.to === to && paths.some(({ host }) => host === from)) {
      onward.label = 'No';
      goodNoes.add(from!);
    }
  }
  const noes = spoken.filter(({ from }) => !goodNoes.has(from!));
  // A decision that has not said where "no" goes means the path below it.
  const undecided = new Set(
    happy.filter((id) => decides(id) && !spoken.some((route) => route.from === id))
  );

  for (const { host, steps, rejoins, carriesOn: endsAlone } of paths) {
    const ids = steps.map(({ id }) => id);
    const first = ids[0];
    // A "no" from further down is a way back to this path, not the way in.
    const entered = noes.some(
      ({ from, to }) => to === first && (!isOff(from) || isAbove(from!, first))
    );
    if (!entered) {
      const route: Route = { from: host, to: first, kind: 'exception' };
      if (host !== null && undecided.delete(host)) route.label = 'No';
      if (host !== null && goodNoes.delete(host)) route.label = 'Yes';
      routes.push(route);
    }
    ids.slice(1).forEach((to, index) => {
      routes.push({ from: ids[index], to, kind: 'exception', ...yes(ids[index]) });
    });
    if (endsAlone) continue;
    const last = steps[steps.length - 1];
    const target = thenToOf(last.step);
    const to = target === THE_END ? null : (drawnAs.get(target ?? '') ?? rejoins);
    routes.push({ from: last.id, to, kind: 'exception', ...yes(last.id) });
  }
  return [...routes, ...noes];
}

/** The exception step straight after a happy one, if there is one. */
export function followedByException(
  entries: CaptureStep[],
  host: CaptureStep
): CaptureStep | null {
  if (isException(host.step) || host.depth > 0) return null;
  const next = topLevelAfter(entries, host)[0];
  return next && isException(next.step) ? next : null;
}

/** Where an exception path goes back to when it has not said; null for the end. */
export function nextHappyStep(
  entries: CaptureStep[],
  from: CaptureStep
): CaptureStep | null {
  return (
    topLevelAfter(entries, from).find(({ step }) => !isException(step)) ?? null
  );
}

/** Where an exception step goes when it has not said; null for the end. */
export function impliedNextOf(
  entries: CaptureStep[],
  from: CaptureStep
): CaptureStep | null {
  return topLevelAfter(entries, from)[0] ?? null;
}

function topLevelAfter(entries: CaptureStep[], from: CaptureStep): CaptureStep[] {
  const top = entries.filter((entry) => entry.depth === 0);
  return top.slice(top.findIndex((entry) => entry.id === from.id) + 1);
}
