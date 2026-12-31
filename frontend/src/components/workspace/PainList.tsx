import { isUrgent, painLevel, type RankedPain } from '../../utils/painPoints';
import SidePanel from './SidePanel';

/** Every open pain point, worst first, each leading to its step. */
function PainList({
  pains,
  onOpenStep,
  onClose,
}: {
  pains: RankedPain[];
  onOpenStep: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <SidePanel title="Pain points, worst first" onClose={onClose}>
      {pains.map((pain) => (
        <button
          key={pain.problem.id}
          type="button"
          className="ws-pain"
          onClick={() => onOpenStep(pain.stepId)}
        >
          <span className="d-flex align-items-center gap-2 mb-1">
            <strong>{pain.rank}</strong>
            <span className={`ws-tag is-${isUrgent(pain.problem) ? 'danger' : 'warning'}`}>
              {painLevel(pain.problem)}
            </span>
          </span>
          {pain.problem.title}
          <span className="d-block text-muted mt-1">{pain.stepName || 'Unnamed step'}</span>
        </button>
      ))}
      {pains.length === 0 && (
        <p className="text-muted">
          None open. Click a step on the map to say what hurts there.
        </p>
      )}
    </SidePanel>
  );
}

export default PainList;
