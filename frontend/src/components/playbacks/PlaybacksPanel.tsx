import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Offcanvas } from 'react-bootstrap';
import { playbacksApi, type Playback } from '../../services/api';

interface PlaybacksPanelProps {
  mapId: string;
  /** Viewers and View mode: run only, from the published snapshot. */
  readOnly: boolean;
  published: boolean;
  onClose: () => void;
  onRun: (playback: Playback) => void;
  onAuthor: (playback: Playback | null) => void;
}

/**
 * The playback picker: every authored walk, with its name and the story its
 * description tells. Running is for anyone the blueprint is visible to;
 * authoring is editing.
 */
function PlaybacksPanel({
  mapId,
  readOnly,
  published,
  onClose,
  onRun,
  onAuthor,
}: PlaybacksPanelProps) {
  const [playbacks, setPlaybacks] = useState<Playback[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(
    () =>
      playbacksApi
        .list(mapId, published)
        .then(setPlaybacks)
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Playbacks could not load');
        }),
    [mapId, published]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const copyLink = (playback: Playback) => {
    const link = `${window.location.origin}/maps/${mapId}/diagram?playback=${playback.id}`;
    void navigator.clipboard?.writeText(link);
    setCopiedId(playback.id);
    window.setTimeout(
      () => setCopiedId((current) => (current === playback.id ? null : current)),
      1500
    );
  };

  return (
    <Offcanvas show onHide={onClose} placement="end">
      <Offcanvas.Header closeButton>
        <Offcanvas.Title>Playbacks</Offcanvas.Title>
      </Offcanvas.Header>
      <Offcanvas.Body>
        {error && (
          <Alert variant="danger" dismissible onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        {!readOnly && (
          <Button size="sm" className="mb-3" onClick={() => onAuthor(null)}>
            New playback
          </Button>
        )}

        {playbacks.length === 0 && (
          <p className="text-muted small">
            No playbacks yet. A playback steps someone through a chosen path —
            the happy path, the exception, the pitch.
          </p>
        )}

        <ul className="list-unstyled">
          {playbacks.map((playback) => (
            <li key={playback.id} className="border-bottom py-2">
              <div className="d-flex align-items-center gap-2">
                <strong>{playback.name}</strong>
                <Badge bg="light" text="dark">
                  {playback.steps.length} steps
                </Badge>
              </div>
              {playback.description && (
                <div className="text-muted small mb-1">{playback.description}</div>
              )}
              <div className="d-flex gap-2">
                <Button size="sm" variant="outline-primary" onClick={() => onRun(playback)}>
                  Run
                </Button>
                <Button
                  size="sm"
                  variant="outline-secondary"
                  onClick={() => copyLink(playback)}
                >
                  {copiedId === playback.id ? 'Copied!' : 'Copy link'}
                </Button>
                {!readOnly && (
                  <>
                    <Button
                      size="sm"
                      variant="outline-secondary"
                      onClick={() => onAuthor(playback)}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="outline-danger"
                      onClick={() =>
                        void playbacksApi
                          .remove(mapId, playback.id)
                          .then(load)
                          .catch((err: unknown) =>
                            setError(
                              err instanceof Error ? err.message : 'Could not delete'
                            )
                          )
                      }
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Offcanvas.Body>
    </Offcanvas>
  );
}

export default PlaybacksPanel;
