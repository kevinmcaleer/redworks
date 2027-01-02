import { STAGES, stageState, type DocumentSheet } from '../../utils/documents';

const WORDS = { done: 'has a step', missing: 'missing', none: 'no step' };

/** The six stages of a document's life as dots, for a list. */
function LifecycleDots({ sheet }: { sheet: DocumentSheet }) {
  const states = STAGES.map(({ action, name }) => ({
    name,
    state: stageState(sheet, action),
  }));
  const spoken = states.map(({ name, state }) => `${name}: ${WORDS[state]}`).join(', ');
  return (
    <span className="doc-dots" role="img" aria-label={spoken}>
      {states.map(({ name, state }) => (
        <span key={name} className={`doc-dot is-${state}`} title={`${name}: ${WORDS[state]}`} />
      ))}
    </span>
  );
}

export default LifecycleDots;
