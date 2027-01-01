import { describe, expect, it } from 'vitest';
import { demandPlanning, phase, step } from '../test/outlines';
import {
  distinct,
  gapsIn,
  isDecision,
  isToConfirm,
  noRouteOf,
  phasesOf,
  plural,
  systemsUsed,
} from './capture';

describe('reading an outline as a table', () => {
  it('numbers steps through the whole process, and says how deep each is', () => {
    const steps = phasesOf(demandPlanning()).flatMap((phase) => phase.steps);

    expect(steps.map(({ id, number, depth }) => [id, number, depth])).toEqual([
      ['s1', 1, 0],
      ['s2', 2, 1],
      ['s3', 3, 0],
      ['s4', 4, 0],
    ]);
  });

  it('adds a group for loose steps only when there are some', () => {
    const outline = demandPlanning();
    expect(phasesOf(outline)).toHaveLength(2);

    const loose = phasesOf({ ...outline, unassigned: [step('s5', 'Stray')] })[2];
    expect(loose).toMatchObject({ loose: true, name: 'Not in a phase' });
  });

  it('counts how many steps use each system, busiest first', () => {
    expect(systemsUsed(demandPlanning())).toEqual([
      { name: 'SAP ECC', count: 2 },
      { name: 'Excel', count: 1 },
      { name: 'SAP BW', count: 1 },
    ]);
  });
});

describe('what is still missing', () => {
  it('names the steps without a role and the decisions without a no', () => {
    const outline = demandPlanning();
    outline.milestones[1].activities.push(
      step('s6', 'Is it approved?', { participant: 'Director' }),
      // Pointing at a step that has since gone is as good as not pointing.
      step('s7', 'Is it final?', { participant: 'Director', data: { no_to: 'gone' } })
    );

    expect(gapsIn(outline)).toBe('1 step needs a role. 2 decisions need a “no” route.');
  });

  it('takes an exception below a decision for its no', () => {
    const who = { participant: 'Clerk' };
    const steps = [
      step('a', 'Matches?', who),
      step('b', 'Chase', { ...who, data: { exception: true } }),
    ];

    expect(gapsIn({ milestones: [phase('p', 'P', steps)], unassigned: [] })).toBeNull();
  });

  it('says nothing about a step nobody has named yet', () => {
    expect(gapsIn({ milestones: [], unassigned: [step('x', ' ')] })).toBeNull();
  });
});

describe('small readings', () => {
  it('takes a question for a decision', () => {
    expect(isDecision({ label: 'Complete? ' })).toBe(true);
    expect(isDecision({ label: 'Ask why? then stop' })).toBe(false);
  });

  it('reads the no route and the to-confirm mark', () => {
    expect(noRouteOf(step('a', 'A'))).toBeNull();
    expect(noRouteOf(step('a', 'A', { data: { no_to: 'b' } }))).toBe('b');
    expect(isToConfirm(step('a', 'A', { data: { to_confirm: true } }))).toBe(true);
    expect(isToConfirm(step('a', 'A'))).toBe(false);
  });

  it('lists each value once and counts in words', () => {
    expect(distinct([' A', 'B', null, 'A', ''])).toEqual(['A', 'B']);
    expect([plural(1, 'step'), plural(2, 'step')]).toEqual(['1 step', '2 steps']);
  });
});
