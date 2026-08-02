import { useState } from 'react';
import { Button, Form } from 'react-bootstrap';

interface ParticipantPanelProps {
  label: string;
  participant: string;
  /** Participants already in use, offered as suggestions. */
  known: string[];
  pinned: boolean;
  readOnly: boolean;
  onParticipantChange: (participant: string) => void;
  onTogglePin: () => void;
  onClose: () => void;
}

/**
 * Properties of the selected activity — for now, who does it.
 *
 * Typing a participant that does not exist yet is not an error: it creates a
 * lane and moves the activity into it, which is the other half of the coupling
 * from dragging into a lane. Roadmap 10 (#30) fills this panel out with the
 * rest of an activity's documentation.
 */
function ParticipantPanel({
  label,
  participant,
  known,
  pinned,
  readOnly,
  onParticipantChange,
  onTogglePin,
  onClose,
}: ParticipantPanelProps) {
  const [draft, setDraft] = useState(participant);

  const commit = () => {
    const cleaned = draft.trim();
    if (cleaned !== participant) onParticipantChange(cleaned);
  };

  return (
    <aside className="participant-panel" aria-label="Activity properties">
      <div className="participant-panel-head">
        <strong className="text-truncate">{label || 'Untitled activity'}</strong>
        <Button
          variant="link"
          size="sm"
          className="p-0 ms-2"
          aria-label="Close properties"
          onClick={onClose}
        >
          ×
        </Button>
      </div>

      <Form.Group controlId="activity-participant" className="mb-3">
        <Form.Label className="small text-muted mb-1">Participant</Form.Label>
        <Form.Control
          size="sm"
          list="known-participants"
          value={draft}
          readOnly={readOnly}
          placeholder="Who does this?"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            }
          }}
        />
        <datalist id="known-participants">
          {known.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <Form.Text muted>
          A new name creates a lane and moves this activity into it.
        </Form.Text>
      </Form.Group>

      {!readOnly && (
        <Button
          variant={pinned ? 'warning' : 'outline-secondary'}
          size="sm"
          onClick={onTogglePin}
        >
          {pinned ? 'Unpin' : 'Pin activity'}
        </Button>
      )}
      {pinned && (
        <p className="small text-muted mt-2 mb-0">
          Reset Layout will leave this where it is.
        </p>
      )}
    </aside>
  );
}

export default ParticipantPanel;
