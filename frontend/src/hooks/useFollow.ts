import { useCallback, useEffect, useState } from 'react';
import { followsApi } from '../services/api';

/** Whether this person follows a map. Null until it is known. */
export function useFollow(mapId: string | undefined): {
  following: boolean | null;
  toggleFollow: () => void;
} {
  const [following, setFollowing] = useState<boolean | null>(null);

  useEffect(() => {
    if (!mapId) return;
    let cancelled = false;
    followsApi
      .list()
      .then((follows) => {
        if (cancelled) return;
        setFollowing(
          follows.some(
            (follow) => follow.target_kind === 'map' && follow.target_id === mapId
          )
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapId]);

  const toggleFollow = useCallback(() => {
    if (!mapId || following === null) return;
    const next = !following;
    setFollowing(next);
    const request = next
      ? followsApi.follow('map', mapId, mapId)
      : followsApi.unfollow('map', mapId);
    void request.catch(() => setFollowing(!next));
  }, [mapId, following]);

  return { following, toggleFollow };
}
