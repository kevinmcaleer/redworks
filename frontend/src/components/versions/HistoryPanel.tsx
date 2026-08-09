import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Offcanvas } from 'react-bootstrap';
import { revisionsApi, type RevisionEvent } from '../../services/api';

const PAGE = 50;

/** "details.updated" reads as "details updated". */
function words(changeType: string): string {
  return changeType.replace(/[._]/g, ' ');
}

/**
 * The revision trail: who changed what, newest first.
 */
function HistoryPanel({ mapId, onClose }: { mapId: string; onClose: () => void }) {
  const [events, setEvents] = useState<RevisionEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (offset: number) =>
      revisionsApi
        .list(mapId, PAGE, offset)
        .then((page) => {
          setTotal(page.total);
          setEvents((current) =>
            offset === 0 ? page.events : [...current, ...page.events]
          );
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'History could not load');
        }),
    [mapId]
  );

  useEffect(() => {
    void load(0);
  }, [load]);

  return (
    <Offcanvas show onHide={onClose} placement="end">
      <Offcanvas.Header closeButton>
        <Offcanvas.Title>History</Offcanvas.Title>
      </Offcanvas.Header>
      <Offcanvas.Body>
        {error && <Alert variant="danger">{error}</Alert>}
        {!error && events.length === 0 && (
          <p className="text-muted small">Nothing has changed yet.</p>
        )}

        <ul className="list-unstyled">
          {events.map((event) => (
            <li key={event.id} className="border-bottom py-2">
              <div>
                <strong>{event.actor_label}</strong>{' '}
                <span className="text-muted small">
                  {new Date(event.created_at).toLocaleString()}
                </span>
              </div>
              <div className="small">
                {event.detail ?? words(event.change_type)}
                {event.target_label && !event.detail && (
                  <> — {event.target_label}</>
                )}
              </div>
            </li>
          ))}
        </ul>

        {events.length < total && (
          <Button
            variant="outline-secondary"
            size="sm"
            onClick={() => void load(events.length)}
          >
            Show more ({total - events.length} older)
          </Button>
        )}
      </Offcanvas.Body>
    </Offcanvas>
  );
}

export default HistoryPanel;
