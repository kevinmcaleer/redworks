import { VERBS } from '../../utils/stepDocuments';
import {
  DOCUMENT_NAME_WIDTH,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  type PlacedDocument,
} from '../../utils/mapDocuments';

/** A page with its corner folded: a document, wherever BPMN is read. */
export function PageShape() {
  return (
    <svg
      className="ws-page"
      width={PAGE_WIDTH}
      height={PAGE_HEIGHT}
      viewBox="0 0 24 30"
      aria-hidden="true"
    >
      <path d="M1 1h15l7 7v21H1z" />
      <path d="M16 1v7h7" />
    </svg>
  );
}

/** A document on the process map. Opens the step that it belongs to. */
function MapDocument({
  document: { said, state, step, x, y, height },
  stepName,
  onOpen,
}: {
  document: PlacedDocument;
  stepName: string;
  onOpen: (id: string) => void;
}) {
  const says = `${stepName || 'Unnamed step'}: ${VERBS[said.action]} ${said.name}`;
  return (
    <button
      type="button"
      className="ws-map-document"
      style={{ left: x, top: y, height, width: PAGE_WIDTH + DOCUMENT_NAME_WIDTH }}
      title={`${said.name}${state ? ` [${state}]` : ''}`}
      aria-label={says}
      onClick={() => onOpen(step)}
    >
      <PageShape />
      <span className="ws-map-document-words">
        <span className="ws-map-document-name">{said.name}</span>
        {state && <span className="ws-map-document-state">[{state}]</span>}
      </span>
    </button>
  );
}

export default MapDocument;
