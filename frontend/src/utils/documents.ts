import type {
  DocumentAction,
  DocumentEnding,
  DocumentPart,
  DocumentRecord,
  DocumentRegister,
  DocumentStep,
  Landscape,
} from '../services/api';
import { inFlowOrder, pathTo, TOP, within, type Tree } from './landscape';

/**
 * What the steps say about each document, worked out.
 *
 * Nobody fills in a matrix. Who creates a document, where it is approved and
 * what its life cycle is missing all follow from the steps that touch it, in
 * the order the work happens.
 */

// -------------------------------------------------------------- life cycle

/** The stages of a document's life, in order. Using it is not one of them. */
export const STAGES = [
  { action: 'create', name: 'Created' },
  { action: 'review', name: 'Reviewed' },
  { action: 'approve', name: 'Approved' },
  { action: 'update', name: 'Updated' },
  { action: 'archive', name: 'Archived' },
  { action: 'destroy', name: 'Destroyed' },
] as const satisfies readonly { action: DocumentAction; name: string }[];

export const ENDINGS: readonly { value: DocumentEnding; label: string }[] = [
  { value: 'undecided', label: 'Not decided yet' },
  { value: 'archive_then_destroy', label: 'Archive it, then destroy it' },
  { value: 'archive_and_keep', label: 'Archive it and keep it' },
  { value: 'destroy', label: 'Destroy it without archiving' },
];

const IS_ARCHIVED: DocumentEnding[] = ['archive_then_destroy', 'archive_and_keep'];
const IS_DESTROYED: DocumentEnding[] = ['archive_then_destroy', 'destroy'];

export interface Gap {
  title: string;
  advice: string;
  /** What a step would have to do to close it. Null when no step could. */
  action: DocumentAction | null;
  /** The change nobody approved, when that is what is missing. */
  after?: DocumentStep;
}

export interface DocumentSheet {
  record: DocumentRecord;
  /** Every step that touches it, in the order the work happens. */
  steps: DocumentStep[];
  created: DocumentStep | null;
  lastApproval: DocumentStep | null;
  /** The role that answers for it, named by hand or else its last approver. */
  accountable: string | null;
  isAccountableByHand: boolean;
  /** An update follows an approval, so the life cycle goes round again. */
  isRevised: boolean;
  gaps: Gap[];
}

const changes = (step: DocumentStep) =>
  step.action === 'update' || step.action === 'create';

function gapsOf(
  record: DocumentRecord,
  steps: DocumentStep[],
  lastApproval: DocumentStep | null,
  accountable: string | null,
): Gap[] {
  // A document on the list that no step touches yet is not missing anything.
  if (steps.length === 0) return [];
  const has = (action: DocumentAction) => steps.some((step) => step.action === action);
  const change =
    lastApproval && steps.slice(steps.indexOf(lastApproval) + 1).find(changes);

  const gaps: (Gap | false | null | undefined)[] = [
    !has('create') && {
      title: 'Nobody creates it',
      advice: 'No step says where it comes from.',
      action: 'create',
    },
    record.needs_approval &&
      !lastApproval && {
        title: 'Nobody approves it',
        advice: 'It needs approval, but no step approves it.',
        action: 'approve',
      },
    change && {
      title: 'Changed after approval',
      advice: `“${change.label || 'Unnamed step'}” changes it, and no later step approves it again.`,
      action: 'approve',
      after: change,
    },
    IS_ARCHIVED.includes(record.ending) &&
      !has('archive') && {
        title: 'Nobody archives it',
        advice: 'It should be archived, but no step does it.',
        action: 'archive',
      },
    IS_DESTROYED.includes(record.ending) &&
      !has('destroy') && {
        title: 'Nobody destroys it',
        advice: 'It should be destroyed in the end, but no step does it.',
        action: 'destroy',
      },
    !accountable && {
      title: 'Nobody is accountable',
      advice: lastApproval
        ? 'The step that approves it does not say who does it.'
        : 'No step approves it, so choose who answers for it.',
      action: null,
    },
  ];
  return gaps.filter((gap): gap is Gap => Boolean(gap));
}

function sheetOf(record: DocumentRecord, steps: DocumentStep[]): DocumentSheet {
  const firstApproval = steps.findIndex((step) => step.action === 'approve');
  const lastApproval = steps.filter((step) => step.action === 'approve').at(-1) ?? null;
  const named = record.roles.find(({ part }) => part === 'accountable')?.role;
  const accountable = named ?? lastApproval?.role ?? null;
  return {
    record,
    steps,
    created: steps.find((step) => step.action === 'create') ?? null,
    lastApproval,
    accountable,
    isAccountableByHand: Boolean(named),
    isRevised:
      firstApproval >= 0 &&
      steps.slice(firstApproval).some((step) => step.action === 'update'),
    gaps: gapsOf(record, steps, lastApproval, accountable),
  };
}

