import { Button } from 'react-bootstrap';
import { isException, type CaptureStep } from '../../utils/capture';
import {
  doneWhenOf,
  instructionsOf,
  isSaid,
  isUnwritten,
  nameOfWay,
  type Way,
} from '../../utils/procedure';
import Callout from './Callout';
import GrowingText from './GrowingText';
import { clearedBy } from './clearedBy';
import InstructionEditor, { type InstructionActions } from './InstructionEditor';
import Screenshot from './Screenshot';

interface ProcedureStepProps {
  entry: CaptureStep;
  ways: Way[];
  pictureUrl: (id: string) => string;
  /** The instruction whose screenshot is on its way up. */
  uploadingId: string | null;
  /** Left out when it can only be read. */
  actions?: InstructionActions;
  onFind: (stepId: string) => void;
  /** Open the process this step has of its own. */
  onOpenLinked?: (mapId: string) => void;
}

/** One step: what to do in it, and how to know it worked. */
function ProcedureStep({
  entry,
  ways,
  pictureUrl,
  uploadingId,
  actions,
  onFind,
  onOpenLinked,
}: ProcedureStepProps) {
  const { id, number, depth, step } = entry;
  const instructions = instructionsOf(step);
  const doneWhen = doneWhenOf(step);
  const below = step.linked_map_id;

  return (
    <section
      className={`proc-step${depth > 0 ? ' is-inside' : ''}`}
      data-step={id}
      aria-label={`Step ${number}`}
    >
      <header className="proc-step-head">
        <span className="proc-number">{number}</span>
        <h3>{step.label.trim() || 'Unnamed step'}</h3>
        <StepTags entry={entry} />
      </header>

      {isUnwritten(step) && (
        <p className="proc-unwritten">
          Nothing written yet.
          {actions && (
            <span className="d-print-none">
              {' '}
              Say what {step.participant ? `the ${step.participant}` : 'somebody'}{' '}
              clicks, types and checks.
            </span>
          )}
        </p>
      )}
      {below && onOpenLinked && (
        <p className="proc-unwritten d-print-none">
          This step has a process of its own.{' '}
          <Button variant="link" size="sm" onClick={() => onOpenLinked(below)}>
            Open it
          </Button>
        </p>
      )}

      <ol className="proc-instructions">
        {instructions.map((instruction, index) =>
          actions ? (
            <InstructionEditor
              key={instruction.id}
              stepId={id}
              number={`${number}.${index + 1}`}
              instruction={instruction}
              pictureUrl={pictureUrl}
              uploading={uploadingId === instruction.id}
              actions={actions}
            />
          ) : (
            isSaid(instruction) && (
              <li key={instruction.id}>
                <div className="proc-instruction">
                  <span className="proc-instruction-number">
                    {number}.{index + 1}
                  </span>
                  <span className="proc-text">{instruction.text}</span>
                </div>
                {instruction.picture && (
                  <Screenshot
                    number={`${number}.${index + 1}`}
                    url={pictureUrl(instruction.picture.id)}
                  />
                )}
                {instruction.warning && (
                  <Callout kind="warning">
                    <span className="proc-text">{instruction.warning}</span>
                  </Callout>
                )}
              </li>
            )
          )
        )}
      </ol>

      {actions && (
        <div className="proc-add">
          <Button
            variant="link"
            size="sm"
            data-focus={`add-instruction-${id}`}
            aria-label={`Add an instruction to step ${number}`}
            onClick={() => actions.add(id)}
          >
            + Instruction
          </Button>
          {doneWhen === undefined && (
            <Button
              variant="link"
              size="sm"
              aria-label={`Say when step ${number} is done`}
              onClick={() => actions.doneWhen(id, '')}
            >
              + Done when
            </Button>
          )}
        </div>
      )}

      {actions && doneWhen !== undefined && (
        <Callout kind="done" blank={!doneWhen}>
          <GrowingText
            label={`Step ${number} is done when`}
            focusKey={`done-${id}`}
            value={doneWhen}
            placeholder="How do you know it worked?"
            onChange={(value) => actions.doneWhen(id, value)}
            onKeyDown={clearedBy(() => actions.doneWhen(id, undefined), doneWhen)}
          />
        </Callout>
      )}
      {!actions && doneWhen && (
        <Callout kind="done">
          <span className="proc-text">{doneWhen}</span>
        </Callout>
      )}

      {ways.length > 1 && (
        <div className="proc-ways">
          {ways.map((way, index) => (
            <Button
              key={index}
              variant="outline-secondary"
              size="sm"
              disabled={!way.to}
              onClick={() => way.to && onFind(way.to.id)}
            >
              {nameOfWay(way, false)}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}

/** Who does a step, where, and whether it is off the usual path. */
export function StepTags({ entry: { step } }: { entry: CaptureStep }) {
  return (
    <span className="proc-tags">
      {isException(step) && (
        <span className="ws-tag is-warning">Only if something goes wrong</span>
      )}
      {step.participant && <span className="ws-tag is-info">{step.participant}</span>}
      {(step.systems ?? []).map((system) => (
        <span key={system} className="ws-tag is-plain">
          {system}
        </span>
      ))}
    </span>
  );
}

export default ProcedureStep;
