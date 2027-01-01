import type { DiscoveryActivity, Procedure } from '../services/api';
import {
  isDecision,
  isException,
  noRouteOf,
  type CapturePhase,
  type CaptureStep,
} from './capture';
import { routesThrough } from './flowPaths';
import { newLocalId } from './outline';

/**
 * A process read as a procedure: what to click, type and check in each step.
 *
 * The steps are the ones both maps draw. What is added is kept in a step's
 * `data`, as `instructions` and `done_when`, so it travels with the step
 * through undo, versions, copies and publishing.
 */

export interface Picture {
  /** The attachment it was uploaded as. */
  id: string;
  name: string;
}

export interface Instruction {
  id: string;
  text: string;
  picture?: Picture;
  /** What tends to go wrong here. Empty while it is being written. */
  warning?: string;
}

export const NO_PROCEDURE: Procedure = {
  purpose: '',
  when: '',
  needs: '',
  owner: '',
  check_by: null,
};

// ---------------------------------------------------------------- reading

/** Whether there is anything in an instruction to follow. */
export function isSaid({ text, picture }: Instruction): boolean {
  return text.trim() !== '' || picture !== undefined;
}

export function instructionsOf(step: DiscoveryActivity): Instruction[] {
  const found = step.data?.instructions;
  return Array.isArray(found) ? (found as Instruction[]) : [];
}

/** How somebody knows the step worked; undefined when it has not been asked. */
export function doneWhenOf(step: DiscoveryActivity): string | undefined {
  const said = step.data?.done_when;
  return typeof said === 'string' ? said : undefined;
}

/** The steps worth showing: a blank row in Capture is not one yet. */
export function procedurePhases(phases: CapturePhase[]): CapturePhase[] {
  return phases
    .map((phase) => ({
      ...phase,
      steps: phase.steps.filter(
        ({ step }) =>
          step.label.trim() || step.children.length > 0 || instructionsOf(step).length > 0
      ),
    }))
    .filter((phase) => phase.steps.length > 0);
}

/**
 * Whether a step still has to be explained. One that holds other steps, or has
 * a process of its own, is explained there.
 */
export function isUnwritten(step: DiscoveryActivity): boolean {
  return (
    step.label.trim() !== '' &&
    step.children.length === 0 &&
    !step.linked_map_id &&
    !instructionsOf(step).some(isSaid)
  );
}

// ---------------------------------------------------------------- writing

export function newInstruction(text = ''): Instruction {
  // Saved with the step, so it has to stay unique beyond this visit.
  return { id: newLocalId(`i${Date.now().toString(36)}`), text };
}

type StepChange = Partial<DiscoveryActivity>;

export function withInstructions(
  step: DiscoveryActivity,
  change: (instructions: Instruction[]) => Instruction[]
): StepChange {
  return { data: { ...step.data, instructions: change(instructionsOf(step)) } };
}

export function changeInstruction(
  step: DiscoveryActivity,
  id: string,
  change: Partial<Instruction>
): StepChange {
  return withInstructions(step, (all) =>
    all.map((each) => (each.id === id ? { ...each, ...change } : each))
  );
}

/** Put instructions after another, or last when that one is not there. */
export function addInstructions(
  step: DiscoveryActivity,
  afterId: string | null,
  added: Instruction[]
): StepChange {
  return withInstructions(step, (all) => {
    const at = all.findIndex((each) => each.id === afterId);
    const end = at < 0 ? all.length : at + 1;
    return [...all.slice(0, end), ...added, ...all.slice(end)];
  });
}

export function removeInstruction(step: DiscoveryActivity, id: string): StepChange {
  return withInstructions(step, (all) => all.filter((each) => each.id !== id));
}

export function moveInstruction(
  step: DiscoveryActivity,
  id: string,
  by: -1 | 1
): StepChange {
  return withInstructions(step, (all) => {
    const from = all.findIndex((each) => each.id === id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= all.length) return all;
    const moved = [...all];
    [moved[from], moved[to]] = [moved[to], moved[from]];
    return moved;
  });
}

export function sayDoneWhen(
  step: DiscoveryActivity,
  said: string | undefined
): StepChange {
  return { data: { ...step.data, done_when: said } };
}

// --------------------------------------------------------------- following

/** One way on from a step. */
export interface Way {
  label?: 'Yes' | 'No';
  /** Only taken when something has gone wrong. */
  exception: boolean;
  /** The step it goes to; null for the end. */
  to: CaptureStep | null;
}

/**
 * Every way on from a step, the usual one first.
 *
 * Steps inside another are done in order, so the way on from the outer step is
 * taken once the last of them is done.
 */
export function waysOn(entries: CaptureStep[], id: string): Way[] {
  const at = entries.findIndex((entry) => entry.id === id);
  const entry = entries[at];
  if (!entry) return [];

  const top = entries.filter(({ depth }) => depth === 0);
  const byId = new Map(entries.map((each) => [each.id, each]));
  const outer = outermost(entries);
  const inside = entries[at + 1]?.depth > 0 ? entries[at + 1] : null;

  const leaving = routesThrough(top, outer)
    .filter(({ from }) => from === outer.get(id))
    .map(({ to, kind, label }) => ({
      label,
      exception: kind === 'exception' && !isException(byId.get(outer.get(id)!)!.step),
      to: to === null ? null : (byId.get(to) ?? null),
    }));
  const onward: Way[] = inside ? [{ exception: false, to: inside }] : leaving;

  const no = entry.depth > 0 && isDecision(entry.step) && noRouteOf(entry.step);
  const target = no ? byId.get(no) : undefined;
  if (!target) return onward;
  return [
    { ...onward[0], label: 'Yes' },
    { label: 'No', exception: false, to: target },
  ];
}

/** The question the ways on from a step answer, or null when there is none. */
export function questionAt(entries: CaptureStep[], id: string): string | null {
  const ways = waysOn(entries, id);
  if (!ways.some((way) => way.label === 'No')) return null;
  const entry = entries.find((each) => each.id === id)!;
  if (isDecision(entry.step)) return entry.step.label.trim();
  const outer = entries.find((each) => each.id === outermost(entries).get(id));
  return outer?.step.label.trim() ?? null;
}

/** The top-level step each step is, or is inside. */
function outermost(entries: CaptureStep[]): Map<string, string> {
  const found = new Map<string, string>();
  let top = '';
  for (const { id, depth } of entries) {
    if (depth === 0) top = id;
    found.set(id, top);
  }
  return found;
}

/** What a way on is called, in the words of whoever is following. */
export function nameOfWay(way: Way, alone: boolean): string {
  const place = way.to
    ? `${way.to.number}. ${way.to.step.label.trim() || 'Unnamed step'}`
    : null;
  if (alone) return place ? `Next: ${place}` : 'Finish';
  const where = place ? `go to ${place}` : 'finish';
  if (way.label) return `${way.label}, ${where}`;
  if (way.exception) return `Something went wrong: ${where}`;
  return place ? `Next: ${place}` : 'Finish';
}

/** Today as YYYY-MM-DD where the reader is. */
export function today(now = new Date()): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export function isCheckDue(procedure: Procedure, now = new Date()): boolean {
  return procedure.check_by !== null && procedure.check_by <= today(now);
}

/** A YYYY-MM-DD day in words, without moving it across a time zone. */
export function dayInWords(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}
