import type { StepKind } from '../../utils/stepKinds';

const TOOTH_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

const ENVELOPE = <rect x="1.5" y="3" width="13" height="10" rx="1" />;
const FLAP = <path d="m2 4 6 4.8L14 4" />;

/** The marks BPMN puts on a shape besides what kind of step it is. */
export type Mark = 'user' | 'receive' | 'error' | 'loop' | 'each' | 'tick' | 'x' | 'plus' | 'either';

/** BPMN's own marks where it has one. It has none for a check, so that is a tick. */
const DRAWINGS: Record<StepKind | Mark, React.ReactNode> = {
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
  // Filled for sending and outlined for receiving.
  message: (
    <>
      <g className="ws-symbol-filled">{ENVELOPE}</g>
      <g className="ws-symbol-flap">{FLAP}</g>
    </>
  ),
  receive: (
    <>
      {ENVELOPE}
      {FLAP}
    </>
  ),
  user: (
    <>
      <circle cx="8" cy="4.8" r="2.8" />
      <path d="M2.6 14.2c0-3.5 2-5.2 5.4-5.2s5.4 1.7 5.4 5.200z" />
    </>
  ),
  error: <path d="M3 13 6.4 4.200l3.2 5L13 3 9.8 12 6.6 7.600z" />,
  loop: <path d="M5 13.2A5.6 5.6 0 1 1 9.4 13.400M5.2 9.600v3.800H1.6" />,
  each: <path d="M4.5 2.500v11M8 2.500v11M11.5 2.500v11" />,
  tick: <path d="m3 8.4 3.2 3.300L13 4.4" />,
  x: <path d="m4 4 8 8M12 4l-8 8" />,
  plus: <path d="M8 2.500v11M2.5 8h11" />,
  either: (
    <>
      <circle cx="8" cy="8" r="6.8" />
      <circle cx="8" cy="8" r="5.2" />
      <path d="m8 4.6 3.3 2.4-1.3 3.900H6L4.7 7z" />
    </>
  ),
};

/** The small drawing that says what kind of step this is, or a mark on it. */
function StepSymbol({ kind }: { kind: StepKind | Mark }) {
  return (
    <svg className="ws-symbol" viewBox="0 0 16 16" aria-hidden="true">
      {DRAWINGS[kind]}
    </svg>
  );
}

export default StepSymbol;
