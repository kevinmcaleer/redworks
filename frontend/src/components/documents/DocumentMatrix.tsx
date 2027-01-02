import { useState } from 'react';
import { Button, Table } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import type { DocumentChanges, DocumentStep } from '../../services/api';
import { plural } from '../../utils/capture';
import {
  involvementOf,
  LETTERS,
  rolesIn,
  sheetsIn,
  stepPath,
  toCsv,
  type DocumentSheet,
  type Letter,
  type MatrixShape,
} from '../../utils/documents';
import { VERBS } from '../../utils/stepDocuments';
import ActionIcon from './ActionIcon';
import DocumentLink from './DocumentLink';
import { LetterMarks } from './LetterMarks';
import RaciPanel from './RaciPanel';
import '../../styles/workspace.css';
import '../../styles/documents.css';

interface DocumentMatrixProps {
  /** What it is a matrix of, which names the file it downloads as. */
  name: string;
  sheets: DocumentSheet[];
  shape: MatrixShape;
  readOnly: boolean;
  placeOf: (step: DocumentStep) => string;
  onChange: (documentId: string, changes: DocumentChanges) => void;
}

const whoDoes = ({ role, action }: DocumentStep) =>
  `${role ?? 'Nobody named'} ${VERBS[action]}`;

function download(name: string, rows: string[][]) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name} documents.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Documents down the side, and who does what to each of them across it.
 *
 * Across the top is either where the work happens, or the roles, which makes
 * it a RACI. Both are read from the steps.
 */
function DocumentMatrix({
  name,
  sheets,
  shape,
  readOnly,
  placeOf,
  onChange,
}: DocumentMatrixProps) {
  const [byRole, setByRole] = useState(false);
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [asking, setAsking] = useState<{ id: string; role: string } | null>(null);

  const here = sheetsIn(sheets, shape.columns);
  const withGaps = here.filter((sheet) => sheet.gaps.length > 0);
  const isFiltered = onlyGaps && withGaps.length > 0;
  const shown = isFiltered ? withGaps : here;
  const roles = rolesIn(here);
  const asked = asking && here.find((sheet) => sheet.record.id === asking.id);

  if (here.length === 0) {
    return (
      <div className="doc-empty">
        <h2>No documents here yet</h2>
        <p>
          Open a step on a process map and add the documents it creates, reviews or
          approves. This fills itself in from the steps.
        </p>
      </div>
    );
  }

  const rows = (): string[][] =>
    byRole
      ? [
          ['Document', ...roles],
          ...shown.map((sheet) => [
            sheet.record.name,
            ...roles.map((role) =>
              involvementOf(sheet, role)
                .letters.map(({ letter }) => letter)
                .join(', '),
            ),
          ]),
        ]
      : [
          ['Document', ...shape.columns.map((column) => column.name)],
          ...shown.map((sheet) => [
            sheet.record.name,
            ...shape.columns.map((column) =>
              sheet.steps.filter(column.holds).map(whoDoes).join('; '),
            ),
          ]),
        ];

  return (
    <div className="doc-matrix">
      <div className="doc-matrix-main">
        <div className="doc-bar">
          <div className="btn-group" role="group" aria-label="What goes across the top">
            {[false, true].map((isRoles) => (
              <Button
                key={String(isRoles)}
                size="sm"
                variant="outline-secondary"
                active={byRole === isRoles}
                aria-pressed={byRole === isRoles}
                onClick={() => {
                  setByRole(isRoles);
                  setAsking(null);
                }}
              >
                {isRoles ? 'By role (RACI)' : shape.label}
              </Button>
            ))}
          </div>
          <span className="text-muted small">{plural(here.length, 'document')}</span>
          {withGaps.length > 0 && (
            <Button
              size="sm"
              variant="outline-secondary"
              active={isFiltered}
              aria-pressed={isFiltered}
              onClick={() => setOnlyGaps(!isFiltered)}
            >
              {isFiltered
                ? 'Show all documents'
                : `${withGaps.length} ${withGaps.length === 1 ? 'needs' : 'need'} a look`}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline-secondary"
            className="ms-auto"
            onClick={() => download(name, rows())}
          >
            Export for Excel
          </Button>
        </div>
        <div className="doc-scroll">
          <div className="data-table table-responsive">
            <Table className={byRole ? 'doc-raci' : 'doc-stages'}>
              <thead>
                <tr>
                  <th scope="col">Document</th>
                  {byRole
                    ? roles.map((role) => (
                        <th scope="col" key={role}>
                          {role}
                        </th>
                      ))
                    : shape.columns.map((column) => (
                        <th scope="col" key={column.id}>
                          {column.name}
                        </th>
                      ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((sheet) => (
                  <tr key={sheet.record.id}>
                    <th scope="row">
                      <DocumentLink sheet={sheet} />
                    </th>
                    {byRole
                      ? roles.map((role) => {
                          const { letters, why } = involvementOf(sheet, role);
                          return (
                            <td key={role}>
                              <button
                                type="button"
                                className="doc-square"
                                aria-label={`${sheet.record.name}, ${role}: ${why || 'not involved'}`}
                                onClick={() => setAsking({ id: sheet.record.id, role })}
                              >
                                <LetterMarks letters={letters} />
                              </button>
                            </td>
                          );
                        })
                      : shape.columns.map((column) => (
                          <td key={column.id}>
                            {sheet.steps.filter(column.holds).map((step) => (
                              <Link
                                key={`${step.node_id}-${step.action}`}
                                to={stepPath(step)}
                                className={`doc-line is-${step.action}`}
                                title={`${step.label || 'Unnamed step'}, in ${placeOf(step)}`}
                              >
                                <ActionIcon action={step.action} />
                                <span>
                                  {step.role ?? 'Nobody named'}{' '}
                                  <strong>{VERBS[step.action]}</strong>
                                </span>
                              </Link>
                            ))}
                          </td>
                        ))}
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          {byRole ? (
            <ul className="doc-key">
              {(Object.keys(LETTERS) as Letter[]).map((letter) => (
                <li key={letter}>
                  <LetterMarks letters={[{ letter, byHand: false }]} /> {LETTERS[letter]}
                </li>
              ))}
              <li>A dashed edge was added by hand.</li>
            </ul>
          ) : (
            <p className="text-muted small mt-3">
              Built from the steps, so there is nothing to keep up to date by hand. Choose
              a line to open the step it came from.
            </p>
          )}
        </div>
      </div>
      {asking && asked && (
        <RaciPanel
          sheet={asked}
          role={asking.role}
          roles={roles}
          readOnly={readOnly}
          onChange={(changes) => onChange(asked.record.id, changes)}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}

export default DocumentMatrix;
