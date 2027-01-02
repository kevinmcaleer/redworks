import { describe, expect, it } from 'vitest';
import { demandPlanning } from '../test/outlines';
import { phasesOf } from './capture';
import { dropActivity, moveLane, UNASSIGNED } from './outline';
import { layoutSwimlanes } from './swimlaneLayout';

const shape = (outline: ReturnType<typeof demandPlanning>) =>
  phasesOf(outline).map((phase) =>
    phase.steps.map(({ id, depth }) => '>'.repeat(depth) + id).join(' ')
  );

describe('dropping a step', () => {
  // Starts as: s1 (with s2 inside it) and s3 | s4
  it.each([
    ['into another phase, above a step', 's3', 'p2', 's4', ['s1 >s2', 's3 s4']],
    ['at the end of another phase', 's3', 'p2', null, ['s1 >s2', 's4 s3']],
    ['with the steps inside it', 's1', 'p2', null, ['s3', 's4 s1 >s2']],
    ['higher in its own phase', 's3', 'p1', 's1', ['s3 s1 >s2', 's4']],
    ['among the steps inside another', 's4', 'p1', 's2', ['s1 >s4 >s2 s3', '']],
    ['out of the step it was in', 's2', 'p1', 's3', ['s1 s2 s3', 's4']],
    ['out of every phase', 's4', UNASSIGNED, null, ['s1 >s2 s3', '', 's4']],
  ])('%s', (_, id, phase, before, expected) => {
    expect(shape(dropActivity(demandPlanning(), id, phase, before))).toEqual(expected);
  });

  it.each([
    ['on itself', 's1', 'p1', 's1'],
    ['inside itself', 's1', 'p1', 's2'],
    ['where it already is', 's1', 'p1', 's3'],
    ['last, when it is last', 's4', 'p2', null],
    ['on a step that has gone', 's4', 'p1', 'gone'],
  ])('changes nothing %s', (_, id, phase, before) => {
    const outline = demandPlanning();
    expect(dropActivity(outline, id, phase, before)).toBe(outline);
  });
});

describe('moving a lane', () => {
  const lanes = ['Planner', 'Manager', ''];
  const order = (lane: string, before: string | null) =>
    moveLane(demandPlanning(), lanes, lane, before).laneOrder;

  it('goes above another or to the bottom', () => {
    expect(order('Manager', 'Planner')).toEqual(['Manager', 'Planner']);
    expect(order('Planner', null)).toEqual(['Manager', '', 'Planner']);
    expect(order('', 'Planner')).toEqual(['', 'Planner', 'Manager']);
  });

  it('changes nothing when it lands where it was', () => {
    expect(order('Planner', 'Planner')).toBeUndefined();
    expect(order('Planner', 'Manager')).toBeUndefined();
  });

  it('is how the map is drawn, with unplaced roles after', () => {
    const drawn = (laneOrder?: string[]) =>
      layoutSwimlanes(phasesOf(demandPlanning()), { laneOrder }).lanes.map((l) => l.role);

    expect(drawn()).toEqual(['Demand planner', 'Sales manager']);
    expect(drawn(['Sales manager'])).toEqual(['Sales manager', 'Demand planner']);
    expect(drawn(['Someone gone'])).toEqual(['Demand planner', 'Sales manager']);
  });

  it('keeps the lane with no role last until somebody moves it', () => {
    const outline = demandPlanning();
    outline.milestones[0].activities[0].participant = '';
    const drawn = (laneOrder: string[]) =>
      layoutSwimlanes(phasesOf(outline), { laneOrder }).lanes.map((l) => l.role);

    expect(drawn(['Sales manager'])).toEqual(['Sales manager', 'Demand planner', null]);
    expect(drawn([''])).toEqual([null, 'Demand planner', 'Sales manager']);
  });
});
