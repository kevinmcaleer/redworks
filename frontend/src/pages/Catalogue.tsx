import { useEffect, useState } from 'react';
import { Alert, Button, Container, Form, Nav, Spinner, Table } from 'react-bootstrap';
import { Link, useSearchParams } from 'react-router-dom';
import {
  catalogueApi,
  type CatalogueEntry,
  type CatalogueKind,
  type CatalogueUse,
  type Lifecycle,
} from '../services/api';
import DocumentTable from '../components/documents/DocumentTable';
import { useAuth } from '../hooks/useAuth';

const KINDS: { key: CatalogueKind; label: string; add: string }[] = [
  { key: 'systems', label: 'Systems', add: 'Name of a system, such as SAP APO' },
  { key: 'roles', label: 'Roles', add: 'Name of a role, such as Demand planner' },
  {
    key: 'documents',
    label: 'Documents',
    add: 'Name of a document, such as Project brief',
  },
];

const LIFECYCLES: { value: Lifecycle; label: string }[] = [
  { value: 'in_use', label: 'In use' },
  { value: 'planned', label: 'Planned' },
  { value: 'being_replaced', label: 'Being replaced' },
  { value: 'retired', label: 'Retired' },
];

/** The organisation's one list each of systems, roles and documents. */
function Catalogue() {
  const { user, can, isVerified } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const wanted = searchParams.get('list');
  const kind = KINDS.find(({ key }) => key === wanted)?.key ?? 'systems';
  const [entries, setEntries] = useState<CatalogueEntry[] | null>(null);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bumped after a change, so the list is what the server now has.
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    let cancelled = false;
    catalogueApi
      .list(kind)
      .then((found) => {
        if (!cancelled) setEntries(found);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'The list could not load');
      });
    return () => {
      cancelled = true;
    };
  }, [kind, changes]);

  const show = (next: CatalogueKind) => {
    if (next === kind) return;
    setEntries(null);
    setNotice(null);
    setError(null);
    setSearchParams(next === 'systems' ? {} : { list: next }, { replace: true });
  };

  /** Run a change, then show the list as the server now has it. */
  const change = async (work: () => Promise<string | null>) => {
    setError(null);
    setNotice(null);
    try {
      setNotice(await work());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That could not be saved');
    }
    setChanges((count) => count + 1);
  };

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const spoken = name.trim();
    if (!spoken) return;
    void change(async () => {
      const known = new Set(entries?.map((entry) => entry.id));
      const entry = await catalogueApi.add(kind, spoken);
      setName('');
      return known.has(entry.id) ? `${entry.name} is already on the list.` : null;
    });
  };

  const { add: addHint } = KINDS.find((entry) => entry.key === kind)!;

  return (
    <Container className="py-4 overflow-auto">
      <h1>Systems, roles and documents</h1>
      <p className="text-muted">
        One list for {user?.organization_name ?? 'your organisation'}. Anyone can add to
        it here or while mapping.
      </p>
      <Nav
        variant="tabs"
        role="tablist"
        activeKey={kind}
        className="mb-3"
        aria-label="Which list"
      >
        {KINDS.map((entry) => (
          <Nav.Item key={entry.key}>
            <Nav.Link eventKey={entry.key} onClick={() => show(entry.key)}>
              {entry.label}
            </Nav.Link>
          </Nav.Item>
        ))}
      </Nav>

      {isVerified && (
        <Form className="d-flex gap-2 mb-3" onSubmit={add}>
          <Form.Control
            style={{ maxWidth: 340 }}
            aria-label={addHint}
            placeholder={addHint}
            value={name}
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" disabled={!name.trim()}>
            Add
          </Button>
        </Form>
      )}
      {notice && <Alert variant="info">{notice}</Alert>}
      {error && <Alert variant="danger">{error}</Alert>}

      {kind === 'documents' && <DocumentTable key={changes} />}
      {kind !== 'documents' && entries === null && !error && (
        <div className="text-center py-5" role="status">
          <Spinner animation="border" />
        </div>
      )}
      {kind !== 'documents' && entries?.length === 0 && (
        <p className="text-muted">
          Nothing here yet. Names are added as you map, or you can add one above.
        </p>
      )}
      {kind !== 'documents' && entries !== null && entries.length > 0 && (
        <div className="data-table table-responsive">
          <Table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Also known as</th>
                <th scope="col">Status</th>
                <th scope="col">Where used</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <EntryRow
                  // A refused change puts the row back to what is stored.
                  key={`${entry.id}-${entry.name}-${entry.aliases.join()}-${error}`}
                  kind={kind}
                  entry={entry}
                  readOnly={!can('editor')}
                  onChange={(data) =>
                    void change(async () => {
                      await catalogueApi.update(kind, entry.id, data);
                      return null;
                    })
                  }
                />
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </Container>
  );
}

function EntryRow({
  kind,
  entry,
  readOnly,
  onChange,
}: {
  kind: CatalogueKind;
  entry: CatalogueEntry;
  readOnly: boolean;
  onChange: (data: Parameters<typeof catalogueApi.update>[2]) => void;
}) {
  const [name, setName] = useState(entry.name);
  const [aliases, setAliases] = useState(entry.aliases.join(', '));

  const saveName = () => {
    const wanted = name.trim();
    if (!wanted) setName(entry.name);
    else if (wanted !== entry.name) onChange({ name: wanted });
  };
  const saveAliases = () => {
    const wanted = aliases
      .split(',')
      .map((alias) => alias.trim())
      .filter(Boolean);
    if (wanted.join() !== entry.aliases.join()) onChange({ aliases: wanted });
  };
  const saveOnEnter = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Enter') event.currentTarget.blur();
  };

  return (
    <tr>
      <th scope="row">
        <Form.Control
          className="quiet-field"
          aria-label={`Name of ${entry.name}`}
          readOnly={readOnly}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={saveName}
          onKeyDown={saveOnEnter}
        />
        {entry.added_while_mapping && (
          <span className="badge bg-info mt-2">Added while mapping</span>
        )}
      </th>
      <td>
        <Form.Control
          className="quiet-field"
          aria-label={`Other names for ${entry.name}`}
          placeholder={readOnly ? '' : 'Other names people use'}
          readOnly={readOnly}
          value={aliases}
          onChange={(event) => setAliases(event.target.value)}
          onBlur={saveAliases}
          onKeyDown={saveOnEnter}
        />
      </td>
      <td>
        <Form.Select
          className="quiet-field"
          aria-label={`Status of ${entry.name}`}
          disabled={readOnly}
          value={entry.lifecycle}
          onChange={(event) => onChange({ lifecycle: event.target.value as Lifecycle })}
        >
          {LIFECYCLES.map((lifecycle) => (
            <option key={lifecycle.value} value={lifecycle.value}>
              {lifecycle.label}
            </option>
          ))}
        </Form.Select>
      </td>
      <td className="small">
        <WhereUsed kind={kind} name={entry.name} uses={entry.uses} />
      </td>
    </tr>
  );
}

function WhereUsed({
  kind,
  name,
  uses,
}: {
  kind: CatalogueKind;
  name: string;
  uses: CatalogueUse[];
}) {
  if (uses.length === 0) return <span className="text-muted">Not used yet</span>;

  const maps = new Map(uses.map((use) => [use.map_id, use.map_name]));
  const query = kind === 'systems' ? `?system=${encodeURIComponent(name)}` : '';
  return [...maps].map(([mapId, mapName]) => (
    <div key={mapId}>
      <Link to={`/maps/${mapId}/map${query}`}>{mapName}</Link>
      <div className="text-muted">
        {uses
          .filter((use) => use.map_id === mapId)
          .map((use) => use.label || 'Unnamed step')
          .join(', ')}
      </div>
    </div>
  ));
}

export default Catalogue;
