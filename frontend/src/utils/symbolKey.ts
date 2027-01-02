import type { Procedure } from '../services/api';
import { isException, type CaptureStep } from './capture';
import { bpmnFlow } from './bpmnFlow';
import { sideBySide } from './flowPaths';
import { kindOf } from './stepKinds';
import { repeatOf, symbolOf } from './stepMarks';

/** What the symbols on the process map mean, in the order people meet them. */

export type SampleKind =
  | 'start'
  | 'end'
  | 'task'
  | 'user'
  | 'service'
  | 'send'
  | 'check'
  | 'choice'
  | 'together'
  | 'either'
  | 'timer'
  | 'arrival'
  | 'edge'
  | 'loop'
  | 'each'
  | 'below'
  | 'party'
  | 'message'
  | 'document';

export interface KeyEntry {
  sample: SampleKind;
  name: string;
  means: string;
}

const MEANINGS: readonly KeyEntry[] = [
  { sample: 'start', name: 'Thin circle', means: 'Where it starts' },
  { sample: 'end', name: 'Thick circle', means: 'Where it ends' },
  { sample: 'task', name: 'Rounded box', means: 'A step' },
  { sample: 'user', name: 'Person', means: 'Somebody does it in a system' },
  { sample: 'service', name: 'Gear', means: 'A system does it by itself' },
  { sample: 'send', name: 'Filled envelope', means: 'Somebody is told something' },
  { sample: 'check', name: 'Tick', means: 'Something is inspected or approved' },
  { sample: 'choice', name: 'Diamond with a cross', means: 'One route is taken' },
  {
    sample: 'together',
    name: 'Diamond with a plus',
    means: 'Every route is taken, at the same time',
  },
  {
    sample: 'either',
    name: 'Diamond with a pentagon',
    means: 'Whichever happens first decides the route',
  },
  { sample: 'timer', name: 'Circle with a clock', means: 'Waits for time to pass' },
  {
    sample: 'arrival',
    name: 'Circle with an open envelope',
    means: 'Waits for something to arrive',
  },
  {
    sample: 'edge',
    name: 'Circle on a step’s edge',
    means: 'Can happen during the step. Broken rings mean the step carries on',
  },
  { sample: 'loop', name: 'Round arrow', means: 'Repeats until it is right' },
  { sample: 'each', name: 'Three bars', means: 'Done once for each item' },
  { sample: 'below', name: 'Small plus', means: 'Has a map of its own below' },
  { sample: 'party', name: 'Long bar', means: 'Somebody outside, or another process' },
  {
    sample: 'message',
    name: 'Dashed arrow',
    means: 'A message, not the order of work',
  },
  {
    sample: 'document',
    name: 'Page',
    means:
      'A document, with its status in brackets. A dotted arrow goes in if the step reads it, and out if the step makes or changes it',
  },
];

/** Only the symbols that are on this map, so the key stays short. */
export function symbolsOn(
  entries: CaptureStep[],
  { start_kind: startKind, start_party: startParty }: Partial<Procedure>,
  linked: boolean,
  documentsShown = false
): KeyEntry[] {
  const onMap = entries.filter(({ depth }) => depth === 0);
  const { shapes } = bpmnFlow(onMap, new Map(onMap.map(({ id }) => [id, id])));
  const has = (test: (entry: CaptureStep) => boolean) => onMap.some(test);
  const implied = (...kinds: string[]) => shapes.some(({ kind }) => kinds.includes(kind));
  const marked = (mark: string) => has(({ step }) => symbolOf(step) === mark);
  const instead = (trigger: string) =>
    shapes.some((shape) => shape.kind === 'instead' && shape.trigger === trigger);
  const outside =
    linked ||
    (startKind === 'message' && Boolean(startParty?.trim())) ||
    has(
      ({ step }) =>
        Boolean(step.data?.external_participant) &&
        (marked('receive') || kindOf(step) === 'message')
    );

  const shown: Record<SampleKind, boolean> = {
    start: true,
    end: true,
    task: has(({ step }) => !['decision', 'wait'].includes(kindOf(step))),
    user: marked('user'),
    service: marked('service'),
    send: marked('message'),
    check: has(({ step }) => kindOf(step) === 'check'),
    choice: implied('needed', 'meet') || has(({ step }) => kindOf(step) === 'decision'),
    together: implied('split'),
    either: implied('either'),
    timer: marked('wait') || instead('late') || startKind === 'timer',
    arrival: marked('receive') || instead('message') || startKind === 'message',
    edge: implied('edge'),
    loop: has(({ step }) => repeatOf(step)?.mark === 'loop'),
    each: has(({ step }) => repeatOf(step)?.mark === 'each'),
    below: has(({ step }) => Boolean(step.linked_map_id)),
    party: outside,
    message: outside,
    document: documentsShown && has(({ step }) => Boolean(step.documents?.length)),
  };
  return MEANINGS.filter(({ sample }) => shown[sample]);
}

/** How BPMN draws a step, for somebody who wants to know. */
export function drawnAs(entries: CaptureStep[], entry: CaptureStep): string {
  const { id, step } = entry;
  const kind = kindOf(step);
  if (kind === 'decision') return 'a diamond with a cross. One route is taken.';
  const { shapes } = bpmnFlow(entries, new Map(entries.map((each) => [each.id, each.id])));
  const own = shapes.filter(({ about }) => about === id).map((shape) => shape.kind);
  const parts = [BASE[symbolOf(step) ?? 'plain'] ?? BASE.plain];
  if (own.includes('needed')) parts.push('a diamond before it with a route past');
  if (sideBySide(entries).some((run) => run.includes(entry))) {
    parts.push('a diamond with a plus either side');
  }
  if (isException(step) && own.includes('edge')) {
    parts.push('a circle on the edge of the step it leaves');
  }
  const repeat = repeatOf(step);
  if (repeat) parts.push(repeat.mark === 'loop' ? 'a round arrow' : 'three bars');
  return `${parts.join(', plus ')}.`;
}

const BASE: Record<string, string> = {
  plain: 'a plain box',
  user: 'a box with a person, for somebody using a system',
  service: 'a box with a gear',
  message: 'a box with a filled envelope',
  wait: 'a circle with a clock',
  receive: 'a circle with an open envelope',
};
