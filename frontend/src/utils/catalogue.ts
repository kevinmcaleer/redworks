import type { CatalogueEntry } from '../services/api';

/** Finding systems and roles by any name people use for them. */

const fold = (text: string) => text.trim().toLowerCase();

/** The entry a typed name means, by its name or an alias. A name wins. */
export function findEntry(
  entries: CatalogueEntry[],
  spoken: string
): CatalogueEntry | undefined {
  const wanted = fold(spoken);
  return (
    entries.find((entry) => fold(entry.name) === wanted) ??
    entries.find((entry) => entry.aliases.some((alias) => fold(alias) === wanted))
  );
}

/** Entries to offer for what has been typed. Retired ones are not. */
export function searchEntries(
  entries: CatalogueEntry[],
  typed: string
): CatalogueEntry[] {
  const wanted = fold(typed);
  const startsWith = (entry: CatalogueEntry) =>
    Number(!fold(entry.name).startsWith(wanted));
  return entries
    .filter((entry) => entry.lifecycle !== 'retired')
    .filter((entry) => [entry.name, ...entry.aliases].some((n) => fold(n).includes(wanted)))
    .sort((a, b) => startsWith(a) - startsWith(b) || a.name.localeCompare(b.name));
}
