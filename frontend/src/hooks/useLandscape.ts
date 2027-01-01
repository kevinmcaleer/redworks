import { useCallback, useEffect, useMemo, useState } from 'react';
import { landscapeApi, type Landscape } from '../services/api';
import { buildTree, type Tree } from '../utils/landscape';

export interface LandscapeState {
  landscape: Landscape | null;
  tree: Tree | null;
  loading: boolean;
  error: string | null;
  /** Read it again, after something in it was changed. */
  reload: () => Promise<void>;
}

/** The organisation's areas, processes and hand-overs, in one read. */
export function useLandscape(): LandscapeState {
  const [landscape, setLandscape] = useState<Landscape | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setLandscape(await landscapeApi.get());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the processes');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const tree = useMemo(() => (landscape ? buildTree(landscape) : null), [landscape]);
  return { landscape, tree, loading, error, reload };
}
