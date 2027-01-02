import { describe, expect, it } from 'vitest';
import { step } from '../test/outlines';
import type { CatalogueEntry } from '../services/api';
import {
  documentsOnMap,
  isTouched,
  likelyAction,
  stateOf,
  toggleDocument,
  withAction,
} from './stepDocuments';

describe('what a step most likely does to a document', () => {
  it.each([
    ['Approve the brief', 'normal', false, 'approve'],
    ['Sign the contract', 'normal', true, 'approve'],
    ['Archive the files', 'normal', false, 'archive'],
    ['Destroy old files', 'normal', false, 'destroy'],
    ['Go ahead?', 'normal', false, 'approve'],
    ['Look it over', 'check', false, 'review'],
    ['Draft the brief', 'normal', true, 'create'],
    ['Plan the project', 'normal', false, 'use'],
  ])('%s, a %s step', (label, subtype, isNew, action) => {
    expect(likelyAction({ label, subtype }, isNew)).toBe(action);
  });
});

describe('adding and taking off', () => {
  const brief = { document_id: 'd1', name: 'Brief', action: 'update' as const };

  it('adds a document with a first guess', () => {
    expect(toggleDocument(step('s', 'Plan it'), 'Brief', true)).toEqual([
      { name: 'Brief', action: 'create' },
    ]);
  });

  it('takes one off that is already there, however it is typed', () => {
    const has = step('s', 'Plan it', { documents: [brief] });
    expect(toggleDocument(has, ' brief ', false)).toEqual([]);
  });

  it('keeps the same thing said twice once', () => {
    const twice = [brief, { ...brief, action: 'approve' as const }];
    expect(withAction(twice, 1, 'update')).toEqual([brief]);
    expect(withAction(twice, 1, 'use')[1].action).toBe('use');
  });
});

describe('whether anything touches a document yet', () => {
  const outline = {
    milestones: [],
    unassigned: [
      step('s', 'Plan it', { documents: [{ name: 'Brief', action: 'create' }] }),
    ],
  };
  const known = [
    { name: 'Plan', aliases: [], uses: [{ node_id: 'x' }] },
    { name: 'Log', aliases: [], uses: [] },
  ] as unknown as CatalogueEntry[];

  it.each([
    ['brief', true],
    ['Plan', true],
    ['Log', false],
    ['New one', false],
  ])('%s: %s', (name, expected) => {
    expect(isTouched(outline, known, name)).toBe(expected);
  });
});

describe('documents on the process map', () => {
  it('says the state a step leaves a document in, unless the step has its own', () => {
    expect(stateOf({ name: 'Brief', action: 'approve' })).toBe('Approved');
    expect(stateOf({ name: 'Brief', action: 'approve', status: 'Signed off' })).toBe('Signed off');
    expect(stateOf({ name: 'Brief', action: 'use', status: ' ' })).toBeNull();
  });

  it('counts each document once, leaving out steps the map does not draw', () => {
    const entry = (id: string, depth: number, name: string) => ({
      id,
      depth,
      step: step(id, id, { documents: [{ name, action: 'use' }] }),
    });
    const entries = [entry('a', 0, 'Brief'), entry('b', 0, 'brief '), entry('c', 1, 'Plan')];

    expect(documentsOnMap(entries as never)).toBe(1);
  });
});
