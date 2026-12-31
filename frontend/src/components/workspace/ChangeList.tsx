import { plural } from '../../utils/capture';
import type { Comparison, StepChange } from '../../utils/compareStates';
import SidePanel from './SidePanel';

const KINDS = {
  new: { label: 'New', tone: 'info' },
  changed: { label: 'Changed', tone: 'warning' },
  removed: { label: 'Removed', tone: 'danger' },
} as const;

/** What the future state does differently, and which pain points that settles. */
function ChangeList({
  comparison: { steps, pains },
  onOpenStep,
  onClose,
}: {
  comparison: Comparison;
  onOpenStep: (id: string) => void;
  onClose: () => void;
}) {
  const settled = pains.filter((fate) => fate.resolved).length;
  return (
    <SidePanel title="What changed" onClose={onClose}>
      {steps.length === 0 && (
        <p className="text-muted">
          Nothing yet. This starts as a copy of the current state. Change a step, its
          role or its systems and it is listed here.
        </p>
      )}
      {steps.map((change, index) => (
        <Row
          key={change.stepId ?? `removed-${index}`}
          stepId={change.stepId}
          onOpenStep={onOpenStep}
        >
          <ChangeBody change={change} />
        </Row>
      ))}

      {pains.length > 0 && (
        <>
          <h3 className="ws-title mt-3 mb-2">
            {settled} of {plural(pains.length, 'pain point')} resolved
          </h3>
          {pains.map(({ pain, resolved, stepId }) => (
            <Row key={pain.problem.id} stepId={stepId} onOpenStep={onOpenStep}>
              <span className={`ws-tag is-${resolved ? 'success' : 'warning'} mb-1`}>
                {resolved ? 'Resolved' : 'Still open'}
              </span>
              <span className="d-block">{pain.problem.title}</span>
              <span className="d-block text-muted mt-1">
                {stepId ? pain.stepName : `${pain.stepName} (step removed)`}
              </span>
            </Row>
          ))}
          <p className="text-muted small">
            Open a step to mark its pain points as resolved. Removing a step resolves
            the ones on it.
          </p>
        </>
      )}
    </SidePanel>
  );
}

function ChangeBody({ change }: { change: StepChange }) {
  const { label, tone } = KINDS[change.kind];
  return (
    <>
      <span className={`ws-tag is-${tone} mb-1`}>{label}</span>
      <span className="d-block">{change.label}</span>
      {change.details.map((detail) => (
        <span key={detail} className="d-block text-muted mt-1">
          {detail}
        </span>
      ))}
    </>
  );
}

/** A card that leads to its step, while there is one to lead to. */
function Row({
  stepId,
  onOpenStep,
  children,
}: {
  stepId: string | null;
  onOpenStep: (id: string) => void;
  children: React.ReactNode;
}) {
  if (!stepId) return <div className="ws-pain">{children}</div>;
  return (
    <button type="button" className="ws-pain" onClick={() => onOpenStep(stepId)}>
      {children}
    </button>
  );
}

export default ChangeList;
