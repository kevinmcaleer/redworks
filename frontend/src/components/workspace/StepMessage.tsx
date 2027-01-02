import { Form } from 'react-bootstrap';
import { OUTLINE_FIELD } from '../../hooks/useUndoKeys';
import type { DiscoveryActivity } from '../../services/api';
import { waitsForArrival } from '../../utils/capture';
import { kindOf } from '../../utils/stepKinds';

export type SetData = (change: NonNullable<DiscoveryActivity['data']>) => void;

/** What a wait is waiting for, and who outside is at the other end of a message. */
function StepMessage({
  step,
  readOnly,
  onSetData,
}: {
  step: DiscoveryActivity;
  readOnly: boolean;
  onSetData: SetData;
}) {
  const kind = kindOf(step);
  const waits = kind === 'wait';
  const arrives = waits && waitsForArrival(step);
  return (
    <>
      {waits && (
        <Form.Group className="ws-field" controlId="step-waits-for">
          <Form.Label>What is it waiting for?</Form.Label>
          <Form.Select
            disabled={readOnly}
            value={arrives ? 'message' : ''}
            onChange={(event) =>
              onSetData({ waits_for: event.target.value || undefined })
            }
          >
            <option value="">Time to pass, or a date</option>
            <option value="message">Something to arrive</option>
          </Form.Select>
        </Form.Group>
      )}
      {(arrives || kind === 'message') && (
        <StepWords
          id="external_participant"
          label={
            arrives
              ? 'Who outside the organisation is it from?'
              : 'Who outside the organisation is it sent to?'
          }
          placeholder="Nobody: it stays inside"
          {...{ step, readOnly, onSetData }}
        />
      )}
    </>
  );
}

/** One of a step's settings that is a few words. */
export function StepWords({
  id,
  label,
  placeholder,
  step,
  readOnly,
  onSetData,
}: {
  /** Where it is kept in the step's data. */
  id: string;
  label: string;
  placeholder: string;
  step: DiscoveryActivity;
  readOnly: boolean;
  onSetData: SetData;
}) {
  const said = step.data?.[id];
  return (
    <Form.Group className="ws-field" controlId={`step-${id}`}>
      <Form.Label>{label}</Form.Label>
      <Form.Control
        {...OUTLINE_FIELD}
        maxLength={255}
        readOnly={readOnly}
        placeholder={readOnly ? 'Not said' : placeholder}
        value={typeof said === 'string' ? said : ''}
        onChange={(event) => onSetData({ [id]: event.target.value || undefined })}
      />
    </Form.Group>
  );
}

export default StepMessage;
