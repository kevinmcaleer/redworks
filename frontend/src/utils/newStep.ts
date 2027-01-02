import type { DiscoveryActivity } from '../services/api';
import { THE_END, type CaptureStep } from './capture';
import { followedByException, nextHappyStep } from './flowPaths';
import { addException, addOnPath, patchActivity, type Outline } from './outline';
import type { StepKind } from './stepKinds';

/** What somebody said comes next, before it has a name. */
export interface NewStep {
  subtype?: StepKind;
  data?: DiscoveryActivity['data'];
  /** It is for when the step goes wrong, or a question's answer is "no". */
  exception?: boolean;
}

/** Put a step after another, already knowing what kind it is. */
export function addNext(
  outline: Outline,
  steps: CaptureStep[],
  after: CaptureStep,
  { subtype, data, exception }: NewStep
): { outline: Outline; activity: DiscoveryActivity } {
  const added = exception
    ? addException(outline, after.id, rejoinOf(steps, after))
    : addOnPath(outline, after.id);
  return {
    ...added,
    outline: patchActivity(added.outline, added.activity.local_id, (step) => ({
      ...(subtype ? { subtype } : {}),
      data: { ...step.data, ...data },
    })),
  };
}

/** Where a new exception path goes back to, if another already follows. */
export function rejoinOf(steps: CaptureStep[], host: CaptureStep): string | null {
  return followedByException(steps, host)
    ? (nextHappyStep(steps, host)?.id ?? THE_END)
    : null;
}

