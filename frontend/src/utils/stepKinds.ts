import type { DiscoveryActivity } from '../services/api';
import { isDecision } from './capture';

/**
 * What a step on the process map can be.
 *
 * Six, not all of BPMN: the ones people ask for while describing their work.
 * Everything else is on the detailed diagram.
 */
export type StepKind = 'normal' | 'decision' | 'check' | 'wait' | 'service' | 'message';

export const STEP_KINDS: readonly { kind: StepKind; name: string; hint: string }[] = [
  { kind: 'normal', name: 'Task', hint: 'Somebody does some work' },
  { kind: 'decision', name: 'Decision', hint: 'A question that splits the process' },
  { kind: 'check', name: 'Check', hint: 'Something is inspected or approved' },
  { kind: 'wait', name: 'Wait', hint: 'The process pauses here' },
  { kind: 'service', name: 'Automatic', hint: 'A system does it by itself' },
  { kind: 'message', name: 'Message', hint: 'Somebody is told something' },
];

/** The detailed diagram's finer distinctions, as the process map shows them. */
const SHOWN_AS: Record<string, StepKind> = { robot: 'service' };

export function kindOf(step: Pick<DiscoveryActivity, 'label' | 'subtype'>): StepKind {
  if (isDecision(step)) return 'decision';
  const subtype = step.subtype ?? 'normal';
  const known = STEP_KINDS.find(({ kind }) => kind === subtype)?.kind;
  return known ?? SHOWN_AS[subtype] ?? 'normal';
}

export function kindName(step: Pick<DiscoveryActivity, 'label' | 'subtype'>): string {
  const shown = kindOf(step);
  return STEP_KINDS.find(({ kind }) => kind === shown)!.name;
}
