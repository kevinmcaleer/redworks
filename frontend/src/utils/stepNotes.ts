import { isDecision, isOptional, saidOf, type CaptureStep } from './capture';
import { triggerFrom, triggerName } from './bpmnFlow';
import { exceptionPaths, sideBySide } from './flowPaths';
import { repeatOf } from './stepMarks';

/** When each step happens, in a few words, where it is not simply next. */
export function stepNotes(steps: CaptureStep[]): Map<string, string> {
  const entries = steps.filter(({ depth }) => depth === 0);
  const notes = new Map<string, string>();
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  for (const { id, step } of entries) {
    const when = saidOf(step, 'needed_when');
    const repeats = repeatOf(step)?.says;
    if (isOptional(step)) notes.set(id, when ? `Only if: ${when}` : 'Only sometimes');
    else if (repeats) notes.set(id, repeats);
  }
  for (const run of sideBySide(entries)) {
    for (const { id } of run.slice(1)) notes.set(id, 'At the same time');
  }
  for (const { host, steps: path } of exceptionPaths(entries, new Set(byId.keys()))) {
    const from = byId.get(host ?? '');
    if (!from || isDecision(from.step)) continue;
    const [first] = path;
    notes.set(first.id, triggerName(first.step, triggerFrom(from, first)));
  }
  return notes;
}
