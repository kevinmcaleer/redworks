import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  ButtonGroup,
  Col,
  Container,
  Form,
  Row,
  Spinner,
} from 'react-bootstrap';
import { Link } from 'react-router-dom';
import {
  spacesApi,
  streamApi,
  type Space,
  type StreamEntry,
} from '../services/api';
import { onMessage } from '../services/realtime';

const PAGE = 50;

/**
 * The activity stream: who did what, account-wide, newest first.
 *
 * Built on the revision trail, so it costs nothing to keep: every mutation
 * already lands there attributed. Followed Items narrows it to the
 * blueprints and activities the caller has chosen to care about.
 */
function ActivityStream() {
  const [entries, setEntries] = useState<StreamEntry[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [exhausted, setExhausted] = useState(false);

  const [followedOnly, setFollowedOnly] = useState(false);
  const [actor, setActor] = useState('');
  const [spaceId, setSpaceId] = useState('');

  useEffect(() => {
    spacesApi
      .list()
      .then(setSpaces)
      .catch(() => undefined);
  }, []);

  const load = useCallback(
    (offset: number) =>
      streamApi
        .list({
          followed: followedOnly,
          actor: actor.trim() || undefined,
          spaceId: spaceId || undefined,
          limit: PAGE,
          offset,
        })
        .then((page) => {
          setEntries((current) =>
            offset === 0 ? page.entries : [...current, ...page.entries]
          );
          setExhausted(page.entries.length < PAGE);
          setError(null);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'The stream could not load');
        })
        .finally(() => setBusy(false)),
    [followedOnly, actor, spaceId]
  );

  useEffect(() => {
    void load(0);
  }, [load]);

  // Live: the stream refreshes itself when the organisation does anything.
  useEffect(
    () =>
      onMessage((message) => {
        if (message.type === 'activity') void load(0);
      }),
    [load]
  );

  return (
    <Container className="py-4" style={{ maxWidth: 860 }}>
      <h1>Activity</h1>
      <Row className="g-2 align-items-center mb-3">
        <Col xs="auto">
          <ButtonGroup size="sm" aria-label="Stream scope">
            <Button
              variant={followedOnly ? 'outline-secondary' : 'secondary'}
              onClick={() => setFollowedOnly(false)}
            >
              All Activity
            </Button>
            <Button
              variant={followedOnly ? 'secondary' : 'outline-secondary'}
              onClick={() => setFollowedOnly(true)}
            >
              Followed Items
            </Button>
          </ButtonGroup>
        </Col>
        <Col xs="auto">
          <Form.Control
            size="sm"
            placeholder="By person…"
            aria-label="Filter by person"
            value={actor}
            onChange={(event) => setActor(event.target.value)}
          />
        </Col>
        <Col xs="auto">
          <Form.Select
            size="sm"
            aria-label="Filter by space"
            value={spaceId}
            onChange={(event) => setSpaceId(event.target.value)}
          >
            <option value="">Every space</option>
            {spaces.map((space) => (
              <option key={space.id} value={space.id}>
                {space.name}
              </option>
            ))}
          </Form.Select>
        </Col>
      </Row>

      {error && <Alert variant="danger">{error}</Alert>}

      <ul className="list-unstyled">
        {entries.map((entry) => (
          <li key={entry.id} className="border-bottom py-2">
            <div>
              <strong>{entry.actor_label}</strong>{' '}
              <span className="text-muted small">
                {new Date(entry.created_at).toLocaleString()}
              </span>
            </div>
            <div className="small">
              {entry.detail ?? entry.change_type.replace(/[._]/g, ' ')} —{' '}
              <Link
                to={
                  entry.target_kind === 'node' && entry.target_id
                    ? `/maps/${entry.map_id}/documentation#el-${entry.target_id}`
                    : `/maps/${entry.map_id}`
                }
              >
                {entry.map_name}
              </Link>
              {entry.target_label && (
                <span className="text-muted"> · {entry.target_label}</span>
              )}
            </div>
          </li>
        ))}
      </ul>

      {busy && (
        <div className="text-center py-3" role="status">
          <Spinner animation="border" size="sm" />
        </div>
      )}
      {!busy && entries.length === 0 && (
        <p className="text-muted">
          {followedOnly
            ? 'Nothing has happened to what you follow.'
            : 'Nothing has happened yet.'}
        </p>
      )}
      {!busy && !exhausted && entries.length > 0 && (
        <Button variant="outline-secondary" size="sm" onClick={() => void load(entries.length)}>
          Show older
        </Button>
      )}
    </Container>
  );
}

export default ActivityStream;
