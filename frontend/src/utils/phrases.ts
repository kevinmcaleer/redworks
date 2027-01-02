import type { DiscoveryActivity } from '../services/api';
import type { SampleKind } from './symbolKey';
import type { StepKind } from './stepKinds';

/**
 * Hearing what kind of step somebody means from how they typed it.
 *
 * "If over £50,000, ask the director" is a step that is only sometimes needed.
 * Nobody should have to know that BPMN draws that with a diamond.
 */

export interface Heard {
  label: string;
  subtype?: StepKind;
  data?: DiscoveryActivity['data'];
  /** What it will be, in words, and the symbol that says so. */
  says: string;
  sample: SampleKind;
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const TIME = /\b(minute|hour|day|week|month|quarter|year)s?$/i;

/** The kinds a name gives away by its first word, or its question mark. */
function kindIn(label: string): Omit<Heard, 'label'> | null {
  if (/\?\s*$/.test(label)) {
    return { says: 'A question that splits the process', sample: 'choice' };
  }
  if (/^wait\b/i.test(label)) {
    return TIME.test(label.trim())
      ? { subtype: 'wait', says: 'A wait for time to pass', sample: 'timer' }
      : {
          subtype: 'wait',
          data: { waits_for: 'message' },
          says: 'A wait for something to arrive',
          sample: 'arrival',
        };
  }
  if (/^(email|send|tell|notify|inform|remind)\b/i.test(label)) {
    return { subtype: 'message', says: 'A message to somebody', sample: 'send' };
  }
  if (/^(check|approve|review|inspect)\b/i.test(label)) {
    return { subtype: 'check', says: 'A check', sample: 'check' };
  }
  return null;
}

type Opening = Omit<Heard, 'label' | 'subtype'> & { rest: string };

/** What the words before the step say about when it happens. */
function openingOf(text: string): Opening | null {
  const needed = /^(?:only )?(?:if|when) (.+?),\s+(\S.*)$/i.exec(text);
  if (needed) {
    const when = sentence(needed[1].trim());
    return {
      rest: needed[2],
      data: { optional: true, needed_when: when },
      says: `Only sometimes needed: “${when}?”`,
      sample: 'choice',
    };
  }
  const together = /^(?:meanwhile|at the same time),?\s+(\S.*)$/i.exec(text);
  if (together) {
    return {
      rest: together[1],
      data: { with_previous: true },
      says: 'At the same time as the step above',
      sample: 'together',
    };
  }
  const each = /^for each ([^,]+),\s*(\S.*)$/i.exec(text);
  if (each) {
    const what = each[1].trim();
    return {
      rest: each[2],
      data: { loop: 'multi_instance', repeats_for: what },
      says: `Repeats, once for each ${what}`,
      sample: 'each',
    };
  }
  return null;
}

/** What a typed line means, or null when it is simply the name of a step. */
export function hear(text: string): Heard | null {
  const opening = openingOf(text.trim());
  if (!opening) {
    const kind = kindIn(text.trim());
    return kind && { ...kind, label: text.trim() };
  }
  const { rest, ...heard } = opening;
  const kind = kindIn(rest);
  // A question cannot be optional, repeat or run beside another step.
  if (kind?.sample === 'choice') return { ...kind, label: text.trim() };
  return {
    ...heard,
    label: sentence(rest),
    subtype: kind?.subtype,
    data: { ...kind?.data, ...heard.data },
  };
}

/** A step as it was typed, leaving alone a kind somebody has chosen. */
export function applyHeard(
  step: DiscoveryActivity,
  { label, subtype, data }: Heard
): Partial<DiscoveryActivity> {
  const chosen = step.subtype && step.subtype !== 'normal';
  return {
    label,
    ...(subtype && !chosen ? { subtype } : {}),
    data: { ...step.data, ...data },
  };
}
