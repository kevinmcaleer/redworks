import type { StepKind } from '../../utils/stepKinds';

const TOOTH_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

/** BPMN's own marks where it has one. It has none for a check, so that is a tick. */
const DRAWINGS: Record<StepKind, React.ReactNode> = {
  normal: <rect x="1.5" y="3.5" width="13" height="9" rx="2" />,
  decision: <path d="M8 1.5 14.5 8 8 14.5 1.5 8z" />,
  check: (
    <>
      <rect x="2" y="2" width="12" height="12" rx="2" />
      <path d="m5 8.2 2.2 2.3L11 5.8" />
    </>
  ),
  wait: (
    <>
      <circle cx="8" cy="8" r="6.3" />
      <path d="M8 4.2V8l2.6 1.6" />
    </>
  ),
  service: (
    <>
      <circle cx="8" cy="8" r="4.3" />
      <circle cx="8" cy="8" r="1.4" />
      {TOOTH_ANGLES.map((angle) => (
        <path key={angle} d="M8 3.7V1.5" transform={`rotate(${angle} 8 8)`} />
      ))}
    </>
  ),
  message: (
    <>
      <rect x="1.5" y="3" width="13" height="10" rx="1" />
      <path d="m2 4 6 4.8L14 4" />
    </>
  ),
};

/** The small drawing that says what kind of step this is. */
function StepSymbol({ kind }: { kind: StepKind }) {
  return (
    <svg className="ws-symbol" viewBox="0 0 16 16" aria-hidden="true">
      {DRAWINGS[kind]}
    </svg>
  );
}

export default StepSymbol;
