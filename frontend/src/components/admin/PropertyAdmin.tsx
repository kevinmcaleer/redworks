import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Col, Form, Modal, Row, Table } from 'react-bootstrap';
import {
  propertiesApi,
  type AdminPropertyDefinition,
  type PropertyDefinitionUpdate,
} from '../../services/api';
import { DEFAULT_PROPERTY_COLOR } from '../../styles/highlights';

function words(value: string): string {
  return value.replace(/_/g, ' ');
}

/**
 * The questions every Details dialog in the organisation asks.
 *
 * Custom Text/Number properties are created and reshaped here; the predefined
 * set can only be hidden — those rows are shared with every other
 * organisation, and hiding is the per-organisation decision.
 */
function PropertyAdmin() {
  const [definitions, setDefinitions] = useState<AdminPropertyDefinition[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [label, setLabel] = useState('');
  const [valueType, setValueType] = useState('text');
  const [tooltip, setTooltip] = useState('');
  const [useColor, setUseColor] = useState(false);
  const [color, setColor] = useState(DEFAULT_PROPERTY_COLOR);
  const [enumerated, setEnumerated] = useState(false);
  const [creating, setCreating] = useState(false);

  const [editing, setEditing] = useState<AdminPropertyDefinition | null>(null);
  const [removing, setRemoving] = useState<AdminPropertyDefinition | null>(null);

  const load = useCallback(
    () =>
      propertiesApi
        .all()
        .then(setDefinitions)
        .catch((err: unknown) => {
          setError(
            err instanceof Error ? err.message : 'The properties could not load'
          );
        }),
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  const apply = async (action: () => Promise<unknown>, success: string) => {
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(success);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That change was refused');
    }
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!label.trim()) return;
    setCreating(true);
    await apply(
      () =>
        propertiesApi.create({
          label: label.trim(),
          value_type: valueType,
          help_text: tooltip.trim() || null,
          color: useColor ? color : null,
          enumerated: valueType === 'text' && enumerated,
        }),
      `${label.trim()} is now asked of every element`
    );
    setLabel('');
    setTooltip('');
    setUseColor(false);
    setEnumerated(false);
    setCreating(false);
  };

  return (
    <Card className="mb-4">
      <Card.Header>Details properties</Card.Header>
      <Card.Body className="pb-0">
        <p className="text-muted small mb-2">
          What the Details dialog asks of every activity, milestone and process.
          Hide a question the organisation never asks, or add your own.
        </p>
        {error && (
          <Alert variant="danger" dismissible onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {notice && (
          <Alert variant="success" dismissible onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}
      </Card.Body>

      <Table responsive hover className="mb-0 align-middle">
        <thead>
          <tr>
            <th>Property</th>
            <th>Type</th>
            <th>Shown</th>
            <th className="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          {definitions.map((definition) => {
            const custom = definition.organization_id !== null;
            return (
              <tr key={definition.id}>
                <td>
                  {definition.color && (
                    <span
                      className="property-swatch"
                      style={{ backgroundColor: definition.color }}
                      aria-hidden="true"
                    />
                  )}
                  {definition.label}
                  {custom && (
                    <Badge bg="info" text="dark" className="ms-2">
                      custom
                    </Badge>
                  )}
                  {definition.enumerated && (
                    <Badge bg="light" text="dark" className="ms-2">
                      enumerated
                    </Badge>
                  )}
                  {definition.help_text && (
                    <div className="small text-muted">{definition.help_text}</div>
                  )}
                </td>
                <td>{words(definition.value_type)}</td>
                <td>
                  <Form.Check
                    type="switch"
                    checked={!definition.hidden}
                    aria-label={`Show ${definition.label}`}
                    onChange={(event) =>
                      void apply(
                        () =>
                          propertiesApi.update(definition.id, {
                            hidden: !event.target.checked,
                          }),
                        event.target.checked
                          ? `${definition.label} is asked again`
                          : `${definition.label} is no longer asked, org-wide`
                      )
                    }
                  />
                </td>
                <td className="text-end">
                  {custom && (
                    <>
                      <Button
                        variant="outline-secondary"
                        size="sm"
                        className="me-2"
                        onClick={() => setEditing(definition)}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="outline-danger"
                        size="sm"
                        onClick={() => setRemoving(definition)}
                      >
                        Delete
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>

      <Card.Body className="border-top">
        <Form onSubmit={handleCreate}>
          <Row className="g-2 align-items-end">
            <Col md={3}>
              <Form.Group controlId="property-label">
                <Form.Label>New property</Form.Label>
                <Form.Control
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  placeholder="e.g. Regulatory Impact"
                  required
                />
              </Form.Group>
            </Col>
            <Col md={2}>
              <Form.Group controlId="property-type">
                <Form.Label>Type</Form.Label>
                <Form.Select
                  value={valueType}
                  onChange={(event) => setValueType(event.target.value)}
                >
                  <option value="text">Text</option>
                  <option value="number">Number</option>
                </Form.Select>
              </Form.Group>
            </Col>
            <Col md={4}>
              <Form.Group controlId="property-tooltip">
                <Form.Label>Tooltip</Form.Label>
                <Form.Control
                  value={tooltip}
                  onChange={(event) => setTooltip(event.target.value)}
                  placeholder="What answering it means"
                />
              </Form.Group>
            </Col>
            <Col md={3}>
              <Button
                type="submit"
                className="w-100"
                disabled={creating || !label.trim()}
              >
                Add property
              </Button>
            </Col>
          </Row>
          <Row className="g-3 mt-0 align-items-center">
            <Col xs="auto">
              <Form.Check
                type="checkbox"
                id="property-use-color"
                label="Colour"
                checked={useColor}
                onChange={(event) => setUseColor(event.target.checked)}
              />
            </Col>
            {useColor && (
              <Col xs="auto">
                <Form.Control
                  type="color"
                  value={color}
                  onChange={(event) => setColor(event.target.value)}
                  title="Swatch shown beside the property"
                  aria-label="Property colour"
                />
              </Col>
            )}
            {valueType === 'text' && (
              <Col xs="auto">
                <Form.Check
                  type="checkbox"
                  id="property-enumerated"
                  label="Enumerated — values restricted to the glossary"
                  checked={enumerated}
                  onChange={(event) => setEnumerated(event.target.checked)}
                />
              </Col>
            )}
          </Row>
        </Form>
      </Card.Body>

      {editing && (
        <EditPropertyModal
          definition={editing}
          onClose={() => setEditing(null)}
          onSave={(changes) => {
            const target = editing;
            setEditing(null);
            void apply(
              () => propertiesApi.update(target.id, changes),
              `${changes.label ?? target.label} updated`
            );
          }}
        />
      )}

      <Modal show={removing !== null} onHide={() => setRemoving(null)}>
        <Modal.Header closeButton>
          <Modal.Title>Delete property</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          Delete <strong>{removing?.label}</strong>? Every answer any element has
          given it goes with it. Hiding it keeps the answers.
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setRemoving(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const target = removing;
              setRemoving(null);
              if (target) {
                void apply(
                  () => propertiesApi.remove(target.id),
                  `${target.label} deleted`
                );
              }
            }}
          >
            Delete
          </Button>
        </Modal.Footer>
      </Modal>
    </Card>
  );
}

interface EditPropertyModalProps {
  definition: AdminPropertyDefinition;
  onClose: () => void;
  onSave: (changes: PropertyDefinitionUpdate) => void;
}

function EditPropertyModal({ definition, onClose, onSave }: EditPropertyModalProps) {
  const [label, setLabel] = useState(definition.label);
  const [tooltip, setTooltip] = useState(definition.help_text ?? '');
  const [useColor, setUseColor] = useState(definition.color !== null);
  const [color, setColor] = useState(definition.color ?? DEFAULT_PROPERTY_COLOR);
  const [enumerated, setEnumerated] = useState(definition.enumerated);

  return (
    <Modal show onHide={onClose}>
      <Modal.Header closeButton>
        <Modal.Title>Edit {definition.label}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <Form.Group className="mb-3" controlId="edit-property-label">
          <Form.Label>Label</Form.Label>
          <Form.Control value={label} onChange={(event) => setLabel(event.target.value)} />
        </Form.Group>
        <Form.Group className="mb-3" controlId="edit-property-tooltip">
          <Form.Label>Tooltip</Form.Label>
          <Form.Control
            value={tooltip}
            onChange={(event) => setTooltip(event.target.value)}
          />
        </Form.Group>
        <div className="d-flex align-items-center gap-3 mb-3">
          <Form.Check
            type="checkbox"
            id="edit-property-use-color"
            label="Colour"
            checked={useColor}
            onChange={(event) => setUseColor(event.target.checked)}
          />
          {useColor && (
            <Form.Control
              type="color"
              value={color}
              onChange={(event) => setColor(event.target.value)}
              aria-label="Property colour"
              style={{ width: '4rem' }}
            />
          )}
        </div>
        {definition.value_type === 'text' && (
          <Form.Check
            type="checkbox"
            id="edit-property-enumerated"
            label="Enumerated — values restricted to the glossary"
            checked={enumerated}
            onChange={(event) => setEnumerated(event.target.checked)}
          />
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={!label.trim()}
          onClick={() =>
            onSave({
              label: label.trim(),
              help_text: tooltip.trim() || null,
              color: useColor ? color : null,
              enumerated,
            })
          }
        >
          Save
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

export default PropertyAdmin;
