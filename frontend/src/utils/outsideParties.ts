import type { Box } from './lineRouting';

/**
 * Everybody a process deals with who is not in it.
 *
 * BPMN draws each as a pool: a bar above or below the lanes, with dashed arrows
 * for what passes between. Processes this one hands over to go below, and
 * everybody else above.
 */

export const POOL_ROW = 62;
const POOL_HEIGHT = 32;
const GAP = 14;
const LETTER = 7;
/** How far a message keeps from another to the same shape. */
const APART = 14;

export interface Meeting {
  party: string;
  /** Set when the party is another process, by the link to it. */
  link?: string;
  what?: string | null;
  /** The shape it should be near. */
  near: string;
  /** The shape the message meets, or null for the process as a whole. */
  at: string | null;
  /** From them to us. */
  incoming: boolean;
}

export interface PlacedParty {
  id: string;
  name: string;
  link?: string;
  what?: string | null;
  below: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Bar {
  id: string;
  meetings: Meeting[];
  below: boolean;
  row: number;
  left: number;
  width: number;
}

const keyOf = ({ link, party }: Meeting) => link ?? party.toLowerCase();

/** Wide enough for the name and what passes, within reason. */
const barWidth = ({ party, what }: Meeting) =>
  Math.min(280, Math.max(120, (party.length + (what?.length ?? 0)) * LETTER + 44));

interface Group {
  id: string;
  meetings: Meeting[];
  below: boolean;
  /** Where the shapes it meets are. */
  places: number[];
}

export function placeParties(
  meetings: Meeting[],
  middleOf: (shape: string) => number,
  mapWidth: number
) {
  const bars = placeBars(groupsOf(meetings, middleOf), mapWidth);
  const rows = (below: boolean) =>
    Math.max(0, ...bars.filter((bar) => bar.below === below).map(({ row }) => row + 1));
  const [rowsAbove, rowsBelow] = [rows(false), rows(true)];
  const topOf = (bar: Bar, bottom: number) =>
    bar.below
      ? bottom + POOL_ROW - POOL_HEIGHT - 4 + bar.row * POOL_ROW
      : 36 + 4 + (rowsAbove - 1 - bar.row) * POOL_ROW;

  return {
    rowsAbove,
    rowsBelow,
    width: Math.max(0, ...bars.map(({ left, width }) => left + width + GAP)),
    parties: (bottom: number): PlacedParty[] =>
      bars.map((bar) => {
        const { party, link, what } = bar.meetings[0];
        const { id, below, left: x, width } = bar;
        const y = topOf(bar, bottom);
        return { id, name: party, link, what, below, x, y, width, height: POOL_HEIGHT };
      }),
    draw: (boxOf: (shape: string) => Box, lanes: { top: number; bottom: number }) =>
      drawMessages(bars, boxOf, lanes, (bar) => topOf(bar, lanes.bottom)),
  };
}

function groupsOf(meetings: Meeting[], middleOf: (shape: string) => number): Group[] {
  const groups = new Map<string, Group>();
  for (const meeting of meetings) {
    const id = keyOf(meeting);
    const below = Boolean(meeting.link) && !meeting.incoming;
    const group = groups.get(id) ?? { id, below, meetings: [], places: [] };
    group.meetings.push(meeting);
    group.places.push(middleOf(meeting.near));
    groups.set(id, group);
  }
  return [...groups.values()];
}

/**
 * Those who meet the process once go nearest it, beside each other and clear of
 * the messages of those who meet it often, who go beyond them.
 */
function placeBars(groups: Group[], mapWidth: number): Bar[] {
  const often = ({ places }: Group) => Math.max(...places) > Math.min(...places);
  const bars: Bar[] = [];
  const clear = (below: boolean, row: number, left: number, width: number) =>
    bars.every(
      (bar) =>
        bar.below !== below ||
        bar.row !== row ||
        left >= bar.left + bar.width + GAP ||
        left + width + GAP <= bar.left
    );

  for (const { id, meetings, below, places } of groups.filter((one) => !often(one))) {
    const width = barWidth(meetings[0]);
    const passing = groups
      .filter((other) => other.below === below && often(other))
      .flatMap((other) => other.places);
    const wanted = Math.max(
      GAP,
      Math.min(places[0] - width / 2, Math.max(GAP, mapWidth - GAP - width))
    );
    const spots = [
      wanted,
      ...bars.flatMap((bar) => [bar.left - GAP - width, bar.left + bar.width + GAP]),
      ...passing.flatMap((x) => [x - APART - GAP - width, x + APART + GAP]),
    ];
    const left = spots
      .filter((at) => at >= GAP && clear(below, 0, at, width))
      .filter((at) => passing.every((x) => x < at - APART || x > at + width + APART))
      .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))[0];
    bars.push({ id, meetings, below, width, row: 0, left });
  }
  for (const { id, meetings, below, places } of groups.filter(often)) {
    const reach = barWidth(meetings[0]) / 2;
    const left = Math.max(GAP, Math.min(...places) - reach);
    const width = Math.max(...places) + reach - left;
    let row = 0;
    while (!clear(below, row, left, width)) row += 1;
    bars.push({ id, meetings, below, width, row, left });
  }
  return bars;
}

