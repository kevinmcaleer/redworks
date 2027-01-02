import { Button, Form } from 'react-bootstrap';
import type {
  CatalogueKind,
  DiscoveryActivity,
  DocumentAction,
} from '../../services/api';
import { ACTIONS, actionName, withAction } from '../../utils/stepDocuments';

interface StepDocumentsProps {
  step: DiscoveryActivity;
  readOnly: boolean;
  onChange: (
    change: (step: DiscoveryActivity) => Partial<DiscoveryActivity>,
    gesture: string
  ) => void;
  onPick: (kind: CatalogueKind, anchor: HTMLElement) => void;
}

/** The documents a step touches, and what it does to each. */
function StepDocuments({ step, readOnly, onChange, onPick }: StepDocumentsProps) {
  const documents = step.documents ?? [];
  const setAction = (index: number, action: DocumentAction) =>
    onChange(
      (current) => ({ documents: withAction(current.documents ?? [], index, action) }),
      'document-action'
    );
  const remove = (index: number) =>
    onChange(
      (current) => ({ documents: current.documents?.filter((_, at) => at !== index) }),
      'document-remove'
    );

  return (
    <fieldset className="ws-field">
      <legend>Which documents?</legend>
      {documents.map((said, index) => (
        <div className="ws-document" key={`${said.name}-${said.action}`}>
          <Form.Select
            size="sm"
            aria-label={`What this step does to ${said.name}`}
            disabled={readOnly}
            value={said.action}
            onChange={(event) => setAction(index, event.target.value as DocumentAction)}
          >
            {ACTIONS.map((action) => (
              <option key={action} value={action}>
                {actionName(action)}
              </option>
            ))}
          </Form.Select>
          <span className="ws-document-name">{said.name}</span>
          {!readOnly && (
            <Button
              variant="link"
              size="sm"
              aria-label={`Take ${said.name} off this step`}
              onClick={() => remove(index)}
            >
              ×
            </Button>
          )}
        </div>
      ))}
      {readOnly ? (
        documents.length === 0 && <span className="text-muted">None</span>
      ) : (
        <Button
          variant="outline-secondary"
          size="sm"
          data-focus="panel-documents"
          aria-haspopup="listbox"
          onClick={(event) => onPick('documents', event.currentTarget)}
        >
          + Document
        </Button>
      )}
    </fieldset>
  );
}

export default StepDocuments;
