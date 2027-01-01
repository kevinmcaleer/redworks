import type { Procedure } from '../../services/api';
import { distinct, type CapturePhase } from '../../utils/capture';
import { isUnwritten, waysOn } from '../../utils/procedure';
import GrowingText from './GrowingText';
import type { InstructionActions } from './InstructionEditor';
import ProcedureFacts, { type Passing } from './ProcedureFacts';
import ProcedureStep from './ProcedureStep';

interface ProcedureDocumentProps {
  name: string;
  /** Where the process sits, for the top of a printed page. */
  where: string;
  /** Which version this is, for the same place. */
  edition: string;
  phases: CapturePhase[];
  procedure: Procedure;
  comesIn: Passing[];
  goesOut: Passing[];
  pictureUrl: (id: string) => string;
  uploadingId: string | null;
  /** Both left out when it can only be read. */
  actions?: InstructionActions;
  onChange?: (change: Partial<Procedure>, gesture: string) => void;
  onFind: (stepId: string) => void;
  onOpenLinked?: (mapId: string) => void;
}

/** The whole procedure on one page, to write, read or print. */
function ProcedureDocument({
  name,
  where,
  edition,
  phases,
  procedure,
  comesIn,
  goesOut,
  pictureUrl,
  uploadingId,
  actions,
  onChange,
  onFind,
  onOpenLinked,
}: ProcedureDocumentProps) {
  const entries = phases.flatMap((phase) => phase.steps);

  return (
    <article className="proc-document">
      <div className="proc-edition">
        <span>{where}</span>
        <span>{edition}</span>
      </div>
      <header className="proc-head">
        <h2>{name}</h2>
        <span className="text-muted d-print-none">{howMuchWritten(entries)}</span>
      </header>
      {onChange ? (
        <div className={procedure.purpose ? undefined : 'd-print-none'}>
          <GrowingText
            label="Purpose"
            value={procedure.purpose}
            placeholder="What is it for?"
            onChange={(purpose) => onChange({ purpose }, 'procedure-purpose')}
          />
        </div>
      ) : (
        procedure.purpose && <p className="proc-text">{procedure.purpose}</p>
      )}
      <ProcedureFacts
        procedure={procedure}
        comesIn={comesIn}
        goesOut={goesOut}
        roles={distinct(entries.map(({ step }) => step.participant))}
        onChange={onChange}
      />
      {phases.map((phase) => (
        <div key={phase.id}>
          {phases.length > 1 && phase.name && (
            <p className="proc-phase">{phase.name}</p>
          )}
          {phase.steps.map((entry) => (
            <ProcedureStep
              key={entry.id}
              entry={entry}
              ways={waysOn(entries, entry.id)}
              pictureUrl={pictureUrl}
              uploadingId={uploadingId}
              actions={actions}
              onFind={onFind}
              onOpenLinked={onOpenLinked}
            />
          ))}
        </div>
      ))}
      {actions && (
        <p className="proc-keys">
          <kbd>Enter</kbd> next instruction <kbd>Backspace</kbd> on an empty one
          removes it <kbd>Alt ↑↓</kbd> move. Paste a picture to add a screenshot, or a
          list to add an instruction for each line.
        </p>
      )}
    </article>
  );
}

/** Counts only the steps explained here, not those with steps or maps inside. */
function howMuchWritten(entries: CapturePhase['steps']): string {
  const toWrite = entries.filter(
    ({ step }) => step.label.trim() && !step.children.length && !step.linked_map_id
  );
  const left = toWrite.filter(({ step }) => isUnwritten(step)).length;
  if (left === 0) return toWrite.length > 0 ? 'Every step is written' : '';
  return `${toWrite.length - left} of ${toWrite.length} steps written`;
}

export default ProcedureDocument;
