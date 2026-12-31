import type { Problem } from '../services/api';
import { phasesOf } from './capture';
import type { Outline } from './outline';

/** How bad, and how often: the two halves of how much a pain point matters. */
export const SEVERITIES = [
  { value: 'low', label: 'Minor' },
  { value: 'medium', label: 'Moderate' },
  { value: 'high', label: 'Severe' },
  { value: 'critical', label: 'Critical' },
] as const;

export const FREQUENCIES = [
  { value: 'rare', label: 'Rarely' },
  { value: 'occasional', label: 'Sometimes' },
  { value: 'frequent', label: 'Often' },
  { value: 'constant', label: 'Every time' },
] as const;

export const RESOLVED = 'resolved';
/** From here up a pain point is drawn as one to act on. */
const URGENT = 8;

type Scale = readonly { value: string; label: string }[];

function place(scale: Scale, value: string | null): number {
  return scale.findIndex((entry) => entry.value === value) + 1;
}

/** Severity times frequency. An unanswered half counts as the lowest. */
export function painScore(problem: Problem): number {
  return (
    Math.max(1, place(SEVERITIES, problem.severity)) *
    Math.max(1, place(FREQUENCIES, problem.frequency))
  );
}

export function isUrgent(problem: Problem): boolean {
  return painScore(problem) >= URGENT;
}

export function painLevel(problem: Problem): string {
  const words = [
    SEVERITIES[place(SEVERITIES, problem.severity) - 1]?.label,
    FREQUENCIES[place(FREQUENCIES, problem.frequency) - 1]?.label.toLowerCase(),
  ].filter(Boolean);
  return words.join(', ') || 'Not rated';
}

export interface RankedPain {
  rank: number;
  problem: Problem;
  stepId: string;
  stepName: string;
}

/** Every open pain point on the map, worst first, numbered in that order. */
export function rankPains(
  outline: Outline,
  problems: Record<string, Problem[]>
): RankedPain[] {
  return phasesOf(outline)
    .flatMap((phase) => phase.steps)
    .flatMap(({ id, step }) =>
      (problems[step.id ?? ''] ?? [])
        .filter((problem) => problem.status !== RESOLVED)
        .map((problem) => ({ problem, stepId: id, stepName: step.label }))
    )
    .sort((a, b) => painScore(b.problem) - painScore(a.problem))
    .map((pain, index) => ({ ...pain, rank: index + 1 }));
}
