import type { DiscoveryActivity } from '../../services/api';
import { kindOf, STEP_KINDS, type StepKind } from '../../utils/stepKinds';
import StepSymbol from './StepSymbol';

interface StepKindPickerProps {
  step: DiscoveryActivity;
  readOnly: boolean;
  onPick: (kind: StepKind) => void;
}

/** What kind of step it is, which decides how the process map draws it. */
function StepKindPicker({ step, readOnly, onPick }: StepKindPickerProps) {
  const shown = kindOf(step);
  // The question mark makes it a decision, so it cannot also be a plain task.
  const byName = shown === 'decision' && step.subtype !== 'decision';

  return (
    <fieldset className="ws-field" disabled={readOnly}>
      <legend>What kind of step?</legend>
      <div className="ws-kinds">
        {STEP_KINDS.map(({ kind, name, hint }) => (
          <label key={kind} className="ws-kind" title={hint}>
            <input
              type="radio"
              name="step-kind"
              value={kind}
              checked={kind === shown}
              disabled={kind === 'normal' && byName}
              onChange={() => onPick(kind)}
            />
            <StepSymbol kind={kind} />
            {name}
          </label>
        ))}
      </div>
      <p className="ws-kind-hint">
        {byName
          ? 'A name ending in “?” is a decision. Take the “?” off to make it a task.'
          : STEP_KINDS.find(({ kind }) => kind === shown)!.hint}
      </p>
    </fieldset>
  );
}

export default StepKindPicker;
