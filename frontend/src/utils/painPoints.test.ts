import { describe, expect, it } from 'vitest';
import { demandPlanning, problem } from '../test/outlines';
import { isUrgent, painLevel, painScore, rankPains } from './painPoints';

describe('pain points', () => {
  it('multiplies how bad by how often', () => {
    expect(painScore(problem('a', { severity: 'high', frequency: 'constant' }))).toBe(12);
    expect(painScore(problem('a', { severity: null, frequency: null }))).toBe(1);
  });

  it('marks the ones to act on', () => {
    expect(isUrgent(problem('a', { severity: 'medium', frequency: 'constant' }))).toBe(true);
    expect(isUrgent(problem('a', { severity: 'high', frequency: 'occasional' }))).toBe(false);
  });

  it('puts the rating in words', () => {
    expect(painLevel(problem('a'))).toBe('Moderate, sometimes');
    expect(painLevel(problem('a', { severity: null }))).toBe('sometimes');
    expect(painLevel(problem('a', { severity: null, frequency: null }))).toBe('Not rated');
  });

  it('ranks what is open across the process, worst first', () => {
    const ranked = rankPains(demandPlanning(), {
      s1: [problem('mild', { severity: 'low' }), problem('done', { status: 'resolved' })],
      s2: [problem('worst', { severity: 'critical', frequency: 'constant' })],
      s4: [problem('middling')],
    });

    expect(ranked.map((pain) => [pain.rank, pain.problem.id, pain.stepName])).toEqual([
      [1, 'worst', 'Clean sales history'],
      [2, 'middling', 'Agree the plan'],
      [3, 'mild', 'Extract sales history'],
    ]);
  });
});
