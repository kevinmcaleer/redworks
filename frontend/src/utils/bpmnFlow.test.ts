import { describe, expect, it } from 'vitest';
import type { DiscoveryActivity } from '../services/api';
import { phase, step } from '../test/outlines';
import { bpmnFlow, END, START } from './bpmnFlow';
import { bpmnProblems } from './bpmnCheck';
import { phasesOf } from './capture';
import { couldRunWith } from './flowPaths';
import { addNext } from './newStep';
import { stepNotes } from './stepNotes';
import { drawnAs, symbolsOn } from './symbolKey';

const entriesOf = (steps: DiscoveryActivity[]) =>
  phasesOf({ milestones: [phase('p', 'Plan', steps)], unassigned: [] })[0].steps;
const off = (id: string, data = {}) =>
  step(id, id, { data: { exception: true, ...data } });
const beside = (id: string, data = {}) =>
  step(id, id, { data: { with_previous: true, ...data } });
const wait = (id: string, data = {}) => step(id, id, { subtype: 'wait', data });

const short = (id: string) => ({ [START]: 'start', [END]: 'end' })[id] ?? id;

function drawn(...steps: DiscoveryActivity[]) {
  const entries = entriesOf(steps);
  const flow = bpmnFlow(entries, new Map(entries.map(({ id }) => [id, id])));
  return {
    shapes: flow.shapes.map(({ id }) => id),
    lines: flow.lines
      .map(({ from, to, label }) =>
        [`${short(from)}>${short(to)}`, label].filter(Boolean).join(' ')
      )
      .sort(),
    flow,
  };
}

describe('the shapes a process implies', () => {
  it('adds nothing to steps that follow each other', () => {
    expect(drawn(step('a', 'a'), step('b', 'b'))).toMatchObject({
      shapes: [],
      lines: ['a>b', 'b>end', 'start>a'],
    });
  });

  it('parts for steps at the same time, and waits for them all', () => {
    expect(drawn(step('a', 'a'), beside('b'), step('c', 'c'))).toMatchObject({
      shapes: ['split:a', 'join:a'],
      lines: [
        'a>join:a',
        'b>join:a',
        'c>end',
        'join:a>c',
        'split:a>a',
        'split:a>b',
        'start>split:a',
      ],
    });
  });

  it('asks before an optional step, with a way past', () => {
    const { shapes, lines, flow } = drawn(
      step('a', 'a', { data: { optional: true, needed_when: 'Over £10?' } }),
      step('b', 'b')
    );
    expect(shapes).toEqual(['needed:a']);
    expect(flow.shapes[0].name).toBe('Over £10?');
    expect(lines).toEqual(['a>b', 'b>end', 'needed:a>a Yes', 'needed:a>b No', 'start>needed:a']);
  });

  it('hangs what goes wrong on the edge of the step', () => {
    const { flow, lines } = drawn(
      step('a', 'a'),
      off('b', { trigger: 'late', trigger_detail: '2 days' }),
      step('c', 'c')
    );
    expect(flow.shapes).toMatchObject([
      { kind: 'edge', beside: 'a', about: 'b', name: 'After 2 days', carriesOn: false },
    ]);
    expect(lines).toContain('edge:b>b');
    expect(lines).toContain('b>c');
  });

  it('ends the path of a step that carries on', () => {
    const { lines } = drawn(
      step('a', 'a'),
      off('b', { trigger: 'late', carries_on: true }),
      step('c', 'c')
    );
    expect(lines).toContain('b>done:b');
    expect(lines).not.toContain('b>c');
  });

  it('does not let a step that failed carry on', () => {
    expect(drawn(step('a', 'a'), off('b', { carries_on: true })).shapes).toEqual([
      'edge:b',
    ]);
  });

  it('lets a wait take whichever comes first', () => {
    const { flow, lines } = drawn(wait('a'), off('b'), off('c', { then_to: 'end' }), step('d', 'd'));
    expect(flow.shapes.map(({ kind }) => kind)).toEqual(['either', 'instead']);
    // Waiting cannot fail, only go on too long.
    expect(flow.shapes[1]).toMatchObject({ trigger: 'late', name: 'If it takes too long' });
    expect(lines).toContain('either:a>a');
    expect(lines).toContain('either:a>instead:b');
  });

  it('never waits for a line that may not come', () => {
    const { shapes, lines } = drawn(
      step('ask', 'ask?', { data: { no_to: 'a' } }),
      step('a', 'a'),
      off('fix', { trigger: 'late' }),
      beside('b', { optional: true }),
      step('c', 'c')
    );
    // The mended path and the skipped step both come back through a diamond.
    expect(shapes).toContain('meet:join:a');
    expect(shapes).toContain('meet:join:b');
    expect(lines.filter((line) => line.includes('>join:a'))).toEqual([
      'meet:join:a>join:a',
      'meet:join:b>join:a',
    ]);
  });

  it('meets before parting when it can be reached two ways', () => {
    const { shapes } = drawn(
      step('ask', 'ask?'),
      off('fix'),
      step('a', 'a'),
      beside('b')
    );
    expect(shapes).toContain('meet:split:a');
  });
});

