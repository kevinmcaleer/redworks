import { Button, Form } from 'react-bootstrap';
import { OUTLINE_FIELD } from '../../hooks/useUndoKeys';
import type { Procedure } from '../../services/api';
import type { MapProblem } from '../../utils/bpmnCheck';
import { isDecision, isException, type CaptureStep } from '../../utils/capture';
import type { NewStep } from '../../utils/newStep';
import type { KeyEntry, SampleKind } from '../../utils/symbolKey';
import SidePanel from './SidePanel';
import SymbolSample from './SymbolSample';

/** The panels about the process map as a whole, rather than about one step. */

/** What the symbols on this map mean. */
export function SymbolKey({
  symbols,
  onClose,
}: {
  symbols: KeyEntry[];
  onClose: () => void;
}) {
  return (
    <SidePanel title="Symbols on this map" onClose={onClose}>
      <ul className="ws-key">
        {symbols.map(({ sample, name, means }) => (
          <li key={sample}>
            <SymbolSample kind={sample} />
            <span>
              <strong>{name}</strong>
              <small>{means}</small>
            </span>
          </li>
        ))}
      </ul>
    </SidePanel>
  );
}

/** What the map still needs before it is complete BPMN. */
export function BpmnCheck({
  problems,
  onFix,
  onClose,
}: {
  problems: MapProblem[];
  /** Absent when the map is only being read. */
  onFix?: (problem: MapProblem) => void;
  onClose: () => void;
}) {
  return (
    <SidePanel title="BPMN check" onClose={onClose}>
      {problems.length === 0 && (
        <p className="small">
          Nothing to fix. Every shape and line on this map is a BPMN 2.0 one. System
          labels, phases and ticks are Redworks additions, which the standard allows.
        </p>
      )}
      {problems.map((problem) => (
        <div key={`${problem.id} ${problem.fix}`} className="ws-below">
          <p>{problem.says}</p>
          {onFix && (
            <Button variant="outline-secondary" size="sm" onClick={() => onFix(problem)}>
              {problem.fix}
            </Button>
          )}
        </div>
      ))}
    </SidePanel>
  );
}

interface Choice {
  sample: SampleKind;
  name: string;
  hint: string;
  adds: NewStep;
}

const TASK: Choice = {
  sample: 'task',
  name: 'Another step',
  hint: 'Somebody does some work',
  adds: {},
};
const QUESTION: Choice = {
  sample: 'choice',
  name: 'A question',
  hint: 'The answer decides the route',
  adds: { subtype: 'decision' },
};
const SOMETIMES: Choice = {
  sample: 'choice',
  name: 'A step that’s sometimes needed',
  hint: 'Skipped the rest of the time',
  adds: { data: { optional: true } },
};
const TOGETHER: Choice = {
  sample: 'together',
  name: 'Something at the same time',
  hint: 'Both must finish before moving on',
  adds: { data: { with_previous: true } },
};
const WAIT: Choice = {
  sample: 'timer',
  name: 'A wait',
  hint: 'For time to pass, or something to arrive',
  adds: { subtype: 'wait' },
};
const TELL: Choice = {
  sample: 'send',
  name: 'Tell somebody',
  hint: 'Inside or outside the organisation',
  adds: { subtype: 'message' },
};
const WRONG: Choice = {
  sample: 'edge',
  name: 'What if it goes wrong?',
  hint: 'It fails, it’s late or it’s called off',
  adds: { exception: true },
};
const ON_NO: Choice = {
  sample: 'task',
  name: 'What happens on “no”',
  hint: 'Drawn off the main route',
  adds: { exception: true },
};

/** What can come after a step: nothing runs beside a question or an exception. */
function choicesAfter({ step }: CaptureStep): Choice[] {
  if (isException(step)) return [TASK, QUESTION, WAIT, TELL];
  if (isDecision(step)) return [TASK, QUESTION, SOMETIMES, WAIT, TELL, ON_NO];
  return [TASK, QUESTION, SOMETIMES, TOGETHER, WAIT, TELL, WRONG];
}

