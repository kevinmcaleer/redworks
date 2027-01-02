import { Form } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { useRoleNames } from '../../hooks/useRoleNames';
import type { DocumentChanges, DocumentPart } from '../../services/api';
import { involvementOf, sameRole, withPart, type DocumentSheet } from '../../utils/documents';
import SidePanel from '../workspace/SidePanel';
import { LetterMarks } from './LetterMarks';

interface RaciPanelProps {
  sheet: DocumentSheet;
  /** The role whose square was pressed. */
  role: string;
  roles: string[];
  readOnly: boolean;
  onChange: (changes: DocumentChanges) => void;
  onClose: () => void;
}

/** Why each role has the letter it has, and where to add one no step gives. */
function RaciPanel({ sheet, role, roles, readOnly, onChange, onClose }: RaciPanelProps) {
  const { record, gaps } = sheet;
  const others = useRoleNames().filter(
    (name) => !roles.some((each) => sameRole(each, name)),
  );
  return (
    <SidePanel title={record.name} onClose={onClose}>
      {gaps.map((gap) => (
        <p key={gap.title} className="doc-warning">
          <strong>{gap.title}.</strong> {gap.advice}
        </p>
      ))}
      <Link className="btn btn-outline-secondary w-100 mb-3" to={`/documents/${record.id}`}>
        Open the document
      </Link>
      <div className="ws-field">
        <span className="form-label">Who is involved</span>
        {roles.map((each) => {
          const { letters, why, isFromSteps, part } = involvementOf(sheet, each);
          return (
            <div key={each} className={`doc-who${sameRole(each, role) ? ' is-on' : ''}`}>
              <strong>{each}</strong>
              {isFromSteps || readOnly ? (
                <LetterMarks letters={letters} />
              ) : (
                <Form.Select
                  size="sm"
                  aria-label={`How ${each} is involved`}
                  value={part ?? ''}
                  onChange={(event) =>
                    onChange({
                      roles: withPart(
                        record.roles,
                        each,
                        (event.target.value || null) as DocumentPart | null,
                      ),
                    })
                  }
                >
                  <option value="">Not involved</option>
                  <option value="consulted">Consulted</option>
                  <option value="informed">Informed</option>
                </Form.Select>
              )}
              {why && <span className="doc-why">{why}</span>}
            </div>
          );
        })}
      </div>
      {!readOnly && others.length > 0 && (
        <Form.Group className="ws-field" controlId="doc-add-role">
          <Form.Label>Tell somebody else about it</Form.Label>
          <Form.Select
            value=""
            onChange={(event) =>
              onChange({ roles: withPart(record.roles, event.target.value, 'informed') })
            }
          >
            <option value="">Add a role</option>
            {others.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Form.Select>
        </Form.Group>
      )}
    </SidePanel>
  );
}

export default RaciPanel;
