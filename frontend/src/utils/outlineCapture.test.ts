import { describe, expect, it } from 'vitest';
import { demandPlanning, step } from '../test/outlines';
import { appendActivity, patchActivity, stepActivity } from './outline';

const labelsIn = (outline: ReturnType<typeof demandPlanning>) =>
  outline.milestones.map((m) => m.activities.map((a) => a.local_id));

describe('changing one step', () => {
  it('changes only what it is given, however deep the step is', () => {
    const next = patchActivity(demandPlanning(), 's2', (current) => ({
      systems: [...(current.systems ?? []), 'SAP BW'],
    }));

    expect(next.milestones[0].activities[0].children[0]).toMatchObject({
      label: 'Clean sales history',
      systems: ['Excel', 'SAP BW'],
    });
  });

  it('leaves the outline alone for a step it does not have', () => {
    const outline = demandPlanning();

    expect(patchActivity(outline, 'nope', () => ({ label: 'x' }))).toBe(outline);
    expect(stepActivity(outline, 'nope', 1)).toBe(outline);
  });
});

describe('adding a step to a phase', () => {
  it('puts it last', () => {
    const { outline, activity } = appendActivity(demandPlanning(), 'p1');

    expect(outline.milestones[0].activities.at(-1)).toBe(activity);
  });
});

describe('moving a step from the keyboard', () => {
  it('swaps it with its neighbour', () => {
    expect(labelsIn(stepActivity(demandPlanning(), 's1', 1))[0]).toEqual(['s3', 's1']);
    expect(labelsIn(stepActivity(demandPlanning(), 's3', -1))[0]).toEqual(['s3', 's1']);
  });

  it('goes on into the next phase, and back', () => {
    expect(labelsIn(stepActivity(demandPlanning(), 's3', 1))).toEqual([
      ['s1'],
      ['s3', 's4'],
    ]);
    expect(labelsIn(stepActivity(demandPlanning(), 's4', -1))).toEqual([
      ['s1', 's3', 's4'],
      [],
    ]);
  });

  it('reaches steps that are in no phase', () => {
    const outline = { ...demandPlanning(), unassigned: [step('s5', 'Stray')] };

    expect(stepActivity(outline, 's4', 1).unassigned.map((a) => a.local_id)).toEqual([
      's4',
      's5',
    ]);
  });

  it('stops at the ends, and inside the step it belongs to', () => {
    const outline = demandPlanning();

    expect(stepActivity(outline, 's1', -1)).toBe(outline);
    expect(stepActivity(outline, 's4', 1)).toBe(outline);
    expect(stepActivity(outline, 's2', 1)).toBe(outline);
  });
});
