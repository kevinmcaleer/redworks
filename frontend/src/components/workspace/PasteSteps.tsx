import { useState } from 'react';
import { Button, Form, Modal } from 'react-bootstrap';

const EXAMPLE = `Prepare data:
Extract sales history, Demand planner, SAP ECC + SAP BW
Clean sales history, Demand planner, Excel`;

/** Turn a list somebody already has into steps. */
function PasteSteps({
  onAdd,
  onClose,
}: {
  onAdd: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  return (
    <Modal show onHide={onClose}>
      <Modal.Header closeButton>
        <Modal.Title>Paste a list</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <Form.Group controlId="paste-steps">
          <Form.Label>
            One step per line: step, who, system. End a line with a colon to start a
            phase. Copied spreadsheet cells work too.
          </Form.Label>
          <Form.Control
            as="textarea"
            rows={9}
            autoFocus
            placeholder={EXAMPLE}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </Form.Group>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!text.trim()} onClick={() => onAdd(text)}>
          Add steps
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

export default PasteSteps;
