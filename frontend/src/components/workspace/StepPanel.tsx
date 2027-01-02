import { Button, Form } from 'react-bootstrap';
import { OUTLINE_FIELD } from '../../hooks/useUndoKeys';
import type { CatalogueKind, DiscoveryActivity } from '../../services/api';
import { isToConfirm, type CaptureStep } from '../../utils/capture';
import StepDocuments from './StepDocuments';
import SidePanel from './SidePanel';
import StepKindPicker from './StepKindPicker';
import { drawnAs } from '../../utils/symbolKey';
import StepMessage from './StepMessage';
import StepRoutes from './StepRoutes';

interface StepPanelProps {
  entry: CaptureStep;
  /** Everything in the process, for where a line can go. */
  steps: CaptureStep[];
  readOnly: boolean;
  onChange: (
    change: (step: DiscoveryActivity) => Partial<DiscoveryActivity>,
    gesture: string
  ) => void;
  onPick: (kind: CatalogueKind, anchor: HTMLElement) => void;
  /** Choose what comes after this step. */
  onNext: () => void;
  onDelete: () => void;
  onOpenDetails: () => void;
  /** Present when the step is another process. */
  onOpenLinked?: () => void;
  /** The name of that process, when it is known. */
  linkedName?: string;
  /** Start a map of what happens inside this step. */
  onCreateBelow?: () => void;
  onClose: () => void;
  /** The pain points section, which saves on its own. */
  children: React.ReactNode;
}

/** Everything about one step that does not fit in a table row. */
function StepPanel({
  entry,
  steps,
  readOnly,
  onChange,
  onPick,
  onNext,
  onDelete,
  onOpenDetails,
  onOpenLinked,
  linkedName,
  onCreateBelow,
  onClose,
  children,
}: StepPanelProps) {
  const { id, number, step } = entry;
  const setData = (change: NonNullable<DiscoveryActivity['data']>) =>
    onChange(
      (current) => ({ data: { ...current.data, ...change } }),
      `${Object.keys(change).join()}-${id}`
    );

  return (
    <SidePanel title={`Step ${number}`} onClose={onClose}>
      <Form.Group className="ws-field" controlId="step-label">
        <Form.Label>What happens?</Form.Label>
        <Form.Control
          as="textarea"
          rows={2}
          maxLength={500}
          {...OUTLINE_FIELD}
          data-focus="panel-label"
          readOnly={readOnly}
          value={step.label}
          onChange={(event) => {
            const label = event.target.value.replace(/\n/g, ' ');
            onChange(() => ({ label }), `label-${id}`);
          }}
        />
      </Form.Group>
      {step.subtype !== 'subprocess' && (
        <StepKindPicker
          step={step}
          readOnly={readOnly}
          onPick={(kind) => onChange(() => ({ subtype: kind }), 'kind')}
        />
      )}
      <StepMessage step={step} readOnly={readOnly} onSetData={setData} />
      {entry.depth === 0 && (
        <p className="ws-drawn">
          Drawn as {drawnAs(steps.filter(({ depth }) => depth === 0), entry)}
        </p>
      )}
      <PanelAnswer
        label="Who does it?"
        kind="roles"
        answer={step.participant ?? ''}
        readOnly={readOnly}
        onPick={onPick}
      />
      <PanelAnswer
        label="Which system?"
        kind="systems"
        answer={(step.systems ?? []).join(', ')}
        readOnly={readOnly}
        onPick={onPick}
      />
      <StepDocuments step={step} readOnly={readOnly} onChange={onChange} onPick={onPick} />
      <StepRoutes
        entry={entry}
        steps={steps}
        readOnly={readOnly}
        onSetData={setData}
      />
      {!readOnly && entry.depth === 0 && (
        <div className="ws-field">
          <Button variant="outline-secondary" size="sm" onClick={onNext}>
            What happens next?
          </Button>
        </div>
      )}
      {children}
      <Form.Group className="ws-field" controlId="step-notes">
        <Form.Label>Notes</Form.Label>
        <Form.Control
          as="textarea"
          rows={3}
          {...OUTLINE_FIELD}
          placeholder="Workarounds, exceptions, timings"
          readOnly={readOnly}
          value={step.description ?? ''}
          onChange={(event) => {
            const description = event.target.value;
            onChange(() => ({ description }), `notes-${id}`);
          }}
        />
      </Form.Group>
      <Form.Check
        className="mb-3"
        id="step-to-confirm"
        label="Still to confirm"
        disabled={readOnly}
        checked={isToConfirm(step)}
        onChange={(event) => setData({ to_confirm: event.target.checked || undefined })}
      />
      {(onOpenLinked || onCreateBelow) && (
        <div className="ws-below">
          <span className="ws-below-title">The level below</span>
          {onOpenLinked ? (
            <>
              <p>
                This step has a map of its own{linkedName ? `: ${linkedName}` : ''}.
              </p>
              <Button variant="outline-primary" size="sm" onClick={onOpenLinked}>
                Open the map below
              </Button>
            </>
          ) : (
            <>
              <p>Is this step hiding too much? Give it a map of its own.</p>
              <Button variant="outline-secondary" size="sm" onClick={onCreateBelow}>
                Create a map below this step
              </Button>
            </>
          )}
        </div>
      )}
      <div className="d-flex flex-wrap gap-2">
        {!readOnly && (
          <>
            <Button variant="outline-secondary" size="sm" onClick={onOpenDetails}>
              More details
            </Button>
            <Button variant="outline-danger" size="sm" onClick={onDelete}>
              Delete step
            </Button>
          </>
        )}
      </div>
    </SidePanel>
  );
}

function PanelAnswer({
  label,
  kind,
  answer,
  readOnly,
  onPick,
}: {
  label: string;
  kind: CatalogueKind;
  answer: string;
  readOnly: boolean;
  onPick: (kind: CatalogueKind, anchor: HTMLElement) => void;
}) {
  return (
    <div className="ws-field">
      <span className="form-label">{label}</span>
      <button
        type="button"
        data-focus={`panel-${kind}`}
        className="form-control text-start"
        aria-haspopup="listbox"
        aria-label={`${label} ${answer || 'Not said yet'}`}
        disabled={readOnly}
        onClick={(event) => onPick(kind, event.currentTarget)}
      >
        {answer || <span className="text-muted">Not said yet</span>}
      </button>
    </div>
  );
}

export default StepPanel;