/** A future state, which has no place of its own, and the process it replaces. */
export interface StandIn {
  mapId: string;
  insteadOf: string;
}

/** Every document with its steps put in the order the organisation works. */
export function sheetsOf(
  register: DocumentRegister,
  tree: Tree,
  landscape: Landscape,
  standIn?: StandIn,
): DocumentSheet[] {
  const order = new Map(inFlowOrder(tree, landscape).map((id, index) => [id, index]));
  if (standIn) order.set(standIn.mapId, order.get(standIn.insteadOf) ?? order.size);
  const place = (step: DocumentStep) => order.get(step.map_id) ?? order.size;
  const steps = [...register.steps].sort((a, b) => place(a) - place(b));
  return register.documents.map((record) =>
    sheetOf(
      record,
      steps.filter((step) => step.document_id === record.id),
    ),
  );
}

export type StageState = 'done' | 'missing' | 'none';

export function stageState(sheet: DocumentSheet, action: DocumentAction): StageState {
  if (sheet.gaps.some((gap) => gap.action === action)) return 'missing';
  return sheet.steps.some((step) => step.action === action) ? 'done' : 'none';
}

/** Why a stage is empty, when that is nothing to worry about. */
export function emptyStage(record: DocumentRecord, action: DocumentAction): string {
  const { ending, needs_approval: needsApproval } = record;
  const reasons: Partial<Record<DocumentAction, string>> = {
    review: 'No review step',
    approve: needsApproval ? 'No step yet' : 'Approval not needed',
    update: 'Not changed later',
    archive: ending === 'destroy' ? 'Not archived' : 'Not decided yet',
    destroy: ending === 'archive_and_keep' ? 'Kept for good' : 'Not decided yet',
  };
  return reasons[action] ?? 'No step yet';
}

/** "Nobody creates it + 1 more". Empty when there is nothing to look at. */
export function gapSummary({ gaps }: DocumentSheet): string {
  if (gaps.length === 0) return '';
  return gaps.length === 1 ? gaps[0].title : `${gaps[0].title} + ${gaps.length - 1} more`;
}

// -------------------------------------------------------------------- RACI

export type Letter = 'R' | 'A' | 'C' | 'I';

export const LETTERS: Record<Letter, string> = {
  R: 'Responsible',
  A: 'Accountable',
  C: 'Consulted',
  I: 'Informed',
};

export interface Involvement {
  letters: { letter: Letter; byHand: boolean }[];
  /** Where each letter comes from, in words. */
  why: string;
  /** The steps say it, so there is nothing to add by hand. */
  isFromSteps: boolean;
  /** The part given by hand, when the steps say nothing. */
  part: DocumentPart | null;
}

export const sameRole = (one: string | null, other: string | null) =>
  (one ?? '').trim().toLowerCase() === (other ?? '').trim().toLowerCase();

/**
 * One role's part in one document.
 *
 * Whoever creates or updates it is responsible, its approver accountable,
 * reviewers consulted and people who use it informed. Filing it away is left
 * out, or whoever keeps the archive would be responsible for everything.
 */
export function involvementOf(sheet: DocumentSheet, role: string): Involvement {
  const labels = (...actions: DocumentAction[]) =>
    sheet.steps
      .filter((step) => sameRole(step.role, role) && actions.includes(step.action))
      .map((step) => step.label || 'Unnamed step')
      .join(', ');
  const letters: Involvement['letters'] = [];
  const why: string[] = [];
  const say = (letter: Letter, reason: string, byHand = false) => {
    if (!letters.some((said) => said.letter === letter)) letters.push({ letter, byHand });
    why.push(reason);
  };

  const makes = labels('create', 'update');
  const approves = labels('approve');
  const reviews = labels('review');
  const uses = labels('use');
  if (makes) say('R', `Creates or updates it in ${makes}`);
  if (sheet.accountable && sameRole(sheet.accountable, role)) {
    const byHand = sheet.isAccountableByHand;
    say('A', byHand ? 'Named as accountable' : `Approves it in ${approves}`, byHand);
  } else if (approves) {
    say('C', `Approves it in ${approves}, but somebody else is accountable`);
  }
  if (reviews) say('C', `Reviews it in ${reviews}`);
  if (uses && letters.length === 0) say('I', `Uses it in ${uses}`);

  const isFromSteps = letters.length > 0;
  const part = sheet.record.roles.find((given) => sameRole(given.role, role))?.part;
  if (!isFromSteps && part && part !== 'accountable') {
    say(part === 'consulted' ? 'C' : 'I', 'Added by hand', true);
  }
  return { letters, why: why.join('. '), isFromSteps, part: part ?? null };
}