function drawMessages(
  bars: Bar[],
  boxOf: (shape: string) => Box,
  lanes: { top: number; bottom: number },
  topOf: (bar: Bar) => number
) {
  const paths = { lines: '', arrows: '', tails: '' };
  const arrived = new Map<string, number>();
  /** Two messages to one shape come in side by side. */
  const middle = (at: string, below: boolean) => {
    const place = `${at} ${below}`;
    const all = bars
      .filter((bar) => bar.below === below)
      .flatMap((bar) => bar.meetings.filter((each) => each.at === at)).length;
    const index = arrived.get(place) ?? 0;
    arrived.set(place, index + 1);
    const { left, right } = boxOf(at);
    return (left + right) / 2 + (index - (all - 1) / 2) * Math.min(APART, 28 / all);
  };
  let turns = 0;
  for (const bar of bars) {
    const theirs = topOf(bar) + (bar.below ? 0 : POOL_HEIGHT);
    for (const { at, incoming } of bar.meetings) {
      const centre = bar.left + bar.width / 2;
      const box = at ? boxOf(at) : null;
      const x = at ? middle(at, bar.below) : centre;
      const edge = bar.below ? lanes.bottom : lanes.top;
      const ours = box ? (bar.below ? box.bottom : box.top) : edge;
      const way: [number, number][] = [[x, theirs]];
      if (x < bar.left + 8 || x > bar.left + bar.width - 8) {
        const turn = edge + (bar.below ? 1 : -1) * (6 + (turns % 3) * 4);
        way.splice(0, 1, [centre, theirs], [centre, turn], [x, turn]);
        turns += 1;
      }
      way.push([x, ours]);
      message(paths, incoming ? way : way.reverse());
    }
  }
  return paths;
}

/** A dashed line from a small circle to an open arrowhead. */
function message(
  paths: { lines: string; arrows: string; tails: string },
  way: [number, number][]
): void {
  const [x, y] = way[0];
  const [endX, endY] = way[way.length - 1];
  const leaves = Math.sign(way[1][1] - y);
  const arrives = Math.sign(endY - way[way.length - 2][1]);
  const middle = way.slice(1, -1).map(([px, py]) => `L${px} ${py}`);
  paths.lines += `M${x} ${y + leaves * 8}${middle.join('')}L${endX} ${endY - arrives * 9}`;
  paths.tails += `M${x - 4} ${y + leaves * 4}a4 4 0 1 0 8 0a4 4 0 1 0 -8 0`;
  paths.arrows += `M${endX} ${endY}l-4.5 ${arrives * -9}h9z`;
}
