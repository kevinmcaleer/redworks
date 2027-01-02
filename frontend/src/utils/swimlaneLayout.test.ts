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
    expect(layout.happy.arrows.match(/M/g)).toHaveLength(5);
  });

  it('draws no route for a decision that has not said, or whose target is gone', () => {
    const layout = layoutOf([
      step('a', 'Ready?'),
      step('b', 'Sure?', { data: { no_to: 'gone' } }),
    ]);

    expect(layout.labels.map((label) => label.text)).toEqual(['Yes', 'Yes']);
  });

  it('drops an exception below the happy path, and marks where they part', () => {
    const clerk = { participant: 'Clerk' };
    const layout = layoutOf([
      step('match', 'Match', clerk),
      step('fix', 'Fix', { ...clerk, data: { exception: true } }),
      step('pay', 'Pay', clerk),
    ]);
    const [match, fix, pay] = layout.steps;

    expect(match.y).toBe(pay.y);
    expect(fix.y).toBeGreaterThan(match.y);
    expect(layout.end.y).toBe(pay.y);
    expect(layout.lanes[0].height).toBeGreaterThan(fix.y - layout.lanes[0].y);
    expect(layout.shapes.map(({ kind }) => kind)).toEqual(['edge']);
    expect(layout.shapes[0].y).toBe(match.y + 27);
    expect(layout.exceptions.arrows.match(/M/g)).toHaveLength(2);
    // Past the exception without a bend.
    expect(layout.happy.lines).toContain(
      `M${match.x + 66} ${match.y}L${pay.x - 66 - 6} ${match.y}`
    );
  });

  it('keeps a lane of nothing but exceptions as it was', () => {
    const layout = layoutOf([
      step('a', 'A', { participant: 'Clerk' }),
      step('b', 'B', { participant: 'Buyer', data: { exception: true } }),
    ]);

    expect(layout.lanes[1].height).toBe(layout.lanes[0].height);
  });

  it('draws every kind of way off an exception path', () => {
    const layout = layoutOf([
      step('a', 'Right?'),
      step('b', 'Back', { data: { exception: true, then_to: 'a' } }),
      step('c', 'Fixed?', { data: { exception: true, no_to: 'b' } }),
      step('d', 'Stop', { data: { exception: true, then_to: 'end' } }),
      step('e', 'On'),
    ]);

    // Into b, out of b, into c, on to d, back to b, and to the end.
    expect(layout.exceptions.arrows.match(/M/g)).toHaveLength(6);
    expect(layout.labels.map((label) => label.text).sort()).toEqual([
      'No',
      'No',
      'Yes',
      'Yes',
    ]);
    expect(layout.shapes).toEqual([]);
  });

  it('draws a wait smaller than the steps either side, and reaches it with a line', () => {
    const layout = layoutOf([
      step('a', 'Order'),
      step('b', 'Goods arrive', { subtype: 'wait' }),
    ]);
    const [task, wait] = layout.steps;

    expect(wait.wait).toBe(true);
    expect(sizeOf(wait).width).toBeLessThan(sizeOf(task).width);
    expect(layout.happy.lines).toContain(
      `L${wait.x - sizeOf(wait).width / 2 - 6} ${wait.y}`
    );
  });

  it('enters a wait at its middle, and bends clear of its name', () => {
    const layout = layoutOf([
      step('a', 'A', { participant: 'Clerk' }),
      step('b', 'Goods', { participant: 'Buyer', subtype: 'wait' }),
      step('c', 'C', { participant: 'Clerk' }),
    ]);
    const wait = layout.steps[1];

    expect(layout.happy.lines).toMatch(new RegExp(`L${wait.x - 18 - 6} ${wait.y}`));
    const leaves = layout.happy.lines.split(`M${wait.x + 18} ${wait.y}`)[1];
    const bend = Number(/^L([\d.]+)/.exec(leaves)![1]);
    expect(bend).toBeGreaterThan(wait.x + 52);
  });

  it('puts steps at the same time in one column, between two diamonds', () => {
    const layout = layoutOf([
      step('a', 'A'),
      step('b', 'B', { data: { with_previous: true } }),
      step('c', 'C', { participant: 'Buyer', data: { with_previous: true } }),
      step('d', 'D'),
    ]);
    const [a, b, c, d] = layout.steps;
    const [split, join] = layout.shapes;

    expect([b.x, c.x]).toEqual([a.x, a.x]);
    expect(b.y).toBeGreaterThan(a.y);
    expect([split.kind, join.kind]).toEqual(['split', 'join']);
    expect(split.x).toBeLessThan(a.x);
    expect(join.x).toBeGreaterThan(a.x);
    expect(join.x).toBeLessThan(d.x);
    expect([split.y, join.y]).toEqual([a.y, a.y]);
  });

  it('keeps an optional step’s diamond, its question and its way past clear', () => {
    const layout = layoutOf([
      step('a', 'A'),
      step('b', 'B', { data: { optional: true, needed_when: 'Over £10' } }),
      step('c', 'C'),
    ]);
    const [needed] = layout.shapes;

    expect(needed).toMatchObject({ kind: 'needed', name: 'Over £10?' });
    expect(needed.x).toBeGreaterThan(layout.steps[0].x + 66);
    expect(needed.x).toBeLessThan(layout.steps[1].x - 66);
    expect(layout.labels.map(({ text }) => text).sort()).toEqual(['No', 'Yes']);
  });

  it('draws what a wait may hear instead, under it', () => {
    const layout = layoutOf([
      step('a', 'Goods arrive', { subtype: 'wait' }),
      step('b', 'Chase', { data: { exception: true, trigger_detail: '2 days' } }),
      step('c', 'C'),
    ]);
    const find = (kind: string) => layout.shapes.find((shape) => shape.kind === kind)!;

    expect(find('either').x).toBeLessThan(layout.steps[0].x);
    expect(find('instead')).toMatchObject({
      x: layout.steps[0].x,
      y: layout.lanes[0].exceptionY,
      name: 'After 2 days',
    });
  });

  it('ends a path whose step carried on, and names an edge under its turn', () => {
    const data = { exception: true, trigger: 'late', carries_on: true };
    const layout = layoutOf([
      step('a', 'A', { participant: 'Clerk' }),
      step('b', 'B', { participant: 'Boss' }),
      step('c', 'C', { participant: 'Clerk', data }),
    ]);
    const edge = layout.shapes.find(({ kind }) => kind === 'edge')!;
    const done = layout.shapes.find(({ kind }) => kind === 'done')!;

    // The line goes up to the lane above, so the name is lower than usual.
    expect(edge.nameY).toBe(edge.y + edge.size / 2 + 18);
    expect(done.x).toBeGreaterThan(layout.steps[2].x);
  });

  it('makes room above and below for everybody outside', () => {
    const phases = phasesOf({
      milestones: [
        phase('p', 'Plan', [
          step('a', 'A'),
          step('b', 'Tell them', {
            subtype: 'message',
            data: { external_participant: 'Supplier' },
          }),
        ]),
      ],
      unassigned: [],
    });
    const alone = layoutSwimlanes(phases.slice(0, 0));
    const layout = layoutSwimlanes(phases, {
      startParty: 'Supplier',
      incoming: [{ id: 'l1', name: 'Sales' }],
      outgoing: [{ id: 'l2', name: 'Close' }],
    });

    expect(alone.parties).toEqual([]);
    expect(layout.parties.map(({ name, below }) => [name, below])).toEqual([
      ['Close', true],
      ['Sales', false],
      ['Supplier', false],
    ]);
    for (const { y, height, below } of layout.parties) {
      if (below) expect(y).toBeGreaterThan(layout.bottom);
      else expect(y + height).toBeLessThan(layout.top);
    }
    expect(layout.messages.arrows.match(/M/g)).toHaveLength(4);
  });

  it('copes with nothing to draw', () => {
    const layout = layoutSwimlanes([]);

    expect(layout.steps).toEqual([]);
    expect(layout.happy.lines).toBe('');
  });
});
