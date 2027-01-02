import { Button } from 'react-bootstrap';
import { useMemo, useState } from 'react';
import { OUTLINE_FIELD } from '../../hooks/useUndoKeys';
import type { CatalogueKind } from '../../services/api';
import { isException, type CapturePhase, type CaptureStep } from '../../utils/capture';
import { hear, type Heard } from '../../utils/phrases';
import { kindName, kindOf } from '../../utils/stepKinds';
import { stepNotes } from '../../utils/stepNotes';
import StepSymbol from './StepSymbol';
import SymbolSample from './SymbolSample';

export interface CaptureActions {
  renameStep: (id: string, label: string) => void;
  /** Take a typed line to mean what it says about the step. */
  hearStep: (id: string, heard: Heard) => void;
  /** Go on to the next step, making one if there is none waiting. */
  nextStep: (id: string) => void;
  moveStep: (id: string, by: -1 | 1) => void;
  nestStep: (id: string, inwards: boolean) => void;
  removeStep: (id: string) => void;
  selectStep: (id: string) => void;
  openStep: (id: string) => void;
  /** Open the list for a cell, with the letter that opened it. */
  pick: (id: string, kind: CatalogueKind, anchor: HTMLElement, typed?: string) => void;
  /** Take the last answer out of a cell. */
  clearCell: (id: string, kind: CatalogueKind) => void;
  addStep: (phaseId: string) => void;
  renamePhase: (id: string, name: string) => void;
  /** Go from a phase's name to its first step. */
  enterPhase: (id: string) => void;
  removePhase: (id: string) => void;
  addPhase: () => void;
}

interface CaptureTableProps {
  phases: CapturePhase[];
  selectedId: string | null;
  /** Dim the steps that do not use this system. */
  highlight: string | null;
  gaps: string | null;
  actions: CaptureActions;
  onPaste: () => void;
  onHide: () => void;
  /** Rows for the processes this one picks up from, drawn above the phases. */
  before?: React.ReactNode;
  /** Rows for the processes this one hands over to, drawn below them. */
  after?: React.ReactNode;
  /** Steps still to be explained, while the procedure is showing. */
  unwritten?: ReadonlySet<string>;
  /** Link this process to another. */
  onLink?: () => void;
}

/**
 * Where a process is written down: what happens, who does it, in which system.
 *
 * Shaped like the notes of an interview, and worked entirely from the keyboard,
 * because the person using it is listening to someone at the same time. Boxes
 * carry a `data-focus` key so the workspace can send the caret to one.
 */
function CaptureTable({
  phases,
  selectedId,
  highlight,
  gaps,
  actions,
  onPaste,
  onHide,
  before,
  after,
  unwritten,
  onLink,
}: CaptureTableProps) {
  const notes = useMemo(
    () => stepNotes(phases.flatMap((phase) => phase.steps)),
    [phases]
  );
  return (
    <section className="ws-capture" aria-label="Capture">
      <div className="ws-bar">
        <h2 className="ws-title me-auto">Capture</h2>
        <Button variant="link" size="sm" onClick={onPaste}>
          Paste a list
        </Button>
        <Button variant="link" size="sm" onClick={onHide}>
          Hide
        </Button>
      </div>
      <div className="ws-rows">
        <div className="ws-row ws-row-head" aria-hidden="true">
          <span />
          <span>Step</span>
          <span>Who does it?</span>
          <span>Which system?</span>
          <span />
        </div>
        {before}
        {phases.map((phase) => (
          <div key={phase.id} role="group" aria-label={phase.name || 'Unnamed phase'}>
            <PhaseHeading
              phase={phase}
              removable={phases.length > 1}
              actions={actions}
            />
            {phase.steps.map((entry) => (
              <StepRow
                key={entry.id}
                entry={entry}
                selected={entry.id === selectedId}
                dimmed={
                  highlight !== null && !entry.step.systems?.includes(highlight)
                }
                unwritten={unwritten?.has(entry.id)}
                note={notes.get(entry.id)}
                actions={actions}
              />
            ))}
          </div>
        ))}
        {after}
        <div className="p-2 d-flex gap-2">
          <Button variant="outline-secondary" size="sm" onClick={actions.addPhase}>
            + Phase
          </Button>
          {onLink && (
            <Button variant="outline-secondary" size="sm" onClick={onLink}>
              + Link to another process
            </Button>
          )}
        </div>
      </div>
      <div className="ws-foot">
        {gaps && <div className="ws-gaps">{gaps}</div>}
        <kbd>Enter</kbd> next step <kbd>Tab</kbd> next box <kbd>Alt ↑↓</kbd> move{' '}
        <kbd>Alt →</kbd> part of the step above. End with <kbd>?</kbd> for a
        decision. Or type “If over £50,000, ask the director”, “Meanwhile, book the
        goods in”, “For each line, check the price” or “Wait 2 days”.
      </div>
    </section>
  );
}

