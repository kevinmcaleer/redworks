import { Link } from 'react-router-dom';
import { gapSummary, type DocumentSheet } from '../../utils/documents';

/** A document's name, which opens its page, and what its life cycle is missing. */
function DocumentLink({ sheet }: { sheet: DocumentSheet }) {
  const gap = gapSummary(sheet);
  return (
    <>
      <Link to={`/documents/${sheet.record.id}`}>{sheet.record.name}</Link>
      {gap && (
        <div>
          <span className="ws-tag is-warning doc-gap">{gap}</span>
        </div>
      )}
    </>
  );
}

export default DocumentLink;
