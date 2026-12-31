import { useEffect, useMemo, useState } from 'react';
import { Button } from 'react-bootstrap';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { mapsApi, type Caller, type MapView } from '../../services/api';
import { crumbPath, parseTrail } from '../../utils/breadcrumbs';

/** The way back up: the list of processes, then each one you came through. */
export function ProcessTrail({ view }: { view: MapView }) {
  const navigate = useNavigate();
  const { search } = useLocation();
  const trail = useMemo(() => parseTrail(search), [search]);
  // One list call rather than one fetch per crumb: the trail is short, but a
  // fetch each would make going down a level slower the deeper you were.
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!trail.length) return;
    let cancelled = false;
    mapsApi
      .list()
      .then((maps) => {
        if (!cancelled) setNames(Object.fromEntries(maps.map((m) => [m.id, m.name])));
      })
      // A trail that cannot be named still navigates.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [trail.length]);

  return (
    <nav aria-label="Process hierarchy" className="process-trail">
      <Link to="/">Processes</Link>
      <span aria-hidden="true">/</span>
      {trail.map((id, index) => (
        <span key={id}>
          <Button
            variant="link"
            size="sm"
            className="p-0"
            onClick={() => navigate(crumbPath(trail, index, view))}
          >
            {names[id] ?? 'Process'}
          </Button>{' '}
          <span aria-hidden="true">/</span>
        </span>
      ))}
    </nav>
  );
}

/**
 * The steps elsewhere that open this process.
 *
 * Only when it was opened without a trail, from search or a bookmark: the
 * trail already says which parent you came from, where this can only offer
 * the choice.
 */
export function ProcessCallers({ mapId, view }: { mapId: string; view: MapView }) {
  const navigate = useNavigate();
  const { search } = useLocation();
  const [callers, setCallers] = useState<Caller[]>([]);
  const hasTrail = parseTrail(search).length > 0;

  useEffect(() => {
    if (hasTrail) return;
    let cancelled = false;
    mapsApi
      .getCallers(mapId)
      .then((found) => {
        if (!cancelled) setCallers(found);
      })
      // A hint, not the page.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapId, hasTrail]);

  if (hasTrail || callers.length === 0) return null;

  return (
    <p className="process-callers" aria-label="Called from">
      A step of:{' '}
      {callers.map((caller, index) => (
        <span key={`${caller.map_id}-${caller.node_id}`}>
          {index > 0 && ', '}
          <Button
            variant="link"
            size="sm"
            className="p-0 align-baseline"
            onClick={() => navigate(`/maps/${caller.map_id}/${view}`)}
          >
            {caller.node_label
              ? `${caller.map_name} — ${caller.node_label}`
              : caller.map_name}
          </Button>
        </span>
      ))}
    </p>
  );
}
