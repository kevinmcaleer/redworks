import { useMemo, useState } from 'react';
import { Alert, Form, Spinner, Table } from 'react-bootstrap';
import { Link, useParams } from 'react-router-dom';
import { catalogueApi, type DocumentStep } from '../services/api';
import AboutDocument from '../components/documents/AboutDocument';
import Lifecycle from '../components/documents/Lifecycle';
import { useDocuments } from '../hooks/useDocuments';
import { useLandscape } from '../hooks/useLandscape';
import { addDocumentToStep } from '../utils/addDocumentToStep';
import { placeOf, sheetsOf, stepPath } from '../utils/documents';
import { inFlowOrder } from '../utils/landscape';
import { actionName } from '../utils/stepDocuments';
import '../styles/workspace.css';
import '../styles/documents.css';

export const DOCUMENT_LIST = '/systems?list=documents';

/** One document: its life cycle first, then every step that touches it. */
function DocumentPage() {
  const { documentId } = useParams();
  const { register, error, reload, update } = useDocuments();
  const { landscape, tree, error: landscapeError } = useLandscape();

  const sheets = useMemo(
    () => register && landscape && tree && sheetsOf(register, tree, landscape),
    [register, landscape, tree],
  );

  if (!register || !landscape || !tree || !sheets) {
    const failed = error ?? landscapeError;
    return failed ? (
      <Alert variant="danger" className="m-4">
        {failed}
      </Alert>
    ) : (
      <div className="p-5 text-center">
        <Spinner animation="border" role="status" aria-label="Loading" />
      </div>
    );
  }
  const sheet = sheets.find(({ record }) => record.id === documentId);
  if (!sheet) {
    return (
      <Alert variant="warning" className="m-4">
        That document is not on the list any more.{' '}
        <Link to={DOCUMENT_LIST}>See all documents</Link>
      </Alert>
    );
  }

  const { record, steps } = sheet;
  const places = inFlowOrder(tree, landscape).map((id) => tree.get(id)!);
  const processName = (step: DocumentStep) => tree.get(step.map_id)?.name ?? '';
  const readOnly = !register.can_edit;

  return (
    <div className="doc-page">
      <header className="doc-head">
        <nav aria-label="Breadcrumb">
          <Link to={DOCUMENT_LIST}>Documents</Link> <span aria-hidden="true">/</span>
        </nav>
        <DocumentName
          key={record.name}
          name={record.name}
          readOnly={readOnly}
          onRename={async (name) => {
            await catalogueApi.update('documents', record.id, { name });
            await reload();
          }}
        />
      </header>
      {error && (
        <Alert variant="danger" className="m-3 mb-0">
          {error}
        </Alert>
      )}
      <Lifecycle
        sheet={sheet}
        processes={
          readOnly ? [] : places.filter((place) => place.kind === 'process')
        }
        processName={processName}
        onChoose={async (mapId, stepId, action) => {
          await addDocumentToStep(mapId, stepId, {
            document_id: record.id,
            name: record.name,
            action,
          });
          await reload();
        }}
      />
      <div className="doc-below">
        <section className="doc-steps" aria-labelledby="doc-steps-title">
          <h2 id="doc-steps-title" className="ws-title">
            Every step that touches it
          </h2>
          {steps.length === 0 ? (
            <p className="text-muted">
              None yet. Add it to a step on a process map and its life cycle draws itself.
            </p>
          ) : (
            <div className="data-table table-responsive">
              <Table>
                <thead>
                  <tr>
                    <th scope="col">No.</th>
                    <th scope="col">What happens</th>
                    <th scope="col">Where</th>
                    <th scope="col">Who</th>
                  </tr>
                </thead>
                <tbody>
                  {steps.map((step, index) => (
                    <tr key={`${step.node_id}-${step.action}`}>
                      <td className="text-muted">{index + 1}</td>
                      <th scope="row">
                        <Link to={stepPath(step)}>{step.label || 'Unnamed step'}</Link>
                        <div className="doc-note">
                          {actionName(step.action)} it{step.status && `, as “${step.status}”`}
                        </div>
                      </th>
                      <td>{placeOf(tree, step)}</td>
                      <td>{step.role ?? 'Nobody named'}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </section>
        <AboutDocument
          key={`${record.id}-${error}`}
          sheet={sheet}
          readOnly={readOnly}
          onChange={(changes) => void update(record.id, changes)}
        />
      </div>
    </div>
  );
}

/** The document's name, which can be typed over. */
function DocumentName({
  name,
  readOnly,
  onRename,
}: {
  name: string;
  readOnly: boolean;
  onRename: (name: string) => Promise<void>;
}) {
  const [text, setText] = useState(name);
  const [refused, setRefused] = useState<string | null>(null);

  const save = async () => {
    const wanted = text.trim();
    setRefused(null);
    if (!wanted || wanted === name) {
      setText(name);
      return;
    }
    try {
      await onRename(wanted);
    } catch (err) {
      setText(name);
      setRefused(err instanceof Error ? err.message : 'That name could not be saved');
    }
  };

  if (readOnly) return <h1>{name}</h1>;
  return (
    <>
      <h1 className="visually-hidden">{name}</h1>
      <Form.Control
        className="quiet-field doc-name"
        aria-label="Name of the document"
        maxLength={255}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => void save()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      {refused && (
        <span role="alert" className="text-danger small">
          {refused}
        </span>
      )}
    </>
  );
}

export default DocumentPage;
