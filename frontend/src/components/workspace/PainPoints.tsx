import { useState } from 'react';
import { Button } from 'react-bootstrap';
import type { Problem, ProblemCreate } from '../../services/api';
import {
  FREQUENCIES,
  isUrgent,
  painLevel,
  RESOLVED,
  SEVERITIES,
} from '../../utils/painPoints';

interface PainPointsProps {
  problems: Problem[];
  readOnly: boolean;
  /** What is typed but not added yet. */
  draft: string;
  onDraft: (draft: string) => void;
  onAdd: (problem: ProblemCreate) => Promise<void>;
  onResolve: (problem: Problem, resolved: boolean) => void;
  onRemove: (problem: Problem) => void;
}

/** What hurts at one step, and a way to say so. */
function PainPoints({
  problems,
  readOnly,
  draft,
  onDraft,
  onAdd,
  onResolve,
  onRemove,
}: PainPointsProps) {
  const [severity, setSeverity] = useState('medium');
  const [frequency, setFrequency] = useState('occasional');
  const [adding, setAdding] = useState(false);

  const add = async () => {
    setAdding(true);
    try {
      await onAdd({ title: draft.trim(), severity, frequency });
      onDraft('');
    } finally {
      setAdding(false);
    }
  };

  return (
    <fieldset className="ws-field">
      <legend>What hurts here?</legend>
      {problems.length === 0 && readOnly && <p className="text-muted">Nothing recorded.</p>}
      {problems.map((problem) => (
        <PainPoint
          key={problem.id}
          problem={problem}
          readOnly={readOnly}
          onResolve={onResolve}
          onRemove={onRemove}
        />
      ))}
      {!readOnly && (
        <textarea
          className="form-control"
          rows={2}
          maxLength={255}
          placeholder="Describe a pain point"
          aria-label="Describe a pain point"
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
        />
      )}
      {draft.trim() && (
        <>
          <Scale label="How bad?" options={SEVERITIES} value={severity} onChange={setSeverity} />
          <Scale
            label="How often?"
            options={FREQUENCIES}
            value={frequency}
            onChange={setFrequency}
          />
          <Button
            variant="outline-secondary"
            disabled={adding}
            onClick={() => void add()}
          >
            Add pain point
          </Button>
        </>
      )}
    </fieldset>
  );
}

function PainPoint({
  problem,
  readOnly,
  onResolve,
  onRemove,
}: Pick<PainPointsProps, 'readOnly' | 'onResolve' | 'onRemove'> & { problem: Problem }) {
  const resolved = problem.status === RESOLVED;
  const tone = resolved ? 'success' : isUrgent(problem) ? 'danger' : 'warning';
  return (
    <div className={`ws-pain${resolved ? ' is-resolved' : ''}`}>
      {problem.title}
      <div className="d-flex align-items-center gap-2 mt-2">
        <span className={`ws-tag is-${tone} me-auto`}>
          {resolved ? 'Resolved' : painLevel(problem)}
        </span>
        {!readOnly && (
          <>
            <Button
              variant="link"
              size="sm"
              className="p-0"
              onClick={() => onResolve(problem, !resolved)}
            >
              {resolved ? 'Reopen' : 'Resolve'}
            </Button>
            <Button
              variant="link"
              size="sm"
              className="p-0"
              onClick={() => onRemove(problem)}
            >
              Remove
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function Scale({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <span className="ws-scale-label">{label}</span>
      <div className="btn-group w-100" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <Button
            key={option.value}
            size="sm"
            role="radio"
            variant="outline-secondary"
            className="px-1"
            active={option.value === value}
            aria-checked={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

export default PainPoints;
