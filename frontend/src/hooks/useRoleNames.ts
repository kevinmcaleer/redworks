import { useEffect, useState } from 'react';
import { catalogueApi } from '../services/api';

/** The names of the organisation's roles, to choose one from. */
export function useRoleNames(): string[] {
  const [names, setNames] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    catalogueApi
      .list('roles')
      .then((roles) => {
        if (!cancelled) setNames(roles.map((role) => role.name));
      })
      // What is already chosen still shows; only changing it needs the list.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return names;
}
