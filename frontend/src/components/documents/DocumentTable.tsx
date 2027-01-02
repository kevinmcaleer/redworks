import { Alert, Spinner, Table } from 'react-bootstrap';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useDocuments } from '../../hooks/useDocuments';
import { useLandscape } from '../../hooks/useLandscape';
import { placeOf, sheetsOf, stepPath } from '../../utils/documents';
import DocumentLink from './DocumentLink';
import LifecycleDots from './LifecycleDots';
import '../../styles/workspace.css';
import '../../styles/documents.css';

/** Every document on the list: who answers for it, and how its life looks. */
function DocumentTable() {
  const { register, error } = useDocuments();
  const { landscape, tree, error: landscapeError } = useLandscape();
  const sheets = useMemo(
    () => register && landscape && tree && sheetsOf(register, tree, landscape),
    [register, landscape, tree],
  );

  if (!sheets || !tree) {
    const failed = error ?? landscapeError;
    return failed ? (
      <Alert variant="danger">{failed}</Alert>
    ) : (
      <div className="text-center py-5">
        <Spinner animation="border" role="status" aria-label="Loading the documents" />
      </div>
    );
  }
  if (sheets.length === 0) {
    return (
      <p className="text-muted">
        Nothing here yet. Documents are added as you map, or you can add one above.
      </p>
    );
  }
  return (
    <>
      <div className="data-table table-responsive">
        <Table>
          <thead>
            <tr>
              <th scope="col">Document</th>
              <th scope="col">Accountable</th>
              <th scope="col">Created in</th>
              <th scope="col">Life cycle</th>
            </tr>
          </thead>
          <tbody>
            {sheets.map((sheet) => (
              <tr key={sheet.record.id}>
                <th scope="row">
                  <DocumentLink sheet={sheet} />
                </th>
                <td>
                  {sheet.accountable ?? <span className="text-muted">Not said yet</span>}
                  {sheet.accountable && (
                    <div className="doc-note">
                      {sheet.isAccountableByHand ? 'Set by hand' : 'From the approval step'}
                    </div>
                  )}
                </td>
                <td>
                  {sheet.created ? (
                    <>
                      <Link to={stepPath(sheet.created)}>
                        {sheet.created.label || 'Unnamed step'}
                      </Link>
                      <div className="doc-note">{placeOf(tree, sheet.created)}</div>
                    </>
                  ) : (
                    <span className="text-muted">No step yet</span>
                  )}
                </td>
                <td>
                  <LifecycleDots sheet={sheet} />
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <ul className="doc-key">
        <li>Created, reviewed, approved, updated, archived, destroyed:</li>
        <li>
          <span className="doc-dot is-done" /> has a step
        </li>
        <li>
          <span className="doc-dot is-missing" /> missing
        </li>
        <li>
          <span className="doc-dot is-none" /> not needed or not decided
        </li>
      </ul>
    </>
  );
}

export default DocumentTable;