/** "What happens next?", answered in plain words. */
export function WhatNext({
  entry,
  onAdd,
  onEnd,
  onClose,
}: {
  entry: CaptureStep;
  onAdd: (next: NewStep) => void;
  onEnd: () => void;
  onClose: () => void;
}) {
  return (
    <SidePanel title="What happens next?" onClose={onClose}>
      <p className="text-muted small">After “{entry.step.label.trim() || 'this step'}”</p>
      <div className="ws-key">
        {choicesAfter(entry).map(({ sample, name, hint, adds }, index) => (
          <button
            key={name}
            type="button"
            autoFocus={index === 0}
            onClick={() => onAdd(adds)}
          >
            <SymbolSample kind={sample} />
            <span>
              <strong>{name}</strong>
              <small>{hint}</small>
            </span>
          </button>
        ))}
        <button type="button" onClick={onEnd}>
          <SymbolSample kind="end" />
          <span>
            <strong>
              {isException(entry.step) ? 'It ends here' : 'It ends, or hands over'}
            </strong>
            <small>
              {isException(entry.step)
                ? 'Nothing comes after this'
                : 'Finish here, or start another process'}
            </small>
          </span>
        </button>
      </div>
    </SidePanel>
  );
}

interface EndsProps {
  procedure: Procedure;
  readOnly: boolean;
  onChange: (change: Partial<Procedure>, gesture: string) => void;
  /** Link to another process, when there are others to link to. */
  onLink?: () => void;
  onClose: () => void;
}

/** What starts the process, which decides what is in its first circle. */
export function StartPanel({ procedure, readOnly, onChange, onLink, onClose }: EndsProps) {
  const kind = procedure.start_kind ?? '';
  return (
    <SidePanel title="How does it start?" onClose={onClose}>
      <Form.Group className="ws-field" controlId="start-kind">
        <Form.Label>What sets it off?</Form.Label>
        <Form.Select
          value={kind}
          disabled={readOnly}
          onChange={(event) =>
            onChange(
              { start_kind: event.target.value as Procedure['start_kind'] },
              'start-kind'
            )
          }
        >
          <option value="">Somebody decides to start</option>
          <option value="message">Something arrives</option>
          <option value="timer">A time or date</option>
        </Form.Select>
      </Form.Group>
      <Words
        id="start_name"
        label="In a few words"
        placeholder={START_EXAMPLES[kind]}
        {...{ procedure, readOnly, onChange }}
      />
      {kind === 'message' && (
        <Words
          id="start_party"
          label="Who outside the organisation is it from?"
          placeholder="Nobody: it comes from inside"
          {...{ procedure, readOnly, onChange }}
        />
      )}
      {onLink && !readOnly && (
        <Button variant="outline-secondary" size="sm" onClick={onLink}>
          It picks up from another process
        </Button>
      )}
    </SidePanel>
  );
}

const START_EXAMPLES = {
  '': 'Such as: Somebody asks for leave',
  message: 'Such as: Invoice arrives',
  timer: 'Such as: First Monday of the month',
};

export function EndPanel({ procedure, readOnly, onChange, onLink, onClose }: EndsProps) {
  return (
    <SidePanel title="How does it end?" onClose={onClose}>
      <Words
        id="end_name"
        label="In a few words"
        placeholder="Such as: Supplier paid"
        {...{ procedure, readOnly, onChange }}
      />
      {onLink && !readOnly && (
        <Button variant="outline-secondary" size="sm" onClick={onLink}>
          It hands over to another process
        </Button>
      )}
    </SidePanel>
  );
}

function Words({
  id,
  label,
  placeholder,
  procedure,
  readOnly,
  onChange,
}: Omit<EndsProps, 'onClose' | 'onLink'> & {
  id: 'start_name' | 'start_party' | 'end_name';
  label: string;
  placeholder: string;
}) {
  return (
    <Form.Group className="ws-field" controlId={id}>
      <Form.Label>{label}</Form.Label>
      <Form.Control
        {...OUTLINE_FIELD}
        value={procedure[id] ?? ''}
        maxLength={255}
        readOnly={readOnly}
        placeholder={readOnly ? 'Not said' : placeholder}
        onChange={(event) => onChange({ [id]: event.target.value }, id)}
      />
    </Form.Group>
  );
}