function PhaseHeading({
  phase,
  removable,
  actions,
}: {
  phase: CapturePhase;
  removable: boolean;
  actions: CaptureActions;
}) {
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      actions.enterPhase(phase.id);
    }
    const empty = !phase.name && phase.steps.length === 0;
    if (event.key === 'Backspace' && empty && removable) {
      event.preventDefault();
      actions.removePhase(phase.id);
    }
  };

  return (
    <div className="ws-phase">
      <input
        {...OUTLINE_FIELD}
        data-focus={`phase-${phase.id}`}
        aria-label="Phase name"
        placeholder="Name this phase"
        value={phase.name}
        readOnly={phase.loose}
        onChange={(event) => actions.renamePhase(phase.id, event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <Button variant="link" size="sm" onClick={() => actions.addStep(phase.id)}>
        + Step
      </Button>
    </div>
  );
}

function StepRow({
  entry: { id, number, depth, step },
  selected,
  dimmed,
  unwritten = false,
  note,
  actions,
}: {
  entry: CaptureStep;
  selected: boolean;
  dimmed: boolean;
  unwritten?: boolean;
  /** When it happens, if it is not simply next. */
  note?: string;
  actions: CaptureActions;
}) {
  // Only while it is being typed: a name that was there already is a name.
  const [typing, setTyping] = useState(false);
  const heard = typing ? hear(step.label) : null;
  const accept = () => {
    if (heard) actions.hearStep(id, heard);
    setTyping(false);
  };
  const handleNameKey = (event: React.KeyboardEvent) => {
    const act = nameKeyAction(event, id, step.label, actions);
    if (!act) return;
    event.preventDefault();
    if (event.key === 'Enter') accept();
    act();
  };

  const exception = depth === 0 && isException(step);

  return (
    <div
      className={[
        'ws-row',
        exception && 'is-exception',
        selected && 'is-selected',
        dimmed && 'is-dimmed',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span
        className="ws-number"
        title={exception ? `${kindName(step)}, on an exception path` : kindName(step)}
      >
        {number}
        {kindOf(step) !== 'normal' && <StepSymbol kind={kindOf(step)} />}
        {exception && <span className="visually-hidden"> on an exception path</span>}
      </span>
      <span className="ws-step-name">
        <input
          {...OUTLINE_FIELD}
          data-focus={`step-${id}`}
          style={{ paddingLeft: `calc(var(--rw-space-2) + ${depth} * var(--rw-space-4))` }}
          aria-label={`Step ${number}`}
          placeholder={number === 1 ? 'What happens first?' : 'What happens next?'}
          title={step.label}
          value={step.label}
          maxLength={500}
          onChange={(event) => {
            setTyping(true);
            actions.renameStep(id, event.target.value);
          }}
          onKeyDown={handleNameKey}
          onFocus={() => actions.selectStep(id)}
          onBlur={() => setTyping(false)}
        />
        {unwritten && <span className="ws-tag is-warning">Not written</span>}
      </span>
      <AnswerCell
        id={id}
        kind="roles"
        answer={step.participant ?? ''}
        missing="Add role"
        label={`Who does step ${number}?`}
        actions={actions}
      />
      <AnswerCell
        id={id}
        kind="systems"
        answer={(step.systems ?? []).join(', ')}
        missing="Add system"
        label={`Which system for step ${number}?`}
        actions={actions}
      />
      <button
        type="button"
        className="ws-open"
        aria-label={`Details of step ${number}`}
        title="Kind of step, pain points, notes and branches"
        onClick={() => actions.openStep(id)}
      >
        ›
      </button>
      {heard ? (
        <div className="ws-row-note is-heard" aria-live="polite">
          <SymbolSample kind={heard.sample} />
          <span>{heard.says}</span>
          <kbd>Enter</kbd>
        </div>
      ) : (
        note && <div className="ws-row-note">{note}</div>
      )}
    </div>
  );
}

function nameKeyAction(
  event: React.KeyboardEvent,
  id: string,
  label: string,
  actions: CaptureActions
): (() => void) | undefined {
  if (event.key === 'Enter') return () => actions.nextStep(id);
  if (event.key === 'Backspace' && !label) return () => actions.removeStep(id);
  if (!event.altKey) return undefined;
  return {
    ArrowUp: () => actions.moveStep(id, -1),
    ArrowDown: () => actions.moveStep(id, 1),
    ArrowRight: () => actions.nestStep(id, true),
    ArrowLeft: () => actions.nestStep(id, false),
  }[event.key];
}

/** A cell that shows an answer and opens the list to change it. */
function AnswerCell({
  id,
  kind,
  answer,
  missing,
  label,
  actions,
}: {
  id: string;
  kind: CatalogueKind;
  answer: string;
  missing: string;
  label: string;
  actions: CaptureActions;
}) {
  // Typing over the cell starts a search, the way a spreadsheet cell does.
  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.key.length === 1 && event.key !== ' ' && plain) {
      event.preventDefault();
      actions.pick(id, kind, event.currentTarget, event.key);
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      actions.clearCell(id, kind);
    }
  };

  return (
    <button
      type="button"
      data-focus={`${kind}-${id}`}
      className={`ws-cell${answer ? '' : ' is-missing'}`}
      aria-haspopup="listbox"
      aria-label={`${label} ${answer || 'Not said yet'}`}
      onClick={(event) => actions.pick(id, kind, event.currentTarget)}
      onKeyDown={handleKeyDown}
    >
      {answer || missing}
    </button>
  );
}

export default CaptureTable;
