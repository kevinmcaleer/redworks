import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Col,
  Container,
  Form,
  Row,
  Spinner,
  Table,
} from 'react-bootstrap';
import { Link, useSearchParams } from 'react-router-dom';
import {
  searchApi,
  spacesApi,
  type SearchResult,
  type Space,
} from '../services/api';

/**
 * Account-wide search: names, activity labels, descriptions, property values,
 * documentation — filtered to what the caller may see, exportable as CSV.
 */
function Search() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initial = searchParams.get('q') ?? '';

  const [term, setTerm] = useState(initial);
  const [asked, setAsked] = useState(initial);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [typeFilter, setTypeFilter] = useState('');
  const [spaceFilter, setSpaceFilter] = useState('');
  const [includeSubspaces, setIncludeSubspaces] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [publishedFilter, setPublishedFilter] = useState('');

  useEffect(() => {
    spacesApi
      .list()
      .then(setSpaces)
      .catch(() => undefined);
  }, []);

  const run = useCallback(
    (q: string) => {
      if (!q.trim()) return;
      setBusy(true);
      setError(null);
      searchApi
        .search(q.trim(), {
          types: typeFilter || undefined,
          spaceId: spaceFilter || undefined,
          includeSubspaces,
          status: statusFilter || undefined,
          published:
            publishedFilter === '' ? undefined : publishedFilter === 'true',
        })
        .then((page) => {
          setResults(page.results);
          setAsked(q.trim());
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'The search failed');
        })
        .finally(() => setBusy(false));
    },
    [typeFilter, spaceFilter, includeSubspaces, statusFilter, publishedFilter]
  );

  useEffect(() => {
    if (initial) run(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Container className="py-4" style={{ maxWidth: 960 }}>
      <h1>Search</h1>
      <Form
        onSubmit={(event) => {
          event.preventDefault();
          setSearchParams({ q: term }, { replace: true });
          run(term);
        }}
      >
        <Row className="g-2 align-items-end mb-3">
          <Col md={5}>
            <Form.Control
              autoFocus
              placeholder="Search names, labels, properties, documentation…"
              aria-label="Search term"
              value={term}
              onChange={(event) => setTerm(event.target.value)}
            />
          </Col>
          <Col md={2}>
            <Form.Select
              aria-label="Artifact type"
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value)}
            >
              <option value="">All artifacts</option>
              <option value="blueprint">Blueprints</option>
              <option value="space">Spaces</option>
            </Form.Select>
          </Col>
          <Col md={3}>
            <Form.Select
              aria-label="Space"
              value={spaceFilter}
              onChange={(event) => setSpaceFilter(event.target.value)}
            >
              <option value="">Every space</option>
              {spaces.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
            </Form.Select>
          </Col>
          <Col md={2}>
            <Button type="submit" className="w-100" disabled={busy || !term.trim()}>
              {busy ? 'Searching…' : 'Search'}
            </Button>
          </Col>
        </Row>
        <Row className="g-3 mb-3 align-items-center">
          {spaceFilter && (
            <Col xs="auto">
              <Form.Check
                type="checkbox"
                id="include-subspaces"
                label="Include subspaces"
                checked={includeSubspaces}
                onChange={(event) => setIncludeSubspaces(event.target.checked)}
              />
            </Col>
          )}
          <Col xs="auto">
            <Form.Select
              size="sm"
              aria-label="Status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="">Any status</option>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="archived">Archived</option>
            </Form.Select>
          </Col>
          <Col xs="auto">
            <Form.Select
              size="sm"
              aria-label="Publication"
              value={publishedFilter}
              onChange={(event) => setPublishedFilter(event.target.value)}
            >
              <option value="">Published or not</option>
              <option value="true">Published only</option>
              <option value="false">Never published</option>
            </Form.Select>
          </Col>
          {results !== null && (
            <Col xs="auto" className="ms-auto">
              <a
                className="btn btn-outline-secondary btn-sm"
                href={searchApi.csvUrl(asked)}
                download
              >
                Download CSV
              </a>
            </Col>
          )}
        </Row>
      </Form>

      {error && <Alert variant="danger">{error}</Alert>}
      {busy && (
        <div className="text-center py-4" role="status">
          <Spinner animation="border" />
        </div>
      )}

      {results !== null && !busy && (
        <>
          <p className="text-muted small">
            {results.length} {results.length === 1 ? 'result' : 'results'} for
            “{asked}”
          </p>
          <Table hover>
            <tbody>
              {results.map((result) => (
                <tr key={`${result.artifact_type}-${result.id}`}>
                  <td style={{ width: '6rem' }}>
                    <Badge bg={result.artifact_type === 'space' ? 'secondary' : 'primary'}>
                      {result.artifact_type}
                    </Badge>
                  </td>
                  <td>
                    {result.artifact_type === 'blueprint' ? (
                      <Link to={`/maps/${result.id}`}>{result.name}</Link>
                    ) : (
                      <Link to="/library">{result.name}</Link>
                    )}
                    {result.space_name && (
                      <span className="text-muted small"> in {result.space_name}</span>
                    )}
                  </td>
                  <td className="text-muted small">
                    matched: {result.matched_in.join(', ')}
                  </td>
                  <td style={{ width: '7rem' }}>
                    <Badge bg="light" text="dark">
                      {result.status}
                    </Badge>
                    {result.published && (
                      <Badge bg="success" className="ms-1">
                        published
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}
    </Container>
  );
}

export default Search;
