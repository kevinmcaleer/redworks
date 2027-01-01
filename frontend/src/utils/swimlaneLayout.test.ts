import { describe, expect, it } from 'vitest';
import { demandPlanning, phase, step } from '../test/outlines';
import { phasesOf } from './capture';
import { layoutSwimlanes, sizeOf } from './swimlaneLayout';

const layoutOf = (steps: ReturnType<typeof step>[]) =>
  layoutSwimlanes(phasesOf({ milestones: [phase('p', 'Plan', steps)], unassigned: [] }));

describe('laying out the process map', () => {
  it('gives each role a lane and each top-level step a column', () => {
    const layout = layoutSwimlanes(phasesOf(demandPlanning()));

    expect(layout.lanes.map((lane) => lane.role)).toEqual([
      'Demand planner',
      'Sales manager',
    ]);
    expect(layout.steps.map((entry) => entry.id)).toEqual(['s1', 's3', 's4']);
    const [first, second, third] = layout.steps;
    expect(first.y).toBe(second.y);
    expect(third.y).toBeGreaterThan(second.y);
    expect(second.x - first.x).toBe(third.x - second.x);
  });

  it('puts steps nobody does yet in the last lane', () => {
    const layout = layoutOf([step('a', 'A'), step('b', 'B', { participant: 'Buyer' })]);

    expect(layout.lanes.map((lane) => lane.role)).toEqual(['Buyer', null]);
  });

  it('makes a lane taller when its systems need another row', () => {
    const systems = ['SAP Advanced Planner', 'SAP Business Warehouse', 'Excel'];
    const plain = layoutOf([step('a', 'A', { systems: ['Excel'] })]);
    const tall = layoutOf([step('a', 'A', { systems })]);

    expect(tall.lanes[0].height).toBeGreaterThan(plain.lanes[0].height);
  });

  it('spreads the phases over their steps, leaving out empty ones', () => {
    const layout = layoutSwimlanes(
      phasesOf({
        milestones: [
          phase('p1', '', [step('a', 'A')]),
          phase('p2', 'Empty', []),
          phase('p3', 'Last', [step('b', 'B')]),
        ],
        unassigned: [],
      })
    );

    expect(layout.phases.map((entry) => entry.name)).toEqual(['Unnamed phase', 'Last']);
    expect(layout.phases[1].x).toBe(layout.phases[0].width);
  });

  it('draws the no route of a decision to the step that holds its target', () => {
    // s2 is inside s1, so the line goes to s1.
    const layout = layoutSwimlanes(phasesOf(demandPlanning()));

    expect(layout.labels.map((label) => label.text)).toEqual(['Yes', 'No']);
    // One head per step, one into the end, and the no route.
    expect(layout.arrows.match(/M/g)).toHaveLength(5);
  });

  it('draws no route for a decision that has not said, or whose target is gone', () => {
    const layout = layoutOf([
      step('a', 'Ready?'),
      step('b', 'Sure?', { data: { no_to: 'gone' } }),
    ]);

    expect(layout.labels.map((label) => label.text)).toEqual(['Yes', 'Yes']);
  });

  it('draws a wait smaller than the steps either side, and reaches it with a line', () => {
    const layout = layoutOf([
      step('a', 'Order'),
      step('b', 'Goods arrive', { subtype: 'wait' }),
    ]);
    const [task, wait] = layout.steps;

    expect(wait.wait).toBe(true);
    expect(sizeOf(wait).width).toBeLessThan(sizeOf(task).width);
    expect(layout.lines).toContain(`H${wait.x - sizeOf(wait).width / 2 - 6}`);
  });

  it('copes with nothing to draw', () => {
    const layout = layoutSwimlanes([]);

    expect(layout.steps).toEqual([]);
    expect(layout.lines).toBe('');
  });
});
