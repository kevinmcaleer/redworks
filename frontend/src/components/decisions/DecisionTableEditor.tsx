import { useEffect, useState } from 'react';
import { Alert, Button, Form, Modal, Table } from 'react-bootstrap';
import {
  decisionsApi,
  type DecisionRule,
  type DecisionTableColumn,
} from '../../services/api';
// Not `crypto.randomUUID`: that does not exist on insecure origins, and an
// editor that throws when opened over plain HTTP is a poor trade.
import { newLocalId } from '../../utils/outline';

interface DecisionTableEditorProps {
  mapId: string;
  nodeId: string;
  nodeLabel: string;
  /** The data inputs feeding this decision, for the create-from-inputs flow. */
  inputs: { id: string; label: string }[];
  onClose: () => void;
}

/**
 * One decision's table: consideration columns, a single conclusion column,
 * rules top-down, and the exception rows that are the documented else clause
 * — consulted only when no main row matches.
 */
function DecisionTableEditor({
  mapId,
  nodeId,
  nodeLabel,
  inputs,
  onClose,
}: DecisionTableEditorProps) {
  const [outputName, setOutputName] = useState('Conclusion');
  const [columns, setColumns] = useState<DecisionTableColumn[]>([]);
  const [rules, setRules] = useState<DecisionRule[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    decisionsApi
      .table(mapId, nodeId)
      .then((page) => {
        if (page.table) {
          setOutputName(page.table.output_name);
          setColumns(page.table.columns);
          setRules(page.table.rules);
        }
        setLoaded(true);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'The table could not load');
        setLoaded(true);
      });
  }, [mapId, nodeId]);

  const createFromInputs = () => {
    setColumns(
      inputs.map((input) => ({
        id: input.id,
        label: input.label,
        input_node_id: input.id,
      }))
    );
  };

  const addColumn = () => {
    setColumns((current) => [
      ...current,
      { id: newLocalId('col'), label: '', input_node_id: null },
    ]);
  };

  const addRule = (isException: boolean) => {
    setRules((current) => [
      ...current,
      { considerations: {}, conclusion: '', is_exception: isException },
    ]);
  };

  const setRule = (index: number, patch: Partial<DecisionRule>) => {
    setRules((current) =>
      current.map((rule, at) => (at === index ? { ...rule, ...patch } : rule))
    );
  };

  const save = async () => {
    setError(null);
    try {
      await decisionsApi.saveTable(mapId, nodeId, {
        name: nodeLabel,
        output_name: outputName,
        columns,
        rules,
      });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The table could not be saved');
    }
  };

  const renderRows = (isException: boolean) =>
    rules.map((rule, index) => {
      if (rule.is_exception !== isException) return null;
      return (
        <tr key={index}>
          {columns.map((column) => (
            <td key={column.id ?? column.label}>
              <Form.Control
                size="sm"
                aria-label={`${column.label} for rule ${index + 1}`}
                value={rule.considerations[column.id ?? ''] ?? ''}
                onChange={(event) =>
                  setRule(index, {
                    considerations: {
                      ...rule.considerations,
                      [column.id ?? '']: event.target.value,
                    },
                  })
                }
              />
            </td>
          ))}
          <td>
            <Form.Control
              size="sm"
              aria-label={`Conclusion for rule ${index + 1}`}
              value={rule.conclusion}
              onChange={(event) => setRule(index, { conclusion: event.target.value })}
            />
          </td>
          <td>
            <Button
              variant="link"
              size="sm"
              className="text-danger"
              aria-label={`Remove rule ${index + 1}`}
              onClick={() =>
                setRules((current) => current.filter((_, at) => at !== index))
              }
            >
              ×
            </Button>
          </td>
        </tr>
      );
    });

  return (
    <Modal show onHide={onClose} size="lg">
      <Modal.Header closeButton>
        <Modal.Title>
          Decision table — {nodeLabel}
          {saved && <span className="text-success small ms-2">Saved</span>}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {error && (
          <Alert variant="danger" dismissible onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {!loaded ? null : (
          <>
            <div className="d-flex gap-2 align-items-end mb-3">
              <Form.Group controlId="table-output">
                <Form.Label className="small mb-1">Output name</Form.Label>
                <Form.Control
                  size="sm"
                  value={outputName}
                  onChange={(event) => setOutputName(event.target.value)}
                />
              </Form.Group>
              {columns.length === 0 && inputs.length > 0 && (
                <Button size="sm" variant="outline-primary" onClick={createFromInputs}>
                  Create columns from inputs
                </Button>
              )}
              <Button size="sm" variant="outline-secondary" onClick={addColumn}>
                Add column
              </Button>
            </div>

            {columns.length > 0 && (
              <Table size="sm" bordered>
                <thead>
                  <tr>
                    {columns.map((column, index) => (
                      <th key={column.id ?? index}>
                        <Form.Control
                          size="sm"
                          aria-label={`Column ${index + 1} label`}
                          placeholder="Consideration"
                          value={column.label}
                          onChange={(event) =>
                            setColumns((current) =>
                              current.map((entry, at) =>
                                at === index
                                  ? { ...entry, label: event.target.value }
                                  : entry
                              )
                            )
                          }
                        />
                      </th>
                    ))}
                    <th style={{ minWidth: '10rem' }}>{outputName}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>{renderRows(false)}</tbody>
              </Table>
            )}

            <Button
              size="sm"
              variant="outline-secondary"
              className="me-2"
              onClick={() => addRule(false)}
              disabled={columns.length === 0}
            >
              Add rule
            </Button>

            {columns.length > 0 && (
              <>
                <h6 className="mt-3">
                  Exceptions{' '}
                  <span className="text-muted small fw-normal">
                    — the else clause: consulted only when no rule above matches
                  </span>
                </h6>
                <Table size="sm" bordered>
                  <tbody>{renderRows(true)}</tbody>
                </Table>
                <Button
                  size="sm"
                  variant="outline-secondary"
                  onClick={() => addRule(true)}
                >
                  Add exception
                </Button>
              </>
            )}
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
        <Button onClick={() => void save()}>Save table</Button>
      </Modal.Footer>
    </Modal>
  );
}

export default DecisionTableEditor;
