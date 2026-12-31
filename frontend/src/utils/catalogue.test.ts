import { describe, expect, it } from 'vitest';
import type { CatalogueEntry } from '../services/api';
import { findEntry, searchEntries } from './catalogue';

function entry(name: string, over: Partial<CatalogueEntry> = {}): CatalogueEntry {
  return {
    id: name,
    name,
    aliases: [],
    lifecycle: 'in_use',
    description: null,
    added_while_mapping: false,
    uses: [],
    ...over,
  };
}

const ENTRIES = [
  entry('SAP APO', { aliases: ['Advanced Planner'] }),
  entry('APO Reports'),
  entry('Excel'),
  entry('Old APO', { lifecycle: 'retired' }),
];

describe('finding systems and roles', () => {
  it('knows an entry by its name or another name for it', () => {
    expect(findEntry(ENTRIES, ' sap apo ')?.name).toBe('SAP APO');
    expect(findEntry(ENTRIES, 'advanced planner')?.name).toBe('SAP APO');
    expect(findEntry(ENTRIES, 'apo')).toBeUndefined();
  });

  it('offers what starts with the letters first, and nothing retired', () => {
    expect(searchEntries(ENTRIES, 'apo').map((e) => e.name)).toEqual([
      'APO Reports',
      'SAP APO',
    ]);
    expect(searchEntries(ENTRIES, 'advanced').map((e) => e.name)).toEqual(['SAP APO']);
  });

  it('offers everything in use before anything is typed', () => {
    expect(searchEntries(ENTRIES, '')).toHaveLength(3);
  });
});
