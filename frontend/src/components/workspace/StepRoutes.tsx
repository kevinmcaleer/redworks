import { Form } from 'react-bootstrap';
import {
  isDecision,
  isException,
  isOptional,
  noRouteOf,
  THE_END,
  thenToOf,
  triggerOf,
  type CaptureStep,
} from '../../utils/capture';
import {
  couldRunWith,
  exceptionPaths,
  followedByException,
  impliedNextOf,
} from '../../utils/flowPaths';
import { kindOf } from '../../utils/stepKinds';
import { StepWords, type SetData } from './StepMessage';

interface StepRoutesProps {
  entry: CaptureStep;
  /** Everything in the process, for where a line can go. */
  steps: CaptureStep[];
  readOnly: boolean;
  onSetData: SetData;
}

const called = ({ number, step }: CaptureStep) =>
  `${number}. ${step.label.trim() || 'Unnamed step'}`;

/** When a step happens, and where the process goes from it. */
function StepRoutes({ entry, steps, readOnly, onSetData }: StepRoutesProps) {
  const { id, depth, step } = entry;
  const decision = isDecision(step);
  const others = steps.filter((other) => other.id !== id && other.step.label.trim());
  const impliedNo = followedByException(steps, entry);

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
          onChange={(target) => onSetData({ no_to: target })}
        />
      )}
      {/* Steps inside another are its detail; the paths run through the top level. */}
      {depth === 0 && <WhenItHappens {...{ entry, steps, others, readOnly, onSetData }} />}
      {!decision && kindOf(step) !== 'wait' && (
        <Repeats {...{ entry, readOnly, onSetData }} />
      )}
    </>
  );
}

const WHEN = [
  { value: 'always', name: 'Always' },
  { value: 'sometimes', name: 'Sometimes' },
  { value: 'wrong', name: 'If it goes wrong' },
] as const;

function WhenItHappens({
  entry,
  steps,
  others,
  readOnly,
  onSetData,
}: StepRoutesProps & { others: CaptureStep[] }) {
  const { step } = entry;
  const decision = isDecision(step);
  const exception = isException(step);
  const optional = isOptional(step);
  const shown = exception ? 'wrong' : optional ? 'sometimes' : 'always';
  const beside = exception ? null : couldRunWith(steps, entry);

  return (
    <>
      <fieldset className="ws-field" disabled={readOnly}>
        <legend>When does it happen?</legend>
        <div className="ws-when">
          {WHEN.filter(({ value }) => !decision || value !== 'sometimes').map(
            ({ value, name }) => (
              <label key={value} className="ws-kind">
                <input
                  type="radio"
                  name="step-when"
                  value={value}
                  checked={value === shown}
                  onChange={() =>
                    onSetData({
                      optional: value === 'sometimes' || undefined,
                      exception: value === 'wrong' || undefined,
                    })
                  }
                />
                {name}
              </label>
            )
          )}
        </div>
      </fieldset>
      {optional && (
        <StepWords
          id="needed_when"
          label="When is it needed?"
          placeholder="Such as: Over £10,000"
          {...{ step, readOnly, onSetData }}
        />
      )}
      {beside && (
        <Form.Check
          className="mb-3"
          id="step-with-previous"
          label={`At the same time as ${called(beside)}`}
          disabled={readOnly}
          checked={step.data?.with_previous === true}
          onChange={(event) =>
            onSetData({ with_previous: event.target.checked || undefined })
          }
        />
      )}
      {exception && <ExceptionPath {...{ entry, steps, others, readOnly, onSetData }} />}
    </>
  );
}

/** What starts an exception path, and where it goes. */
function ExceptionPath({
  entry,
  steps,
  others,
  readOnly,
  onSetData,
}: StepRoutesProps & { others: CaptureStep[] }) {
  const { id, step } = entry;
  const top = steps.filter(({ depth }) => depth === 0);
  const path = exceptionPaths(top, new Set(steps.map((each) => each.id))).find((each) =>
    each.steps.some((one) => one.id === id)
  );
  const host = top.find((each) => each.id === path?.host);
  const starts = path?.steps[0].id === id && host && !isDecision(host.step);
  const impliedNext = impliedNextOf(steps, entry);
  const ends = path?.carriesOn && path.steps[path.steps.length - 1].id === id;

  return (
    <>
      {starts && <SetOffBy {...{ entry, host, readOnly, onSetData }} />}
      {!ends && (
        <RouteSelect
          id="step-then-to"
          label={isDecision(step) ? 'If yes, go to' : 'Then go to'}
          unsaid={impliedNext ? called(impliedNext) : 'The end'}
          value={thenToOf(step)}
          options={others}
          endsHere={impliedNext !== null}
          readOnly={readOnly}
          onChange={(target) => onSetData({ then_to: target })}
        />
      )}
    </>
  );
}

function SetOffBy({
  entry: { step },
  host,
  readOnly,
  onSetData,
}: Omit<StepRoutesProps, 'steps'> & { host: CaptureStep }) {
  // Waiting cannot fail; it can only go on too long.
  const isWait = kindOf(host.step) === 'wait';
  const said = triggerOf(step);
  const trigger = isWait && said === 'fails' ? 'late' : said;
  return (
    <>
      <Form.Group className="ws-field" controlId="step-trigger">
        <Form.Label>What goes wrong with “{nameOf(host)}”?</Form.Label>
        <Form.Select
          disabled={readOnly}
          value={trigger}
          onChange={(event) => onSetData({ trigger: event.target.value })}
        >
          {!isWait && <option value="fails">It fails</option>}
          <option value="late">It takes too long</option>
          <option value="message">A message arrives</option>
        </Form.Select>
      </Form.Group>
      <StepWords
        id="trigger_detail"
        label={trigger === 'late' ? 'After how long?' : 'In a few words'}
        placeholder={TRIGGER_EXAMPLES[trigger]}
        {...{ step, readOnly, onSetData }}
      />
      {trigger !== 'fails' && !isWait && (
        <Form.Check
          className="mb-3"
          id="step-carries-on"
          label={`“${nameOf(host)}” carries on meanwhile`}
          disabled={readOnly}
          checked={step.data?.carries_on === true}
          onChange={(event) =>
            onSetData({ carries_on: event.target.checked || undefined })
          }
        />
      )}
    </>
  );
}

const nameOf = ({ step }: CaptureStep) => step.label.trim() || 'The step above';

const TRIGGER_EXAMPLES = {
  fails: 'Such as: Details are wrong',
  late: 'Such as: 2 days',
  message: 'Such as: Order cancelled',
};

/** Whether a step is done more than once. */
function Repeats({ entry: { step }, readOnly, onSetData }: Omit<StepRoutesProps, 'steps'>) {
  const loop = step.data?.loop;
  const repeats = loop === 'simple' || loop === 'multi_instance' ? loop : '';
  return (
    <>
      <Form.Group className="ws-field" controlId="step-repeats">
        <Form.Label>Does it repeat?</Form.Label>
        <Form.Select
          disabled={readOnly}
          value={repeats}
          onChange={(event) => onSetData({ loop: event.target.value || undefined })}
        >
          <option value="">No</option>
          <option value="simple">Until something is true</option>
          <option value="multi_instance">Once for each thing</option>
        </Form.Select>
      </Form.Group>
      {repeats && (
        <StepWords
          id="repeats_for"
          label={repeats === 'simple' ? 'Until what?' : 'For each what?'}
          placeholder={repeats === 'simple' ? 'Such as: It balances' : 'Such as: Invoice'}
          {...{ step, readOnly, onSetData }}
        />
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
