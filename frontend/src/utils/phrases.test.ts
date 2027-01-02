import { describe, expect, it } from 'vitest';
import { step } from '../test/outlines';
import { applyHeard, hear } from './phrases';

describe('hearing what was typed', () => {
  it.each([
    ['Log the invoice'],
    ['If over £50,000'],
    ['When the goods'],
    ['Waiting list update'],
    [''],
  ])('takes “%s” for a name', (text) => {
    expect(hear(text)).toBeNull();
  });

  it('hears a step that is only sometimes needed', () => {
    // The comma in the amount is not the one that ends the condition.
    expect(hear('If over £50,000, ask the director')).toMatchObject({
      label: 'Ask the director',
      data: { optional: true, needed_when: 'Over £50,000' },
    });
  });

  it('hears steps at the same time, and for each of something', () => {
    expect(hear('Meanwhile, check the goods')).toMatchObject({
      label: 'Check the goods',
      subtype: 'check',
      data: { with_previous: true },
    });
    expect(hear('For each invoice, match the order')).toMatchObject({
      label: 'Match the order',
      data: { loop: 'multi_instance', repeats_for: 'invoice' },
    });
  });

  it('hears the kind of step', () => {
    expect(hear('Wait 2 days')).toMatchObject({ subtype: 'wait', sample: 'timer' });
    expect(hear('Wait for the statement')).toMatchObject({
      subtype: 'wait',
      data: { waits_for: 'message' },
    });
    expect(hear('Email the supplier')).toMatchObject({ subtype: 'message' });
    expect(hear('Approve it')).toMatchObject({ subtype: 'check' });
    expect(hear('Is it right?')).toMatchObject({ sample: 'choice' });
  });

  it('leaves a question whole, because a question is never optional', () => {
    expect(hear('If late, is it urgent?')).toMatchObject({
      label: 'If late, is it urgent?',
    });
    expect(hear('If late, is it urgent?')!.data).toBeUndefined();
  });

  it('keeps a kind somebody chose, and everything else about the step', () => {
    const heard = hear('Wait for the post')!;
    const chosen = step('a', 'x', { subtype: 'service', data: { to_confirm: true } });
    expect(applyHeard(chosen, heard)).toEqual({
      label: 'Wait for the post',
      data: { to_confirm: true, waits_for: 'message' },
    });
    expect(applyHeard(step('a', 'x'), heard).subtype).toBe('wait');
  });
});
