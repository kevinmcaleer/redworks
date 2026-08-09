import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Container,
  Form,
  Modal,
  Row,
  Spinner,
  Table,
} from 'react-bootstrap';
import {
  exportsApi,
  glossaryApi,
  mapsApi,
  type GlossaryTerm,
  type GlossaryVisibility,
  type PropertyDefinition,
} from '../services/api';
import { useAuth } from '../hooks/useAuth';

const VISIBILITY_LABELS: Record<GlossaryVisibility, string> = {
  when_used: 'while used',
  always: 'always shown',
  preferred: 'preferred',
};

const VISIBILITY_HELP: Record<GlossaryVisibility, string> = {
  when_used: 'Offered while something still uses it',
  always: 'Part of the vocabulary whether used or not',
  preferred: 'Always shown, and offered first',
};

function visibilityVariant(status: GlossaryVisibility): string {
  if (status === 'preferred') return 'primary';
  if (status === 'always') return 'secondary';
  return 'light';
}

/**
 * The organisation's vocabulary, category by category.
 *
 * Everyone reads it — the point of a shared vocabulary is that it is shared.
 * Curation (descriptions, visibility, adding ahead of use, removal) is admin
 * work, so those controls only appear for one.
 */
function Glossary() {
  const { isAdmin } = useAuth();

  const [terms, setTerms] = useState<GlossaryTerm[]>([]);
  const [definitions, setDefinitions] = useState<PropertyDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [newValue, setNewValue] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newVisibility, setNewVisibility] = useState<GlossaryVisibility>('always');

  const [editing, setEditing] = useState<GlossaryTerm | null>(null);
  const [removing, setRemoving] = useState<GlossaryTerm | null>(null);

  const load = useCallback(async () => {
    try {
      const [termList, defs] = await Promise.all([
        glossaryApi.browse(),
        mapsApi.propertyDefinitions(),
      ]);
      setTerms(termList);
      setDefinitions(defs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The glossary could not load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const labelFor = useCallback(
    (category: string) =>
      definitions.find((definition) => definition.key === category)?.label ?? category,
    [definitions]
  );

  /** Categories in Details-tab order, then anything else the glossary holds. */
  const categories = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const shown = needle
      ? terms.filter(
          (term) =>
            term.value.toLowerCase().includes(needle) ||
            (term.description ?? '').toLowerCase().includes(needle)
        )
      : terms;

    const grouped = new Map<string, GlossaryTerm[]>();
    for (const term of shown) {
      grouped.set(term.category, [...(grouped.get(term.category) ?? []), term]);
    }

    const ordered: [string, GlossaryTerm[]][] = [];
    for (const definition of definitions) {
      const entry = grouped.get(definition.key);
      if (entry) {
        ordered.push([definition.key, entry]);
        grouped.delete(definition.key);
      }
    }
    for (const [category, entry] of [...grouped.entries()].sort()) {
      ordered.push([category, entry]);
    }
    return ordered;
  }, [terms, definitions, search]);

  const apply = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That change was refused');
    }
  };

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!addingTo || !newValue.trim()) return;
    await apply(() =>
      glossaryApi.add({
        category: addingTo,
        value: newValue.trim(),
        description: newDescription.trim() || null,
        visibility_status: newVisibility,
      })
    );
    setNewValue('');
    setNewDescription('');
  };

  /** Text-bearing properties are the ones whose answers are vocabulary. */
  const addableCategories = definitions.filter(
    (definition) =>
      definition.value_type === 'text' || definition.value_type === 'text_list'
  );

  if (loading) {
    return (
      <Container className="py-5 text-center" role="status">
        <Spinner animation="border" />
        <p className="text-muted mt-2 mb-0">Loading the glossary…</p>
      </Container>
    );
  }

  return (
    <Container className="py-4" style={{ maxWidth: 900 }}>
      <Row className="mb-3 align-items-end">
        <Col>
          <h1>Glossary</h1>
          <p className="text-muted mb-0">
            Every term the organisation documents with, captured as it is typed.
            Type-ahead offers these back, so vocabulary stays consistent.
          </p>
        </Col>
        <Col md={4} className="d-flex gap-2">
          <Form.Control
            placeholder="Find a term…"
            aria-label="Find a term"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <a
            className="btn btn-outline-secondary"
            href={exportsApi.glossaryUrl()}
            download
          >
            Export
          </a>
        </Col>
      </Row>

      {error && (
        <Alert variant="danger" dismissible onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {isAdmin && (
        <Card className="mb-4">
          <Card.Header>Add a term ahead of use</Card.Header>
          <Card.Body>
            <Form onSubmit={handleAdd}>
              <Row className="g-2 align-items-end">
                <Col md={3}>
                  <Form.Group controlId="glossary-category">
                    <Form.Label>Category</Form.Label>
                    <Form.Select
                      value={addingTo ?? ''}
                      onChange={(event) => setAddingTo(event.target.value || null)}
                    >
                      <option value="">Choose…</option>
                      {addableCategories.map((definition) => (
                        <option key={definition.key} value={definition.key}>
                          {definition.label}
                        </option>
                      ))}
                    </Form.Select>
                  </Form.Group>
                </Col>
                <Col md={3}>
                  <Form.Group controlId="glossary-value">
                    <Form.Label>Term</Form.Label>
                    <Form.Control
                      value={newValue}
                      onChange={(event) => setNewValue(event.target.value)}
                      placeholder="e.g. Finance Dept"
                    />
                  </Form.Group>
                </Col>
                <Col md={2}>
                  <Form.Group controlId="glossary-visibility">
                    <Form.Label>Visibility</Form.Label>
                    <Form.Select
                      value={newVisibility}
                      onChange={(event) =>
                        setNewVisibility(event.target.value as GlossaryVisibility)
                      }
                    >
                      {(Object.keys(VISIBILITY_LABELS) as GlossaryVisibility[]).map(
                        (status) => (
                          <option key={status} value={status}>
                            {VISIBILITY_LABELS[status]}
                          </option>
                        )
                      )}
                    </Form.Select>
                  </Form.Group>
                </Col>
                <Col md={2}>
                  <Form.Group controlId="glossary-description">
                    <Form.Label>Description</Form.Label>
                    <Form.Control
                      value={newDescription}
                      onChange={(event) => setNewDescription(event.target.value)}
                    />
                  </Form.Group>
                </Col>
                <Col md={2}>
                  <Button
                    type="submit"
                    className="w-100"
                    disabled={!addingTo || !newValue.trim()}
                  >
                    Add term
                  </Button>
                </Col>
              </Row>
            </Form>
          </Card.Body>
        </Card>
      )}

      {categories.length === 0 && (
        <Alert variant="light" className="border">
          {search.trim()
            ? 'Nothing matches that.'
            : 'Nothing captured yet. Terms appear here as process details are typed.'}
        </Alert>
      )}

      {categories.map(([category, entries]) => (
        <Card className="mb-3" key={category}>
          <Card.Header className="d-flex align-items-center">
            {labelFor(category)}
            <span className="text-muted small ms-2">
              {entries.length} {entries.length === 1 ? 'term' : 'terms'}
            </span>
          </Card.Header>
          <Table hover className="mb-0 align-middle">
            <tbody>
              {entries.map((term) => (
                <tr key={term.id}>
                  <td>
                    <strong>{term.value}</strong>
                    {term.description && (
                      <div className="small text-muted">{term.description}</div>
                    )}
                  </td>
                  <td className="text-muted small" style={{ width: '8rem' }}>
                    {term.used_count === 0
                      ? 'unused'
                      : `used ${term.used_count} ${term.used_count === 1 ? 'time' : 'times'}`}
                  </td>
                  <td style={{ width: '10rem' }}>
                    <Badge
                      bg={visibilityVariant(term.visibility_status)}
                      text={term.visibility_status === 'when_used' ? 'dark' : undefined}
                      title={VISIBILITY_HELP[term.visibility_status]}
                    >
                      {VISIBILITY_LABELS[term.visibility_status]}
                    </Badge>
                  </td>
                  {isAdmin && (
                    <td className="text-end" style={{ width: '10rem' }}>
                      <Button
                        variant="outline-secondary"
                        size="sm"
                        className="me-2"
                        onClick={() => setEditing(term)}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="outline-danger"
                        size="sm"
                        onClick={() => setRemoving(term)}
                      >
                        Remove
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ))}

      {editing && (
        <EditTermModal
          term={editing}
          categoryLabel={labelFor(editing.category)}
          onClose={() => setEditing(null)}
          onSave={(changes) => {
            const target = editing;
            setEditing(null);
            void apply(() => glossaryApi.update(target.id, changes));
          }}
        />
      )}

      <Modal show={removing !== null} onHide={() => setRemoving(null)}>
        <Modal.Header closeButton>
          <Modal.Title>Remove term</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          Remove <strong>{removing?.value}</strong> from the glossary? Elements
          that answered with it keep their answers; it just stops being offered.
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
              if (target) void apply(() => glossaryApi.remove(target.id));
            }}
          >
            Remove
          </Button>
        </Modal.Footer>
      </Modal>
    </Container>
  );
}

interface EditTermModalProps {
  term: GlossaryTerm;
  categoryLabel: string;
  onClose: () => void;
  onSave: (changes: {
    description: string | null;
    visibility_status: GlossaryVisibility;
  }) => void;
}

function EditTermModal({ term, categoryLabel, onClose, onSave }: EditTermModalProps) {
  const [description, setDescription] = useState(term.description ?? '');
  const [visibility, setVisibility] = useState<GlossaryVisibility>(
    term.visibility_status
  );

  return (
    <Modal show onHide={onClose}>
      <Modal.Header closeButton>
        <Modal.Title>
          {term.value} <span className="text-muted small">{categoryLabel}</span>
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <Form.Group className="mb-3" controlId="edit-term-description">
          <Form.Label>Description</Form.Label>
          <Form.Control
            as="textarea"
            rows={2}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What this term means here"
          />
        </Form.Group>
        <Form.Group controlId="edit-term-visibility">
          <Form.Label>Visibility</Form.Label>
          <Form.Select
            value={visibility}
            onChange={(event) => setVisibility(event.target.value as GlossaryVisibility)}
          >
            {(Object.keys(VISIBILITY_LABELS) as GlossaryVisibility[]).map((status) => (
              <option key={status} value={status}>
                {VISIBILITY_LABELS[status]} — {VISIBILITY_HELP[status]}
              </option>
            ))}
          </Form.Select>
        </Form.Group>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          onClick={() =>
            onSave({
              description: description.trim() || null,
              visibility_status: visibility,
            })
          }
        >
          Save
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

export default Glossary;
