import { isDecision, isOptional, saidOf, type CaptureStep } from './capture';
import { bpmnFlow } from './bpmnFlow';
import { exceptionPaths } from './flowPaths';

/**
 * What stops a map being complete BPMN.
 *
 * The shapes are right by construction. What can be missing is something only
 * the person knows, so each problem says what to add.
 */
export interface MapProblem {
  id: string;
  says: string;
  fix: string;
  /** Start the "no" route, rather than open the step to answer a question. */
  addsNo?: boolean;
}

export function bpmnProblems(steps: CaptureStep[]): MapProblem[] {
  const entries = withoutWaiting(steps.filter(({ depth }) => depth === 0));
  const drawnAs = new Map<string, string>();
  let top = '';
  for (const { id, depth } of steps) {
    if (depth === 0) top = id;
    drawnAs.set(id, top);
  }
  const { lines } = bpmnFlow(entries, drawnAs);
  const homeless = new Set(
    exceptionPaths(entries, new Set(drawnAs.keys()))
      .filter(({ host }) => host === null)
      .map((path) => path.steps[0].id)
  );

  return entries.flatMap(({ id, number, step }): MapProblem[] => {
    const name = step.label.trim();
    if (!name) return [{ id, says: `Step ${number} has no name.`, fix: 'Name it' }];
    const found: MapProblem[] = [];
    if (isDecision(step) && lines.filter(({ from }) => from === id).length < 2) {
      const exception = step.data?.exception === true;
      found.push({
        id,
        says: `“${name}” has only one way out. A decision needs at least two.`,
        fix: exception ? 'Say where “no” goes' : 'Add what happens on “no”',
        addsNo: !exception,
      });
    }
    if (isOptional(step) && !saidOf(step, 'needed_when')) {
      found.push({
        id,
        says: `“${name}” is only sometimes needed, but not when.`,
        fix: 'Say when',
      });
    }
    if (homeless.has(id)) {
      found.push({
        id,
        says: `“${name}” is for when something goes wrong, but no step comes before it.`,
        fix: 'Open the step',
      });
    }
    return found;
  });
}

/** The empty row somebody is about to type in is not a mistake. */
function withoutWaiting(entries: CaptureStep[]): CaptureStep[] {
  const last = entries[entries.length - 1];
  return last && !last.step.label.trim() ? entries.slice(0, -1) : entries;
}
