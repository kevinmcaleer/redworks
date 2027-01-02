import type { StepDocument } from '../services/api';
import type { Box } from './lineRouting';
import { isRead, stateOf } from './stepDocuments';

/**
 * The pages above a step on the process map: BPMN's data objects.
 *
 * A dotted arrow goes into the step from what it reads, and out to what it
 * makes or changes. Pages share one line for each direction, down their left
 * side, so that a step with ten documents is a list rather than a tangle.
 */

export interface PlacedDocument {
  key: string;
  /** The step it opens. */
  step: string;
  said: StepDocument;
  state: string | null;
  /** The top left of the page. Its name goes beside it. */
  x: number;
  y: number;
  height: number;
}

/** What the pages of one step are attached to. */
export interface DocumentHost {
  id: string;
  x: number;
  y: number;
  /** A diamond or a circle, with the room its name takes above it. */
  small: boolean;
  nameHeight: number;
  width: number;
  height: number;
}

export interface DocumentStack {
  documents: PlacedDocument[];
  lines: string;
  arrows: string;
  box: Box;
}

export const PAGE_WIDTH = 18;
export const PAGE_HEIGHT = 23;
/** The name beside a page may run this far past the step. */
export const DOCUMENT_NAME_WIDTH = 98;
const PAGE_LEFT = 24;
/** Where each shared line runs, from the step's left edge. */
const OUT_LINE = 6;
const IN_LINE = 14;
const LINE_HEIGHT = 13;
const ROW_GAP = 7;
const LETTERS_IN_A_LINE = 16;
/** Clear of the tag and the marks on a step's top edge. */
const CLEAR = 13;

/** A name takes one line or two, and its status another. */
function heightOf(said: StepDocument): number {
  const nameLines = said.name.length > LETTERS_IN_A_LINE ? 2 : 1;
  const lines = nameLines + Number(stateOf(said) !== null);
  return Math.max(PAGE_HEIGHT, lines * LINE_HEIGHT) + ROW_GAP;
}

/** The room a step's documents take above it. */
export function documentsHeight(documents: StepDocument[] = []): number {
  return documents.reduce((total, said) => total + heightOf(said), 0);
}

export function stackDocuments(
  host: DocumentHost,
  documents: StepDocument[],
  hostWidth: number
): DocumentStack {
  // What comes out is furthest away, so that its line clears what goes in.
  const ordered = [
    ...documents.filter(({ action }) => !isRead(action)),
    ...documents.filter(({ action }) => isRead(action)),
  ];
  const left = host.x - hostWidth / 2;
  const foot = host.y - host.height / 2 - host.nameHeight - CLEAR;
  const top = foot - documentsHeight(documents);
  let y = top;
  const placed = ordered.map((said): PlacedDocument => {
    const height = heightOf(said);
    const at = { x: left + PAGE_LEFT, y, height: height - ROW_GAP };
    y += height;
    return {
      key: `${host.id} ${said.action} ${said.name}`,
      step: host.id,
      said,
      state: stateOf(said),
      ...at,
    };
  });

  const stack = {
    documents: placed,
    lines: '',
    arrows: '',
    box: { left, right: left + PAGE_LEFT + PAGE_WIDTH + DOCUMENT_NAME_WIDTH, top, bottom: foot },
  };
  for (const reads of [false, true]) {
    const middles = placed
      .filter(({ said }) => isRead(said.action) === reads)
      .map((page) => page.y + PAGE_HEIGHT / 2);
    if (middles.length) join(stack, host, middles, left + (reads ? IN_LINE : OUT_LINE), reads);
  }
  return stack;
}

/** One line from the step past every page it goes to, or comes from. */
function join(
  stack: DocumentStack,
  host: DocumentHost,
  middles: number[],
  x: number,
  reads: boolean
): void {
  const pageLeft = stack.documents[0].x;
  const highest = Math.min(...middles);
  const edge = reachOf(host, x, reads);
  stack.lines += `M${pageLeft} ${highest}H${x}V${edge.y}${host.small ? `H${edge.x}` : ''}`;
  stack.lines += middles
    .filter((y) => y !== highest)
    .map((y) => `M${pageLeft} ${y}H${x}`)
    .join('');
  if (!reads) {
    stack.arrows += middles.map((y) => `M${pageLeft - 6} ${y - 4}l6 4l-6 4`).join('');
  } else if (host.small) {
    stack.arrows += `M${edge.x - 6} ${edge.y - 4}l6 4l-6 4`;
  } else {
    stack.arrows += `M${x - 4} ${edge.y - 6}l4 6l4 -6`;
  }
}

/** Where a line down from the pages meets its step. */
function reachOf({ x, y, small, width, height }: DocumentHost, line: number, reads: boolean) {
  if (!small) return { x: line, y: y - height / 2 };
  // The upper left side of a diamond or a circle, one line above the other.
  const up = height * (reads ? 0.3 : 0.16);
  return { x: x - (width / 2 - up), y: y - up };
}
