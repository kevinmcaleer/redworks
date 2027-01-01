import { describe, expect, it } from 'vitest';
import { step } from '../test/outlines';
import type { DiscoveryActivity } from '../services/api';
import { phasesOf } from './capture';
import {
  addInstructions,
  changeInstruction,
  dayInWords,
  doneWhenOf,
  instructionsOf,
  isCheckDue,
  isUnwritten,
  moveInstruction,
  nameOfWay,
  newInstruction,
  NO_PROCEDURE,
  procedurePhases,
  questionAt,
  removeInstruction,
  sayDoneWhen,
  today,
  waysOn,
} from './procedure';

const written = (...texts: string[]) =>
  step('s', 'Find the order', {
    data: { to_confirm: true, instructions: texts.map((text) => ({ id: text, text })) },
  });
const textsIn = (change: Partial<DiscoveryActivity>) =>
  instructionsOf(step('s', 's', change)).map(({ text }) => text);

const entriesOf = (...activities: DiscoveryActivity[]) =>
  phasesOf({ milestones: [], unassigned: activities })[0].steps;
const waysFrom = (entries: ReturnType<typeof entriesOf>, id: string) =>
  waysOn(entries, id).map((way) => nameOfWay(way, waysOn(entries, id).length === 1));

describe('the instructions in a step', () => {
  it('reads none where nothing, or something odd, is stored', () => {
    expect(instructionsOf(step('s', 'x'))).toEqual([]);
    expect(instructionsOf(step('s', 'x', { data: { instructions: 'no' } }))).toEqual([]);
    expect(doneWhenOf(step('s', 'x'))).toBeUndefined();
  });

  it('adds after another, or last', () => {
    const added = [{ id: 'n', text: 'new' }];
    expect(textsIn(addInstructions(written('a', 'b'), 'a', added))).toEqual(['a', 'new', 'b']);
    expect(textsIn(addInstructions(written('a', 'b'), null, added))).toEqual(['a', 'b', 'new']);
  });

  it('changes, moves and removes one, and keeps the rest of the step', () => {
    const before = written('a', 'b');
    expect(textsIn(changeInstruction(before, 'b', { text: 'c' }))).toEqual(['a', 'c']);
    expect(textsIn(moveInstruction(before, 'b', -1))).toEqual(['b', 'a']);
    expect(textsIn(moveInstruction(before, 'b', 1))).toEqual(['a', 'b']);
    expect(textsIn(removeInstruction(before, 'a'))).toEqual(['b']);
    expect(sayDoneWhen(before, 'It matches').data).toMatchObject({
      to_confirm: true,
      done_when: 'It matches',
    });
  });

  it('never gives two the same id', () => {
    expect(newInstruction().id).not.toBe(newInstruction().id);
  });
});

describe('what is still to be written', () => {
  it('is a named step with nothing to follow', () => {
    expect(isUnwritten(step('s', 'Find the order'))).toBe(true);
    expect(isUnwritten(written(' '))).toBe(true);
    expect(isUnwritten(written('Type ME23N'))).toBe(false);
  });

  it('is not a blank row, nor a step explained by what is inside it', () => {
    expect(isUnwritten(step('s', ''))).toBe(false);
    expect(isUnwritten(step('s', 'x', { children: [step('t', 'y')] }))).toBe(false);
    expect(isUnwritten(step('s', 'x', { linked_map_id: 'm2' }))).toBe(false);
  });

  it('leaves blank rows, and phases of nothing else, off the page', () => {
    const phases = phasesOf({
      milestones: [
        { local_id: 'p1', name: 'One', activities: [step('a', 'A'), step('b', ' ')] },
        { local_id: 'p2', name: 'Two', activities: [step('c', '')] },
      ],
      unassigned: [],
    });
    const shown = procedurePhases(phases);
    expect(shown.map(({ name, steps }) => [name, steps.map(({ id }) => id)])).toEqual([
      ['One', ['a']],
    ]);
  });
});

describe('the ways on from a step', () => {
  it('goes to the next step, and finishes after the last', () => {
    const entries = entriesOf(step('a', 'Ask'), step('b', 'Tell'));
    expect(waysFrom(entries, 'a')).toEqual(['Next: 2. Tell']);
    expect(waysFrom(entries, 'b')).toEqual(['Finish']);
    expect(waysFrom(entries, 'gone')).toEqual([]);
    expect(questionAt(entries, 'a')).toBeNull();
  });

  it('asks at a decision', () => {
    const entries = entriesOf(
      step('a', 'Ask'),
      step('b', 'Do they agree?', { data: { no_to: 'a' } }),
      step('c', 'Pay')
    );
    expect(waysFrom(entries, 'b')).toEqual(['Yes, go to 3. Pay', 'No, go to 1. Ask']);
    expect(questionAt(entries, 'b')).toBe('Do they agree?');
  });

  it('offers an exception path, and comes back from it', () => {
    const entries = entriesOf(
      step('a', 'Pay'),
      step('x', 'Call the bank', { data: { exception: true } }),
      step('b', 'File it')
    );
    expect(waysFrom(entries, 'a')).toEqual([
      'Next: 3. File it',
      'Something went wrong: go to 2. Call the bank',
    ]);
    expect(waysFrom(entries, 'x')).toEqual(['Next: 3. File it']);
  });

  it('goes through the steps inside one before leaving it', () => {
    const entries = entriesOf(
      step('a', 'Is it right?', {
        data: { no_to: 'c' },
        children: [step('a1', 'Look'), step('a2', 'Look again')],
      }),
      step('b', 'Pay'),
      step('c', 'Query')
    );
    expect(waysFrom(entries, 'a')).toEqual(['Next: 2. Look']);
    expect(waysFrom(entries, 'a1')).toEqual(['Next: 3. Look again']);
    expect(waysFrom(entries, 'a2')).toEqual(['Yes, go to 4. Pay', 'No, go to 5. Query']);
    expect(questionAt(entries, 'a2')).toBe('Is it right?');
  });

  it('follows the “no” of a decision inside another step', () => {
    const entries = entriesOf(
      step('a', 'Check', {
        children: [step('a1', 'Look'), step('a2', 'Right?', { data: { no_to: 'a1' } })],
      }),
      step('b', 'Pay')
    );
    expect(waysFrom(entries, 'a2')).toEqual(['Yes, go to 4. Pay', 'No, go to 2. Look']);
    expect(questionAt(entries, 'a2')).toBe('Right?');
  });
});

describe('the day to check it again', () => {
  const now = new Date(2027, 0, 9);

  it('is due on the day and after', () => {
    expect(today(now)).toBe('2027-01-09');
    const due = (check_by: string | null) => isCheckDue({ ...NO_PROCEDURE, check_by }, now);
    expect([due('2027-01-09'), due('2026-12-31'), due('2027-01-10'), due(null)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('reads as the day written down', () => {
    expect(dayInWords('2027-06-01')).toMatch(/June/);
    expect(dayInWords('2027-06-01')).toMatch(/\b1\b/);
  });
});
