import { useEffect, useState } from 'react';
import { Alert, Badge, Spinner } from 'react-bootstrap';
import { mapsApi, type Discovery, type DiscoveryActivity } from '../../services/api';

/**
 * The published discovery outline, read-only.
 *
 * A plain nested list rather than the capture editor with typing disabled:
 * View mode is for reading, and a form full of disabled inputs reads as
 * something broken rather than something finished.
 */
function PublishedOutline({ mapId }: { mapId: string }) {
  const [outline, setOutline] = useState<Discovery | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    mapsApi
      .getDiscovery(mapId, true)
      .then((loaded) => {
        if (!cancelled) setOutline(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'The published outline could not load'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mapId]);

  if (error) {
    return (
      <Alert variant="light" className="border m-4">
        {error}
      </Alert>
    );
  }

  if (!outline) {
    return (
      <div className="text-center py-5 w-100" role="status">
        <Spinner animation="border" />
      </div>
    );
  }

  const renderActivities = (activities: DiscoveryActivity[]) => (
    <ul className="published-outline-activities">
      {activities.map((activity) => (
        <li key={activity.id ?? activity.local_id}>
          <span>{activity.label || 'Untitled activity'}</span>
          {activity.participant && (
            <Badge bg="light" text="dark" className="ms-2">
              {activity.participant}
            </Badge>
          )}
          {activity.children.length > 0 && renderActivities(activity.children)}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="published-outline p-4 overflow-auto w-100">
      {outline.milestones.map((milestone) => (
        <section key={milestone.id ?? milestone.local_id} className="mb-3">
          <h5 className="mb-1">
            {milestone.color && (
              <span
                className="doc-milestone-color me-2 d-inline-block"
                style={{ backgroundColor: milestone.color }}
                aria-hidden="true"
              />
            )}
            {milestone.name}
          </h5>
          {milestone.activities.length > 0 ? (
            renderActivities(milestone.activities)
          ) : (
            <p className="text-muted small mb-0">Nothing in this stage.</p>
          )}
        </section>
      ))}
      {outline.unassigned.length > 0 && (
        <section>
          <h5 className="text-muted mb-1">Not in a milestone</h5>
          {renderActivities(outline.unassigned)}
        </section>
      )}
      {outline.milestones.length === 0 && outline.unassigned.length === 0 && (
        <Alert variant="light" className="border">
          The published version has no outline.
        </Alert>
      )}
    </div>
  );
}

export default PublishedOutline;
