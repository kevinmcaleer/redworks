import type { DiscoveryActivity } from '../services/api';
import type { Mark } from '../components/workspace/StepSymbol';
import { saidOf, waitsForArrival } from './capture';
import { kindOf, type StepKind } from './stepKinds';

/** The marks BPMN puts on a step, worked out from what is known about it. */

/** Which symbol a step carries, if any. */
export function symbolOf(step: DiscoveryActivity): StepKind | Mark | null {
  const kind = kindOf(step);
  if (kind === 'decision') return 'x';
  if (kind === 'wait') return waitsForArrival(step) ? 'receive' : 'wait';
  if (kind === 'message' || kind === 'service') return kind;
  // A person doing something in a system. Without one, BPMN has no symbol.
  return step.systems?.length || step.subtype === 'user' ? 'user' : null;
}

export interface Repeat {
  mark: Mark;
  says: string;
}

/** Whether a step is done more than once, and for what. */
export function repeatOf(step: DiscoveryActivity): Repeat | null {
  const loop = step.data?.loop;
  const what = saidOf(step, 'repeats_for');
  if (loop === 'simple') {
    return { mark: 'loop', says: what ? `Repeats until ${what}` : 'Repeats' };
  }
  if (loop === 'multi_instance') {
    return { mark: 'each', says: `Once for each ${what || 'one'}` };
  }
  return null;
}
