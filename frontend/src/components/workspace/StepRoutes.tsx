import { Button, Form } from 'react-bootstrap';
import {
  isDecision,
  isException,
  noRouteOf,
  THE_END,
  thenToOf,
  type CaptureStep,
} from '../../utils/capture';
import { followedByException, impliedNextOf } from '../../utils/flowPaths';

interface StepRoutesProps {
  entry: CaptureStep;
  /** Everything in the process, for where a line can go. */
  steps: CaptureStep[];
  readOnly: boolean;
  onSetData: (key: string, value: unknown) => void;
  onAddException: () => void;
}

const called = ({ number, step }: CaptureStep) =>
  `${number}. ${step.label.trim() || 'Unnamed step'}`;

/** Where the process goes from a step, when it is not simply on to the next. */
function StepRoutes({
  entry,
  steps,
  readOnly,
  onSetData,
  onAddException,
}: StepRoutesProps) {
  const { id, depth, step } = entry;
  // Steps inside another are its detail; the paths run through the top level.
  const onMap = depth === 0;
  const decision = isDecision(step);
  const exception = onMap && isException(step);
  const others = steps.filter((other) => other.id !== id && other.step.label.trim());
  const impliedNo = followedByException(steps, entry);
  const impliedNext = impliedNextOf(steps, entry);

  return (
    <>
      {decision && (
        <RouteSelect
          id="step-no-route"
          label="If no, go to"
          unsaid={impliedNo ? called(impliedNo) : 'Choose a step'}
          value={noRouteOf(step)}
          options={others}
          readOnly={readOnly}
          onChange={(target) => onSetData('no_to', target)}
        />
      )}
      {onMap && (
        <Form.Check
          className="mb-3"
          id="step-exception"
          label="Exception: only happens when something goes wrong"
          disabled={readOnly}
          checked={exception}
          onChange={(event) =>
            onSetData('exception', event.target.checked || undefined)
          }
        />
      )}
      {exception && (
        <RouteSelect
          id="step-then-to"
          label={decision ? 'If yes, go to' : 'Then go to'}
          unsaid={impliedNext ? called(impliedNext) : 'The end'}
          value={thenToOf(step)}
          options={others}
          endsHere={impliedNext !== null}
          readOnly={readOnly}
          onChange={(target) => onSetData('then_to', target)}
        />
      )}
      {onMap && !exception && !readOnly && (
        <div className="ws-field">
          <Button variant="outline-secondary" size="sm" onClick={onAddException}>
            + Exception path from here
          </Button>
        </div>
      )}
    </>
  );
}

function RouteSelect({
  id,
  label,
  unsaid,
  value,
  options,
  endsHere = false,
  readOnly,
  onChange,
}: {
  id: string;
  label: string;
  /** What happens, or what to do, while nothing is chosen. */
  unsaid: string;
  value: string | null;
  options: CaptureStep[];
  endsHere?: boolean;
  readOnly: boolean;
  onChange: (target: string | undefined) => void;
}) {
  return (
    <Form.Group className="ws-field" controlId={id}>
      <Form.Label>{label}</Form.Label>
      <Form.Select
        disabled={readOnly}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value || undefined)}
      >
        <option value="">{unsaid}</option>
        {options.map((other) => (
          <option key={other.id} value={other.id}>
            {called(other)}
          </option>
        ))}
        {endsHere && <option value={THE_END}>The end of the process</option>}
      </Form.Select>
    </Form.Group>
  );
}

export default StepRoutes;
