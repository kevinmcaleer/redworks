import { describe, expect, it } from 'vitest';
import { demandPlanning, phase, problem, step } from '../test/outlines';
import { compareStates } from './compareStates';

const copied = (from: string, data = {}) => ({ data: { ...data, copied_from: from } });

/** The demand planning example, copied and not yet touched. */
function untouched() {
  return {
    milestones: [
      phase('q1', 'Prepare data', [
        step('t1', 'Extract sales history', {
          participant: 'Demand planner',
          systems: ['SAP BW', 'SAP ECC'],
          children: [
            step('t2', 'Clean sales history', { systems: ['Excel'], ...copied('s2') }),
          ],
          ...copied('s1'),
        }),
        step('t3', 'Is the data complete?', {
          participant: 'Demand planner',
          ...copied('s3', { no_to: 't2' }),
        }),
      ]),
      phase('q2', 'Forecast', [
        step('t4', 'Agree the plan', {
          participant: 'Sales manager',
          systems: ['SAP ECC'],
          ...copied('s4'),
        }),
      ]),
    ],
    unassigned: [],
  };
}

const compare = (outline: ReturnType<typeof untouched>, was = {}, now = {}) =>
  compareStates(
    { outline: demandPlanning(), problems: was },
    { outline, problems: now }
  );

describe('steps', () => {
  it('finds nothing different in a fresh copy', () => {
    expect(compare(untouched()).steps).toEqual([]);
  });

  it('says what a step does differently to documents', () => {
    const outline = untouched();
    Object.assign(outline.milestones[1].activities[0], {
      documents: [{ name: 'Demand plan', action: 'approve' }],
    });

    expect(compare(outline).steps[0].details).toEqual(['Now approves Demand plan']);
  });

  it('says what is different about a step', () => {
    const outline = untouched();
    Object.assign(outline.milestones[1].activities[0], {
      label: 'Agree the forecast',
      participant: null,
      systems: ['SAP IBP'],
    });

    expect(compare(outline).steps).toEqual([
      {
        kind: 'changed',
        label: 'Agree the forecast',
        stepId: 't4',
        details: [
          'Was “Agree the plan”',
          'Done by nobody named, was Sales manager',
          'SAP IBP replaces SAP ECC',
        ],
      },
    ]);
  });

  it.each([
    [['SAP ECC', 'SAP IBP'], 'Now uses SAP IBP'],
    [[], 'No longer uses SAP ECC'],
  ])('tells adding a system from dropping one: %s', (systems, words) => {
    const outline = untouched();
    outline.milestones[1].activities[0].systems = systems;
    expect(compare(outline).steps[0].details).toEqual([words]);
  });

  it('notices a step becoming another kind', () => {
    const outline = untouched();
    outline.milestones[1].activities[0].subtype = 'service';

    expect(compare(outline).steps.map((change) => change.details)).toEqual([
      ['Kind of step is now automatic, was task'],
    ]);
  });

  it('notices a decision going somewhere else', () => {
    const outline = untouched();
    outline.milestones[0].activities[1].data = { copied_from: 's3', no_to: 't1' };
    expect(compare(outline).steps[0].details).toEqual(['“No” goes somewhere else']);
  });

  it('notices a step leaving the happy path, and a path going elsewhere', () => {
    const outline = untouched();
    const agree = outline.milestones[1].activities[0];
    agree.data = { copied_from: 's4', exception: true };
    expect(compare(outline).steps[0].details).toEqual(['Now an exception']);

    const current = demandPlanning();
    current.milestones[1].activities[0].data = { exception: true, then_to: 's1' };
    const against = () =>
      compareStates({ outline: current, problems: {} }, { outline, problems: {} })
        .steps.flatMap((change) => change.details);
    expect(against()).toEqual(['The exception path goes somewhere else']);
    agree.data = { copied_from: 's4', exception: true, then_to: 't1' };
    expect(against()).toEqual([]);
    agree.data = { copied_from: 's4' };
    expect(against()).toEqual(['Now on the happy path']);
  });

  it('tells new steps from removed ones, and ignores blank ones', () => {
    const outline = untouched();
    outline.milestones[1].activities = [step('n', 'Load automatically'), step('b', ' ')];

    expect(compare(outline).steps.map(({ kind, label }) => [kind, label])).toEqual([
      ['new', 'Load automatically'],
      ['removed', 'Agree the plan'],
    ]);
  });
});

describe('pain points', () => {
  const was = { s2: [problem('a'), problem('b')], s4: [problem('c')] };

  it('resolves one that is marked so, or whose step has gone', () => {
    const outline = untouched();
    outline.milestones[1].activities = [];
    const { pains } = compare(outline, was, {
      t2: [
        problem('a2', { copied_from_id: 'a', status: 'resolved' }),
        problem('b2', { copied_from_id: 'b' }),
      ],
    });

    expect(
      pains.map(({ pain, resolved, stepId }) => [pain.problem.id, resolved, stepId])
    ).toEqual([
      ['a', true, 't2'],
      ['b', false, 't2'],
      ['c', true, null],
    ]);
  });

  it('leaves one open that was noticed after the copy was made', () => {
    expect(compare(untouched(), was).pains.map((fate) => fate.resolved)).toEqual([
      false,
      false,
      false,
    ]);
  });
});
