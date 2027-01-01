import type { DiscoveryActivity } from '../../services/api';
import { isException, isToConfirm } from '../../utils/capture';
import { isUrgent, type RankedPain } from '../../utils/painPoints';

export interface StepMark {
  tone: 'danger' | 'warning' | 'info';
  text: string;
}

/** How a step on the map differs from the current state. */
export type MarkedChange = 'new' | 'changed';

/** What to say on a step, on either map. */
export function marksFor(
  stepId: string,
  step: DiscoveryActivity,
  pains: RankedPain[],
  change?: MarkedChange
): StepMark[] {
  const marks: StepMark[] = [];
  if (change) {
    marks.push({ tone: 'info', text: change === 'new' ? 'New' : 'Changed' });
  }
  if (isException(step)) marks.push({ tone: 'warning', text: 'Exception' });
  const own = pains.filter((pain) => pain.stepId === stepId);
  if (own.length > 0) {
    marks.push({
      tone: own.some((pain) => isUrgent(pain.problem)) ? 'danger' : 'warning',
      text: `Pain ${own.map((pain) => pain.rank).join(', ')}`,
    });
  }
  if (isToConfirm(step)) marks.push({ tone: 'warning', text: 'To confirm' });
  if (step.children.length > 0) {
    marks.push({ tone: 'info', text: `${step.children.length} inside` });
  }
  return marks;
}
