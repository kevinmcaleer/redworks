import { useCallback, useEffect, useState } from 'react';
import {
  documentsApi,
  type DocumentChanges,
  type DocumentRegister,
} from '../services/api';
import { savesSettled } from '../utils/pendingSaves';

interface DocumentsOptions {
  /** The process being looked at, so that its last edit is waited for. */
  mapId?: string;
  published?: boolean;
}

export interface DocumentsState {
  register: DocumentRegister | null;
  error: string | null;
  reload: () => Promise<void>;
  /** Change what is true of one document. Says so when it is refused. */
  update: (id: string, changes: DocumentChanges) => Promise<void>;
}

const words = (err: unknown, otherwise: string) =>
  err instanceof Error ? err.message : otherwise;

/** Every document of the organisation, and what each step does to it. */
export function useDocuments({
  mapId,
  published = false,
}: DocumentsOptions = {}): DocumentsState {
  const [register, setRegister] = useState<DocumentRegister | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async () => {
    if (mapId) await savesSettled(mapId);
    return documentsApi.get({ mapId, published });
  }, [mapId, published]);

  useEffect(() => {
    let cancelled = false;
    read()
      .then((found) => {
        if (!cancelled) setRegister(found);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(words(err, 'The documents could not load'));
      });
    return () => {
      cancelled = true;
    };
  }, [read]);

  const reload = useCallback(async () => setRegister(await read()), [read]);

  const update = useCallback(async (id: string, changes: DocumentChanges) => {
    setError(null);
    try {
      const changed = await documentsApi.update(id, changes);
      setRegister(
        (current) =>
          current && {
            ...current,
            documents: current.documents.map((each) => (each.id === id ? changed : each)),
          },
      );
    } catch (err) {
      setError(words(err, 'That could not be saved'));
    }
  }, []);

  return { register, error, reload, update };
}
