import type { DiscoveryActivity, Problem } from '../services/api';
import {
  distinct,
  isException,
  noRouteOf,
  phasesOf,
  thenToOf,
  type CaptureStep,
} from './capture';
import type { Outline } from './outline';
import { VERBS } from './stepDocuments';
import { kindName } from './stepKinds';
import { rankPains, RESOLVED, type RankedPain } from './painPoints';

/** What a future state does differently, step by step and pain by pain. */

export interface ProcessState {
  outline: Outline;
  problems: Record<string, Problem[]>;
}

export interface StepChange {
  kind: 'new' | 'changed' | 'removed';
  label: string;
  /** The step in the future state; null when it is no longer there. */
  stepId: string | null;
  /** What is different, in words. */
  details: string[];
}

export interface PainFate {
  /** As ranked in the current state. */
  pain: RankedPain;
  resolved: boolean;
  /** Its step in the future state, if there still is one. */
  stepId: string | null;
}

export interface Comparison {
  steps: StepChange[];
  pains: PainFate[];
}

/** The step of the current state that this one was copied from. */
function sourceOf(step: DiscoveryActivity): string | null {
  const source = step.data?.copied_from;
  return typeof source === 'string' ? source : null;
}

function namedSteps(outline: Outline): CaptureStep[] {
  return phasesOf(outline)
    .flatMap((phase) => phase.steps)
    .filter(({ step }) => step.label.trim());
}

function systemChanges(before: DiscoveryActivity, after: DiscoveryActivity): string[] {
  const had = distinct(before.systems ?? []);
  const has = distinct(after.systems ?? []);
  const gone = had.filter((system) => !has.includes(system)).join(', ');
  const added = has.filter((system) => !had.includes(system)).join(', ');
  if (gone && added) return [`${added} replaces ${gone}`];
  if (gone) return [`No longer uses ${gone}`];
  return added ? [`Now uses ${added}`] : [];
}

/** "creates Project brief", for each thing a step does to a document. */
function documentWork(step: DiscoveryActivity): string[] {
  return distinct(
    (step.documents ?? []).map(({ action, name }) => `${VERBS[action]} ${name}`)
  );
}

function documentChanges(before: DiscoveryActivity, after: DiscoveryActivity): string[] {
  const had = documentWork(before);
  const has = documentWork(after);
  return [
    ...had.filter((work) => !has.includes(work)).map((work) => `No longer ${work}`),
    ...has.filter((work) => !had.includes(work)).map((work) => `Now ${work}`),
  ];
}

function whoChange(before: DiscoveryActivity, after: DiscoveryActivity): string[] {
  const was = before.participant?.trim() || 'nobody named';
  const is = after.participant?.trim() || 'nobody named';
  return was === is ? [] : [`Done by ${is}, was ${was}`];
}

function pathChange(
  before: DiscoveryActivity,
  after: DiscoveryActivity,
  source: (route: string | null) => string | null
): string[] {
  if (isException(before) !== isException(after)) {
    return [isException(after) ? 'Now an exception' : 'Now on the happy path'];
  }
  return source(thenToOf(after)) === thenToOf(before)
    ? []
    : ['The exception path goes somewhere else'];
}

function kindChange(before: DiscoveryActivity, after: DiscoveryActivity): string[] {
  const was = kindName(before).toLowerCase();
  const is = kindName(after).toLowerCase();
  return was === is ? [] : [`Kind of step is now ${is}, was ${was}`];
}

/** What is different about one step. Empty when nothing is. */
function detailsOf(
  before: DiscoveryActivity,
  after: DiscoveryActivity,
  sourceById: Map<string, string | null>
): string[] {
  const source = (route: string | null) => route && (sourceById.get(route) ?? route);
  return [
    ...(before.label.trim() === after.label.trim()
      ? []
      : [`Was “${before.label.trim()}”`]),
    ...kindChange(before, after),
    ...whoChange(before, after),
    ...systemChanges(before, after),
    ...documentChanges(before, after),
    ...(source(noRouteOf(after)) === noRouteOf(before)
      ? []
      : ['“No” goes somewhere else']),
    ...pathChange(before, after, source),
  ];
}

export function compareStates(current: ProcessState, future: ProcessState): Comparison {
  const before = namedSteps(current.outline);
  const after = namedSteps(future.outline);
  const beforeById = new Map(before.map(({ step }) => [step.id, step]));
  const sourceById = new Map(after.map(({ id, step }) => [id, sourceOf(step)]));
  const afterBySource = new Map(after.map((entry) => [sourceOf(entry.step), entry]));

  const kept = after.flatMap(({ id, step }): StepChange[] => {
    const was = beforeById.get(sourceOf(step) ?? '');
    if (!was) return [{ kind: 'new', label: step.label, stepId: id, details: [] }];
    const details = detailsOf(was, step, sourceById);
    return details.length
      ? [{ kind: 'changed', label: step.label, stepId: id, details }]
      : [];
  });
  const removed = before
    .filter(({ step }) => !afterBySource.has(step.id ?? ''))
    .map(
      ({ step }): StepChange => ({
        kind: 'removed',
        label: step.label,
        stepId: null,
        details: [],
      })
    );

  // A pain point goes when it is marked resolved, or when its step goes.
  const pains = rankPains(current.outline, current.problems).map((pain): PainFate => {
    const now = afterBySource.get(pain.stepId);
    const copy = (future.problems[now?.step.id ?? ''] ?? []).find(
      (problem) => problem.copied_from_id === pain.problem.id
    );
    return {
      pain,
      resolved: !now || copy?.status === RESOLVED,
      stepId: now?.id ?? null,
    };
  });

  return { steps: [...kept, ...removed], pains };
}
