import type { SampleKind } from '../../utils/symbolKey';
import type { StepKind } from '../../utils/stepKinds';
import { PageShape } from './MapDocument';
import StepSymbol, { type Mark } from './StepSymbol';

const SHAPE: Record<SampleKind, 'box' | 'circle' | 'diamond' | 'bar' | 'line' | 'page'> = {
  start: 'circle',
  end: 'circle',
  timer: 'circle',
  arrival: 'circle',
  edge: 'circle',
  choice: 'diamond',
  together: 'diamond',
  either: 'diamond',
  party: 'bar',
  message: 'line',
  document: 'page',
  task: 'box',
  user: 'box',
  service: 'box',
  send: 'box',
  check: 'box',
  loop: 'box',
  each: 'box',
  below: 'box',
};

const MARK: Partial<Record<SampleKind, StepKind | Mark>> = {
  user: 'user',
  service: 'service',
  send: 'message',
  check: 'tick',
  loop: 'loop',
  each: 'each',
  below: 'plus',
  choice: 'x',
  together: 'plus',
  either: 'either',
  timer: 'wait',
  arrival: 'receive',
  edge: 'error',
};

/** A symbol from the process map, small enough to go beside words. */
function SymbolSample({ kind }: { kind: SampleKind }) {
  const shape = SHAPE[kind];
  const mark = MARK[kind];
  return (
    <span className="ws-sample" aria-hidden="true">
      {shape === 'box' && (
        <span className="ws-sample-box">{mark && <StepSymbol kind={mark} />}</span>
      )}
      {(shape === 'circle' || shape === 'diamond') && (
        <span
          className={`ws-shape is-sample ${shape === 'circle' ? 'is-event' : 'is-diamond'} is-${kind}`}
        >
          {mark && <StepSymbol kind={mark} />}
        </span>
      )}
      {shape === 'bar' && <span className="ws-sample-bar" />}
      {shape === 'page' && <PageShape />}
      {shape === 'line' && (
        <svg width="36" height="12">
          <path className="ws-message" d="M8 6H26" />
          <path className="ws-message-end" d="M0 6a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" />
          <path className="ws-message-end" d="M35 6l-9 -4.5v9z" />
        </svg>
      )}
    </span>
  );
}

export default SymbolSample;
