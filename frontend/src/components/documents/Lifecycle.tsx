import { useState } from 'react';
import { Button } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import type { DocumentAction, DocumentStep } from '../../services/api';
import { plural } from '../../utils/capture';
import {
  emptyStage,
  STAGES,
  stageState,
  stepPath,
  type DocumentSheet,
  type Gap,
} from '../../utils/documents';
import { VERBS } from '../../utils/stepDocuments';
import ActionIcon from './ActionIcon';
import ChooseStep from './ChooseStep';

interface LifecycleProps {
  sheet: DocumentSheet;
  /** The processes a missing step can be chosen from. None when reading only. */
  processes: { id: string; name: string }[];
  processName: (step: DocumentStep) => string;
  onChoose: (mapId: string, stepId: string, action: DocumentAction) => Promise<void>;
}

function Summary({ sheet }: { sheet: DocumentSheet }) {
  const missing = sheet.gaps.filter((gap) => gap.action).length;
  if (sheet.steps.length === 0) {
    return <span className="ws-tag is-plain">No step uses this document yet</span>;
  }
  return missing > 0 ? (
    <span className="ws-tag is-warning">{plural(missing, 'missing step')}</span>
  ) : (
    <span className="ws-tag is-success">No missing steps</span>
  );
}

/**
 * A document's life, from created to destroyed, with the steps that do each
 * part of it. A part that should happen and has no step stands out.
 */
function Lifecycle({ sheet, processes, processName, onChoose }: LifecycleProps) {
  const [fixing, setFixing] = useState<string | null>(null);
  const needsAgain = sheet.gaps.some((gap) => gap.after);

  const missing = (gap: Gap & { action: DocumentAction }) => (
    <div key={gap.title} className="doc-missing">
      <span>
        {gap.after
          ? `Not approved again after “${gap.after.label || 'Unnamed step'}”`
          : `No step ${VERBS[gap.action]} it`}
      </span>
      {processes.length > 0 &&
        (fixing === gap.title ? (
          <ChooseStep
            processes={processes}
            initialProcess={gap.after?.map_id}
            onCancel={() => setFixing(null)}
            onChoose={async (mapId, stepId) => {
              await onChoose(mapId, stepId, gap.action);
              setFixing(null);
            }}
          />
        ) : (
          <Button size="sm" variant="outline-secondary" onClick={() => setFixing(gap.title)}>
            Choose a step
          </Button>
        ))}
    </div>
  );

  return (
    <section className="doc-life" aria-labelledby="doc-life-title">
      <div className="doc-life-head">
        <h2 id="doc-life-title" className="ws-title">
          Life cycle
        </h2>
        <Summary sheet={sheet} />
      </div>
      <div className="doc-life-scroll">
        <ol className="doc-stages-row">
          {STAGES.map(({ action, name }) => {
            const state = stageState(sheet, action);
            const gaps = sheet.gaps.filter(
              (gap): gap is Gap & { action: DocumentAction } => gap.action === action,
            );
            const steps = sheet.steps
              .map((step, index) => ({ step, number: index + 1 }))
              .filter(({ step }) => step.action === action);
            return (
              <li key={action} className={`doc-stage is-${state}`}>
                {action === 'update' && sheet.isRevised && (
                  <span className={`doc-loop${needsAgain ? ' is-missing' : ''}`}>
                    <span>{needsAgain ? 'Needs approving again' : 'Approved again'}</span>
                  </span>
                )}
                <span className="doc-stage-mark">
                  <ActionIcon action={action} size={20} />
                </span>
                <h3>{name}</h3>
                {steps.map(({ step, number }) => (
                  <Link key={step.node_id} className="doc-card" to={stepPath(step)}>
                    <strong>{processName(step)}</strong>
                    <span>
                      {number}. {step.label || 'Unnamed step'}
                    </span>
                    <span className="text-muted">{step.role ?? 'Nobody named'}</span>
                  </Link>
                ))}
                {gaps.map(missing)}
                {steps.length === 0 && gaps.length === 0 && (
                  <p>{emptyStage(sheet.record, action)}</p>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

export default Lifecycle;
