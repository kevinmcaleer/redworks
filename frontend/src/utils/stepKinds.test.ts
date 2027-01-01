import { describe, expect, it } from 'vitest';
import { kindName, kindOf } from './stepKinds';

describe('what kind of step it is', () => {
  it.each([
    [{ label: 'Pack the order' }, 'normal'],
    [{ label: 'In stock?' }, 'decision'],
    [{ label: 'Stock level', subtype: 'decision' }, 'decision'],
    [{ label: 'Is it right?', subtype: 'check' }, 'check'],
    [{ label: 'Goods arrive', subtype: 'wait' }, 'wait'],
    [{ label: 'Match invoices', subtype: 'robot' }, 'service'],
    [{ label: 'Sign it', subtype: 'user' }, 'normal'],
    [{ label: 'From a newer version', subtype: 'mystery' }, 'normal'],
  ])('reads %o as %s', (step, kind) => {
    expect(kindOf(step)).toBe(kind);
  });

  it('names it in the words the panel uses', () => {
    expect(kindName({ label: 'Match invoices', subtype: 'service' })).toBe('Automatic');
  });
});
