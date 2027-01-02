import { useState } from 'react';
import { Form } from 'react-bootstrap';
import { useRoleNames } from '../../hooks/useRoleNames';
import type { DocumentChanges, DocumentEnding } from '../../services/api';
import { ENDINGS, sameRole, withAccountable, type DocumentSheet } from '../../utils/documents';

interface AboutDocumentProps {
  sheet: DocumentSheet;
  readOnly: boolean;
  onChange: (changes: DocumentChanges) => void;
}

/** What is true of a document wherever it is used. */
function AboutDocument({ sheet, readOnly, onChange }: AboutDocumentProps) {
  const { record, lastApproval, accountable, isAccountableByHand } = sheet;
  const roles = useRoleNames();
  const named = isAccountableByHand && accountable ? accountable : '';
  const options =
    named && !roles.some((role) => sameRole(role, named)) ? [named, ...roles] : roles;
  const hasEnd = record.ending === 'archive_then_destroy' || record.ending === 'destroy';

  return (
    <section className="doc-about" aria-labelledby="doc-about-title">
      <h2 id="doc-about-title" className="ws-title">
        About this document
      </h2>
      {!accountable && sheet.steps.length > 0 && (
        <p className="doc-warning">
          <strong>Nobody is accountable.</strong> Choose who answers for it.
        </p>
      )}
      <fieldset disabled={readOnly}>
        <Form.Group className="ws-field" controlId="doc-accountable">
          <Form.Label>Who is accountable?</Form.Label>
          <Form.Select
            value={named}
            onChange={(event) =>
              onChange({ roles: withAccountable(record.roles, event.target.value) })
            }
          >
            <option value="">
              {lastApproval?.role ? `Approver (${lastApproval.role})` : 'Not said yet'}
            </option>
            {options.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </Form.Select>
        </Form.Group>
        <Form.Check
          className="mb-3"
          id="doc-needs-approval"
          label="Needs approval"
          checked={record.needs_approval}
          onChange={(event) => onChange({ needs_approval: event.target.checked })}
        />
        <Form.Group className="ws-field" controlId="doc-ending">
          <Form.Label>What happens at the end?</Form.Label>
          <Form.Select
            value={record.ending}
            onChange={(event) =>
              onChange({ ending: event.target.value as DocumentEnding })
            }
          >
            {ENDINGS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Form.Select>
        </Form.Group>
        {hasEnd && (
          <SavedText
            id="doc-keep"
            label="Keep it for how long?"
            hint="7 years after the project closes"
            maxLength={100}
            value={record.keep_for}
            onSave={(keep_for) => onChange({ keep_for })}
          />
        )}
        <SavedText
          id="doc-template"
          label="Template or guidance"
          hint="https:// link to the blank template"
          maxLength={2000}
          value={record.template_url}
          onSave={(template_url) => onChange({ template_url })}
        />
      </fieldset>
      {record.template_url && (
        <a href={record.template_url} target="_blank" rel="noreferrer">
          Open the template
        </a>
      )}
    </section>
  );
}

/** A line of text that is saved when you leave it. */
function SavedText({
  id,
  label,
  hint,
  maxLength,
  value,
  onSave,
}: {
  id: string;
  label: string;
  hint: string;
  maxLength: number;
  value: string | null;
  onSave: (value: string | null) => void;
}) {
  const [text, setText] = useState(value ?? '');
  const save = () => {
    const wanted = text.trim();
    if (wanted !== (value ?? '')) onSave(wanted || null);
  };
  return (
    <Form.Group className="ws-field" controlId={id}>
      <Form.Label>{label}</Form.Label>
      <Form.Control
        placeholder={hint}
        maxLength={maxLength}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </Form.Group>
  );
}

export default AboutDocument;