describe('what can happen together', () => {
  it('is anything after a step, but not after a decision', () => {
    const [ask, a, b] = entriesOf([step('ask', 'ask?'), step('a', 'a'), step('b', 'b')]);
    const all = [ask, a, b];
    expect(couldRunWith(all, ask)).toBeNull();
    expect(couldRunWith(all, a)).toBeNull();
    expect(couldRunWith(all, b)?.id).toBe('a');
  });
});

describe('checking a map', () => {
  const problems = (...steps: DiscoveryActivity[]) =>
    bpmnProblems(entriesOf(steps)).map(({ id, fix }) => `${id}: ${fix}`);

  it('finds nothing wrong with a finished one', () => {
    expect(problems(step('a', 'a?'), off('b'), step('c', 'c'))).toEqual([]);
  });

  it('says what only the person can add', () => {
    expect(
      problems(
        off('first'),
        step('blank', ''),
        step('ask', 'ask?'),
        step('some', 'some', { data: { optional: true } })
      )
    ).toEqual([
      'first: Open the step',
      'blank: Name it',
      'ask: Add what happens on “no”',
      'some: Say when',
    ]);
  });

  it('asks where “no” goes on an exception path', () => {
    const asks = step('b', 'b?', { data: { exception: true } });
    expect(problems(step('a', 'a'), asks)).toEqual(['b: Say where “no” goes']);
  });

  it('leaves the row waiting to be typed in alone', () => {
    expect(problems(step('a', 'a'), step('b', ''))).toEqual([]);
  });
});

describe('the symbols on a map', () => {
  const samples = (steps: DiscoveryActivity[], procedure = {}, linked = false) =>
    symbolsOn(entriesOf(steps), procedure, linked).map(({ sample }) => sample);

  it('explains only what is there', () => {
    expect(samples([step('a', 'a')])).toEqual(['start', 'end', 'task']);
  });

  it('knows every one of them', () => {
    expect(
      samples(
        [
          step('a', 'a', { systems: ['SAP'], data: { loop: 'simple' } }),
          beside('b', { loop: 'multi_instance' }),
          step('c', 'c', { subtype: 'service', linked_map_id: 'm' }),
          off('d', { trigger: 'message' }),
          step('e', 'e', { subtype: 'message', data: { external_participant: 'X' } }),
          step('f', 'f', { subtype: 'check', data: { optional: true } }),
          wait('g', { waits_for: 'message' }),
          off('h'),
        ],
        { start_kind: 'timer' }
      )
    ).toHaveLength(18);
  });

  it('counts a linked process, or whoever starts it, as outside', () => {
    expect(samples([step('a', 'a')], {}, true)).toContain('party');
    expect(
      samples([step('a', 'a')], { start_kind: 'message', start_party: 'Supplier' })
    ).toEqual(['start', 'end', 'task', 'arrival', 'party', 'message']);
  });

  it('says how one step is drawn', () => {
    const entries = entriesOf([
      step('ask', 'ask?'),
      step('a', 'a', { systems: ['SAP'], data: { loop: 'simple' } }),
      beside('b', { optional: true }),
      step('c', 'c', { data: { loop: 'multi_instance' } }),
      off('d'),
    ]);
    expect(entries.map((entry) => drawnAs(entries, entry))).toEqual([
      'a diamond with a cross. One route is taken.',
      'a box with a person, for somebody using a system, plus a diamond with a plus either side, plus a round arrow.',
      'a plain box, plus a diamond before it with a route past, plus a diamond with a plus either side.',
      'a plain box, plus three bars.',
      'a plain box, plus a circle on the edge of the step it leaves.',
    ]);
  });
});

describe('when each step happens, in Capture', () => {
  it('says so where it is not simply next', () => {
    const notes = stepNotes(
      entriesOf([
        step('a', 'a'),
        beside('b'),
        step('c', 'c', { data: { optional: true, needed_when: 'Over £10' } }),
        step('d', 'd', { data: { optional: true } }),
        off('e'),
        step('f', 'f', { data: { loop: 'multi_instance', repeats_for: 'line' } }),
        step('g', 'g', { data: { loop: 'simple' } }),
      ])
    );
    expect([...notes].sort()).toEqual([
      ['b', 'At the same time'],
      ['c', 'Only if: Over £10'],
      ['d', 'Only sometimes'],
      ['e', 'If it fails'],
      ['f', 'Once for each line'],
      ['g', 'Repeats'],
    ]);
  });
});

describe('adding what comes next', () => {
  const outline = {
    milestones: [phase('p', 'Plan', [step('a', 'a'), step('b', 'b')])],
    unassigned: [],
  };
  const steps = entriesOf(outline.milestones[0].activities);

  it('knows what it is from the start', () => {
    const added = addNext(outline, steps, steps[0], {
      subtype: 'wait',
      data: { waits_for: 'message' },
    });
    expect(added.outline.milestones[0].activities[1]).toMatchObject({
      subtype: 'wait',
      data: { waits_for: 'message' },
    });
  });

  it('keeps a second exception path apart from the first', () => {
    const first = addNext(outline, steps, steps[0], { exception: true }).outline;
    const now = entriesOf(first.milestones[0].activities);
    const second = addNext(first, now, now[0], { exception: true }).outline;
    const [, b, c] = second.milestones[0].activities;
    expect(b.data).toEqual({ exception: true, then_to: 'b' });
    expect(c.data).toEqual({ exception: true });
  });
});
