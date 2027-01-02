import type {
  CatalogueEntry,
  DiscoveryActivity,
  DocumentAction,
  StepDocument,
} from '../services/api';
import type { CaptureStep } from './capture';
import { findEntry } from './catalogue';
import { allActivities, type Outline } from './outline';
import { kindOf } from './stepKinds';

/** What a step does to documents: the words for it, and a first guess at it. */

export const ACTIONS: readonly DocumentAction[] = [
  'create',
  'update',
  'review',
  'approve',
  'use',
  'archive',
  'destroy',
];

/** As in "Project manager creates". */
export const VERBS: Record<DocumentAction, string> = {
  create: 'creates',
  update: 'updates',
  review: 'reviews',
  approve: 'approves',
  use: 'uses',
  archive: 'archives',
  destroy: 'destroys',
};

/** As on a menu: "Creates". */
export function actionName(action: DocumentAction): string {
  const verb = VERBS[action];
  return verb[0].toUpperCase() + verb.slice(1);
}

/** What a document is once a step has done this, unless the step says so itself. */
const STATES: Record<DocumentAction, string | null> = {
  create: 'Created',
  update: 'Updated',
  review: 'In review',
  approve: 'Approved',
  use: null,
  archive: 'Archived',
  destroy: 'Destroyed',
};

export function stateOf({ action, status }: StepDocument): string | null {
  return status?.trim() || STATES[action];
}

/** Whether a step reads a document, rather than making or changing it. */
export const isRead = (action: DocumentAction): boolean =>
  action === 'use' || action === 'review';

const sameName = (one: string, other: string) =>
  one.trim().toLowerCase() === other.trim().toLowerCase();

/** How many different documents the steps drawn on the process map touch. */
export function documentsOnMap(entries: CaptureStep[]): number {
  const names = entries
    .filter(({ depth }) => depth === 0)
    .flatMap(({ step }) => step.documents ?? [])
    .map(({ name }) => name.trim().toLowerCase());
  return new Set(names).size;
}

/** Whether any step, here or in another process, already has this document. */
export function isTouched(
  outline: Outline,
  known: CatalogueEntry[],
  name: string
): boolean {
  const here = allActivities(outline).some((step) =>
    step.documents?.some((said) => sameName(said.name, name))
  );
  return here || (findEntry(known, name)?.uses.length ?? 0) > 0;
}

/**
 * What a step most likely does to a document just added to it.
 *
 * Its name says so when it starts with the verb, then the kind of step does.
 * Otherwise the first step to mention a document makes it and the rest use it.
 */
export function likelyAction(
  step: Pick<DiscoveryActivity, 'label' | 'subtype'>,
  isNew: boolean
): DocumentAction {
  const verb = step.label.trim().toLowerCase();
  const spoken = ACTIONS.find((action) => verb.startsWith(action));
  if (spoken) return spoken;
  if (/^(sign|authori[sz]e)/.test(verb)) return 'approve';
  const kind = kindOf(step);
  if (kind === 'decision') return 'approve';
  if (kind === 'check') return 'review';
  return isNew ? 'create' : 'use';
}

/** A step's documents with this one added, or taken off if it is there. */
export function toggleDocument(
  step: DiscoveryActivity,
  name: string,
  isNew: boolean
): StepDocument[] {
  const has = step.documents ?? [];
  const rest = has.filter((said) => !sameName(said.name, name));
  return rest.length < has.length
    ? rest
    : [...has, { name, action: likelyAction(step, isNew) }];
}

/** Change what a step does to one of its documents. The same twice is once. */
export function withAction(
  documents: StepDocument[],
  index: number,
  action: DocumentAction
): StepDocument[] {
  const { name } = documents[index];
  const isTwice = documents.some(
    (said, at) => at !== index && sameName(said.name, name) && said.action === action
  );
  return isTwice
    ? documents.filter((_, at) => at !== index)
    : documents.map((said, at) => (at === index ? { ...said, action } : said));
}
