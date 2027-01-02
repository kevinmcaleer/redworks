import type { DiscoveryActivity } from '../services/api';
import { followedByException } from './flowPaths';
import { allActivities, UNASSIGNED, type Outline } from './outline';

/** Reading an outline the way the capture table and the maps show it. */

export interface CaptureStep {
  id: string;
  /** Counted through the whole process, as the person reads it. */
  number: number;
  /** How far inside another step it sits. */
  depth: number;
  step: DiscoveryActivity;
}

export interface CapturePhase {
  id: string;
  name: string;
  /** Steps in no phase, usually added on the diagram. */
  loose: boolean;
  steps: CaptureStep[];
}

/** The phases in order, each with its steps in reading order. */
export function phasesOf(outline: Outline): CapturePhase[] {
  let number = 0;
  const walk = (activities: DiscoveryActivity[], depth: number): CaptureStep[] =>
    activities.flatMap((step) => {
      number += 1;
      return [
        { id: step.local_id, number, depth, step },
        ...walk(step.children, depth + 1),
      ];
    });

  const phases = outline.milestones.map((milestone) => ({
    id: milestone.local_id,
    name: milestone.name,
    loose: false,
    steps: walk(milestone.activities, 0),
  }));
  if (outline.unassigned.length > 0) {
    phases.push({
      id: UNASSIGNED,
      name: 'Not in a phase',
      loose: true,
      steps: walk(outline.unassigned, 0),
    });
  }
  return phases;
}

/** Kinds somebody has to choose, so the wording of the name does not matter. */
const CHOSEN_KINDS = ['check', 'wait', 'message', 'service', 'robot'];

/** A decision is a step said to be one, or one worded as a question. */
export function isDecision(
  step: Pick<DiscoveryActivity, 'label' | 'subtype'>
): boolean {
  if (step.subtype === 'decision') return true;
  if (CHOSEN_KINDS.includes(step.subtype ?? '')) return false;
  return /\?\s*$/.test(step.label);
}

/** The step a decision's "no" goes to, if it has been said. */
export function noRouteOf(step: DiscoveryActivity): string | null {
  const target = step.data?.no_to;
  return typeof target === 'string' ? target : null;
}

/** Whether a step only happens when something has gone wrong. */
export function isException(step: DiscoveryActivity): boolean {
  return step.data?.exception === true;
}

/** What an exception step's `then_to` says when the process stops there. */
export const THE_END = 'end';

/** Where an exception step goes next, if not simply on: a step, or the end. */
export function thenToOf(step: DiscoveryActivity): string | null {
  const target = step.data?.then_to;
  return isException(step) && typeof target === 'string' ? target : null;
}

/** What can set off an exception path that leaves a step. */
export type Trigger = 'fails' | 'late' | 'message';

/** What sets off an exception path; a step that has not said has failed. */
export function triggerOf(step: DiscoveryActivity): Trigger {
  const said = step.data?.trigger;
  return said === 'late' || said === 'message' ? said : 'fails';
}

/** A setting made of words, tidied; empty when nobody has said. */
export function saidOf(step: DiscoveryActivity, key: string): string {
  const said = step.data?.[key];
  return typeof said === 'string' ? said.trim() : '';
}

/** Whether a step is only sometimes needed. A decision always is. */
export function isOptional(step: DiscoveryActivity): boolean {
  return step.data?.optional === true && !isException(step) && !isDecision(step);
}

/** Whether a wait is for something to arrive, rather than for time to pass. */
export function waitsForArrival(step: DiscoveryActivity): boolean {
  return step.data?.waits_for === 'message';
}

export function isToConfirm(step: DiscoveryActivity): boolean {
  return step.data?.to_confirm === true;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** What the map still needs, in words, or null when nothing is missing. */
export function gapsIn(outline: Outline): string | null {
  const named = allActivities(outline).filter((step) => step.label.trim());
  const noRole = named.filter((step) => !step.participant?.trim()).length;
  const ids = new Set(named.map((step) => step.local_id));
  const entries = phasesOf(outline).flatMap((phase) => phase.steps);
  const noRoute = entries.filter(
    (entry) =>
      isDecision(entry.step) &&
      !ids.has(noRouteOf(entry.step) ?? '') &&
      !followedByException(entries, entry)
  ).length;
  const needs = (count: number, noun: string, what: string) =>
    count ? `${plural(count, noun)} ${count === 1 ? 'needs' : 'need'} ${what}.` : null;

  return (
    [needs(noRole, 'step', 'a role'), needs(noRoute, 'decision', 'a “no” route')]
      .filter(Boolean)
      .join(' ') || null
  );
}

/** Each system used, with how many steps use it, busiest first. */
export function systemsUsed(outline: Outline): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const step of allActivities(outline)) {
    for (const system of step.systems ?? []) {
      counts.set(system, (counts.get(system) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The different values in a list, first mention first. */
export function distinct(values: (string | null | undefined)[]): string[] {
  return [...new Set(values.map((value) => value?.trim() ?? '').filter(Boolean))];
}
