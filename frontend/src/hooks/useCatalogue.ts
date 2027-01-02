import { useCallback, useEffect, useState } from 'react';
import { catalogueApi, type CatalogueEntry, type CatalogueKind } from '../services/api';
import { findEntry } from '../utils/catalogue';

type Lists = Record<CatalogueKind, CatalogueEntry[]>;

const EMPTY: Lists = { systems: [], roles: [], documents: [] };

export interface Catalogue extends Lists {
  /**
   * The name a typed one means, putting it on the list if it is new.
   *
   * Only in this window: the save that carries the step is what records it, so
   * a name typed and then taken back never reaches the organisation's list.
   */
  nameFor: (kind: CatalogueKind, spoken: string) => string;
}

function newEntry(name: string): CatalogueEntry {
  return {
    id: `new-${name}`,
    name,
    aliases: [],
    lifecycle: 'in_use',
    description: null,
    added_while_mapping: true,
    uses: [],
  };
}

/** The organisation's systems, roles and documents, for the pickers. */
export function useCatalogue(): Catalogue {
  const [lists, setLists] = useState<Lists>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      catalogueApi.list('systems'),
      catalogueApi.list('roles'),
      catalogueApi.list('documents'),
    ])
      .then(([systems, roles, documents]) => {
        if (!cancelled) setLists({ systems, roles, documents });
      })
      // Capture works without suggestions; a typed name is still recorded.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const nameFor = useCallback(
    (kind: CatalogueKind, spoken: string) => {
      const known = findEntry(lists[kind], spoken);
      if (known) return known.name;

      const name = spoken.trim();
      setLists((current) =>
        findEntry(current[kind], name)
          ? current
          : { ...current, [kind]: [...current[kind], newEntry(name)] }
      );
      return name;
    },
    [lists]
  );

  return { ...lists, nameFor };
}
