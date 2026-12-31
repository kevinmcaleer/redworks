import type { StepMark } from './marks';

/** The small labels on a step: its pain points, and whether it is certain. */
function StepMarks({ marks }: { marks: StepMark[] }) {
  if (marks.length === 0) return null;
  return (
    <span className="ws-marks">
      {marks.map((mark) => (
        <span key={mark.text} className={`ws-tag is-${mark.tone}`}>
          {mark.text}
        </span>
      ))}
    </span>
  );
}

export default StepMarks;
