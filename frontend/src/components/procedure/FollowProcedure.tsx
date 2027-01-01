import { useEffect, useRef } from 'react';
import { Button, Form } from 'react-bootstrap';
import type { Following } from '../../hooks/usePlaceInProcedure';
import type { CaptureStep } from '../../utils/capture';
import {
  doneWhenOf,
  instructionsOf,
  isSaid,
  nameOfWay,
  questionAt,
  waysOn,
} from '../../utils/procedure';
import Callout from './Callout';
import type { Passing } from './ProcedureFacts';
import { StepTags } from './ProcedureStep';
import Screenshot from './Screenshot';

interface FollowProcedureProps {
  name: string;
  entries: CaptureStep[];
  following: Following;
  goesOut: Passing[];
  pictureUrl: (id: string) => string;
  /** What leaving goes back to: writing it, or reading it. */
  leaveLabel: string;
  onLeave: () => void;
}

/** One step at a time, for somebody doing the work as they read. */
function FollowProcedure({
  name,
  entries,
  following,
  goesOut,
  pictureUrl,
  leaveLabel,
  onLeave,
}: FollowProcedureProps) {
  const { now, finished } = following;
  const at = entries.findIndex((entry) => entry.id === now?.id);

  return (
    <section className="proc-follow" aria-label={`Following ${name}`}>
      <div className="ws-bar">
        <h2 className="ws-title">{name}</h2>
        <span className="ws-bar-hint" role="status">
          {finished ? 'Finished' : `Step ${at + 1} of ${entries.length}`}
        </span>
        <Button variant="link" size="sm" onClick={following.restart}>
          Start again
        </Button>
        <Button variant="outline-secondary" size="sm" onClick={onLeave}>
          {leaveLabel}
        </Button>
      </div>
      <div className="proc-follow-body">
        <StepRail entries={entries} following={following} />
        <div className="proc-now">
          {finished ? (
            <AllDone goesOut={goesOut} onRestart={following.restart} />
          ) : (
            now && (
              <StepNow
                key={now.id}
                entry={now}
                entries={entries}
                following={following}
                pictureUrl={pictureUrl}
              />
            )
          )}
        </div>
      </div>
    </section>
  );
}

function StepRail({
  entries,
  following,
}: {
  entries: CaptureStep[];
  following: Following;
}) {
  return (
    <nav className="proc-rail" aria-label="Steps">
      {entries.map(({ id, number, depth, step }) => {
        const done = following.isDone(id);
        const here = !following.finished && following.now?.id === id;
        return (
          <button
            key={id}
            type="button"
            className={`proc-rail-step${depth > 0 ? ' is-inside' : ''}`}
            aria-current={here ? 'step' : undefined}
            onClick={() => following.jump(id)}
          >
            <span className={`proc-rail-mark${done ? ' is-done' : ''}`} aria-hidden>
              {done ? '✓' : number}
            </span>
            <span>
              {step.label.trim() || 'Unnamed step'}
              {done && <span className="visually-hidden"> (done)</span>}
              <small>{step.participant}</small>
            </span>
          </button>
        );
      })}
      <p>
        Ticks are your own place marker. Nobody else sees them and nothing is recorded.
      </p>
    </nav>
  );
}

function StepNow({
  entry,
  entries,
  following,
  pictureUrl,
}: {
  entry: CaptureStep;
  entries: CaptureStep[];
  following: Following;
  pictureUrl: (id: string) => string;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Each step starts at its top, for the eye and for a screen reader.
  useEffect(() => headingRef.current?.focus(), []);

  const { id, number, step } = entry;
  const instructions = instructionsOf(step);
  const ways = waysOn(entries, id);
  const question = questionAt(entries, id);
  const doneWhen = doneWhenOf(step);
  const handover = handoverNotice(following.cameFrom, entry);

  return (
    <>
      {handover && (
        <p className="proc-handover" role="note">
          {handover}
        </p>
      )}
      <StepTags entry={entry} />
      <h3 ref={headingRef} tabIndex={-1}>
        {number}. {step.label.trim() || 'Unnamed step'}
      </h3>
      {!instructions.some(isSaid) && (
        <p className="text-muted">
          {step.children.length > 0
            ? 'This is done in the steps that follow.'
            : 'No instructions have been written for this step yet.'}
        </p>
      )}
      {instructions.map(
        (instruction, index) =>
          isSaid(instruction) && (
            <div key={instruction.id}>
              <Form.Check
                id={`tick-${instruction.id}`}
                className="proc-tick"
                checked={following.isTicked(instruction.id)}
                onChange={() => following.tick(instruction.id)}
                label={instruction.text || 'Do what the screenshot shows'}
              />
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
            </div>
          )
      )}
      {doneWhen && (
        <Callout kind="done">
          <span className="proc-text">{doneWhen}</span>
        </Callout>
      )}
      {/* A decision's own heading has asked already. */}
      {question && question !== step.label.trim() && <p className="proc-question">{question}</p>}
      <div className="proc-onward">
        {ways.map((way, index) => (
          <Button
            key={index}
            size="lg"
            variant={way.exception || index > 0 ? 'outline-secondary' : 'primary'}
            onClick={() => following.take(way)}
          >
            {nameOfWay(way, ways.length === 1)}
          </Button>
        ))}
      </div>
    </>
  );
}

function handoverNotice(from: CaptureStep | null, to: CaptureStep): string | null {
  const before = from?.step.participant?.trim();
  const after = to.step.participant?.trim();
  if (!before || !after || before === after) return null;
  return `Hand over here. The ${before} did the last step, and the ${after} does this one.`;
}

function AllDone({
  goesOut,
  onRestart,
}: {
  goesOut: Passing[];
  onRestart: () => void;
}) {
  return (
    <>
      <h3>All done</h3>
      {goesOut.map(({ key, what, name }) => (
        <p key={key}>
          {what || 'It'} now goes to <strong>{name}</strong>.
        </p>
      ))}
      <div className="proc-onward">
        <Button size="lg" onClick={onRestart}>
          Start again
        </Button>
      </div>
    </>
  );
}

export default FollowProcedure;