/** Every role with something to do with these documents, first come first. */
export function rolesIn(sheets: DocumentSheet[]): string[] {
  const roles = new Map<string, string>();
  const named = sheets.flatMap((sheet) => [
    ...sheet.steps.map((step) => step.role),
    ...sheet.record.roles.map(({ role }) => role),
  ]);
  for (const role of named) {
    const key = role?.trim().toLowerCase();
    if (key && !roles.has(key)) roles.set(key, role!.trim());
  }
  return [...roles.values()].filter((role) =>
    sheets.some((sheet) => involvementOf(sheet, role).letters.length > 0),
  );
}

/** The parts given by hand, with one role's changed or taken away. */
export function withPart(
  parts: DocumentRecord['roles'],
  role: string,
  part: DocumentPart | null,
): DocumentRecord['roles'] {
  const rest = parts.filter(
    (given) =>
      !sameRole(given.role, role) &&
      !(part === 'accountable' && given.part === 'accountable'),
  );
  return part ? [...rest, { role, part }] : rest;
}

/** The parts given by hand, with somebody else accountable, or nobody named. */
export function withAccountable(
  parts: DocumentRecord['roles'],
  role: string,
): DocumentRecord['roles'] {
  return role
    ? withPart(parts, role, 'accountable')
    : parts.filter((given) => given.part !== 'accountable');
}

// ------------------------------------------------------------------ matrix

/** One column of the matrix: a stage, a process or a phase. */
export interface Column {
  id: string;
  name: string;
  holds: (step: DocumentStep) => boolean;
}

export interface MatrixShape {
  /** What goes across the top: "By stage". */
  label: string;
  columns: Column[];
}

/** An area's columns are what is directly inside it, in the order it flows. */
export function areaShape(tree: Tree, landscape: Landscape, areaId: string): MatrixShape {
  const inside = tree.get(areaId)?.children ?? [];
  const places = inFlowOrder(tree, landscape, areaId)
    .filter((id) => inside.includes(id))
    .map((id) => tree.get(id)!);
  const hasAreas = places.some((place) => place.kind === 'area');
  const areaLabel = areaId === TOP ? 'By area' : 'By stage';
  return {
    label: hasAreas ? areaLabel : 'By process',
    columns: places.map((place) => {
      const maps = new Set(within(tree, place.id));
      return { id: place.id, name: place.name, holds: (step) => maps.has(step.map_id) };
    }),
  };
}

/** A process's columns are its phases. */
export function processShape(register: DocumentRegister, mapId: string): MatrixShape {
  const phases = register.phases.filter((phase) => phase.map_id === mapId);
  const columns: Column[] = phases.map((phase, index) => ({
    id: phase.id,
    name: phase.name || `Phase ${index + 1}`,
    holds: (step) => step.map_id === mapId && step.phase_id === phase.id,
  }));
  const isLoose = (step: DocumentStep) => step.map_id === mapId && !step.phase_id;
  if (register.steps.some(isLoose)) {
    columns.push({ id: 'loose', name: 'Not in a phase', holds: isLoose });
  }
  return { label: 'By phase', columns };
}

/** The documents touched in any of these columns, in the order they turn up. */
export function sheetsIn(sheets: DocumentSheet[], columns: Column[]): DocumentSheet[] {
  const firstSeen = (sheet: DocumentSheet) =>
    columns.findIndex((column) => sheet.steps.some(column.holds));
  return sheets
    .filter((sheet) => firstSeen(sheet) >= 0)
    .sort((a, b) => firstSeen(a) - firstSeen(b));
}

// ------------------------------------------------------------------- links

export const stepPath = (step: DocumentStep) =>
  `/maps/${step.map_id}/map?step=${encodeURIComponent(step.node_id)}`;

/** Where a step is: "Project management / Initiation / Build the plan". */
export function placeOf(tree: Tree, step: DocumentStep): string {
  return pathTo(tree, step.map_id)
    .filter((place) => place.kind !== 'top')
    .map((place) => place.name)
    .join(' / ');
}

// ------------------------------------------------------------------ export

/** One cell of a CSV. A leading = + - @ would run as a formula, so it is text. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Rows as a file a spreadsheet opens. The mark at the front keeps accents. */
export function toCsv(rows: string[][]): string {
  return `\ufeff${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
}
