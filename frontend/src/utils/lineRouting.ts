/**
 * Lines with square corners that go round what is in their way.
 *
 * Several plain ways of getting from one shape to the next are tried, and the
 * one that touches least wins. Every line comes into its shape from the left.
 */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type Point = [x: number, y: number];
export type Path = Point[];

/** How far a line keeps from a shape it goes round, and turns before one. */
const CLEAR = 11;
/** Between two lines along the same level. */
const TRACK = 7;

/** A box around a middle. */
export function boxAt(x: number, y: number, width: number, height = width): Box {
  return {
    left: x - width / 2,
    right: x + width / 2,
    top: y - height / 2,
    bottom: y + height / 2,
  };
}

const middleX = (box: Box) => (box.left + box.right) / 2;
const middleY = (box: Box) => (box.top + box.bottom) / 2;

interface Options {
  /** Shapes to keep clear of. */
  around: Box[];
  /** Words beside them, which a line may cross if there is no other way. */
  words?: Box[];
  /** Lines already drawn to somewhere else, which should not be run along. */
  drawn: Path[];
  /** Starts at the bottom: an event on the edge of a step. */
  fromBelow?: boolean;
  /** Leaves by another corner than the line straight on: a "no". */
  turnsOff?: boolean;
  /** Where the space for turning starts, either side, if past the shape. */
  turn?: { after: number; before: number };
}

export function routeBetween(
  source: Box,
  target: Box,
  { around, words = [], drawn, fromBelow = false, turnsOff = false, turn }: Options
): Path {
  const after = (turn?.after ?? source.right) + CLEAR;
  const before = (turn?.before ?? target.left) - CLEAR;
  const ahead = straightOn(source, target, after, before);
  const aside = offTheMiddle(source, target, fromBelow);
  const levels = [...around, ...words, source, target]
    .flatMap(({ top, bottom }) =>
      [0, 1, 2].flatMap((track) => [
        bottom + CLEAR + track * TRACK,
        top - CLEAR - track * TRACK,
      ])
    )
    .sort((a, b) => Math.abs(a - middleY(source)) - Math.abs(b - middleY(source)));
  const round = [...new Set(levels)].flatMap((level) =>
    along(source, target, level, before, fromBelow)
  );
  // The side is a last resort for a "no", which would leave on top of the "yes".
  const sideways = [...new Set(levels)].flatMap((level): Path[] => [
    [
      [source.right, middleY(source)],
      [after, middleY(source)],
      [after, level],
      [before, level],
      [before, middleY(target)],
      [target.left, middleY(target)],
    ],
  ]);
  const plain = fromBelow
    ? [...aside, ...round]
    : turnsOff
      ? [...aside, ...round, ...ahead]
      : [...ahead, ...sideways, ...aside, ...round];

  let best = plain[0];
  let least = Infinity;
  for (const way of plain) {
    const cost =
      crossed(way, around.map(roomy)) * 12 +
      crossed(way, [source, target]) * 12 +
      crossed(way, words) * 4 +
      drawn.reduce((sum, other) => sum + overlaps(way, other), 0);
    if (cost < least) [best, least] = [way, cost];
    if (least === 0) break;
  }
  return best;
}

function straightOn(source: Box, target: Box, after: number, before: number): Path[] {
  const [fromY, toY] = [middleY(source), middleY(target)];
  if (target.left < source.right) return [];
  if (fromY === toY) {
    return [
      [
        [source.right, fromY],
        [target.left, toY],
      ],
    ];
  }
  return [before, after].map((bend) => [
    [source.right, fromY],
    [bend, fromY],
    [bend, toY],
    [target.left, toY],
  ]);
}

/** Straight down or up out of a shape, then across. */
function offTheMiddle(source: Box, target: Box, downOnly: boolean): Path[] {
  const [x, toY] = [middleX(source), middleY(target)];
  const down = toY > source.bottom;
  if (target.left <= x || (!down && (downOnly || toY > source.top))) return [];
  return [
    [
      [x, down ? source.bottom : source.top],
      [x, toY],
      [target.left, toY],
    ],
  ];
}

function along(
  source: Box,
  target: Box,
  level: number,
  before: number,
  downOnly: boolean
): Path[] {
  const x = middleX(source);
  const down = level > source.bottom;
  if (!down && (downOnly || level > source.top)) return [];
  return [
    [
      [x, down ? source.bottom : source.top],
      [x, level],
      [before, level],
      [before, middleY(target)],
      [target.left, middleY(target)],
    ],
  ];
}

function stretches(way: Path): [Point, Point][] {
  return way.slice(1).map((point, index) => [way[index], point]);
}

/** A shape and the least space above and below it that looks like space. */
const roomy = ({ left, right, top, bottom }: Box): Box => ({
  left,
  right,
  top: top - 5,
  bottom: bottom + 5,
});

const crossed = (way: Path, boxes: Box[]) =>
  boxes.reduce((sum, box) => sum + crossings(way, box), 0);

/** How many stretches of a line run into a box. */
export function crossings(way: Path, box: Box): number {
  return stretches(way).filter(
    ([[ax, ay], [bx, by]]) =>
      Math.min(ax, bx) < box.right &&
      Math.max(ax, bx) > box.left &&
      Math.min(ay, by) < box.bottom &&
      Math.max(ay, by) > box.top
  ).length;
}

/** How many stretches of two lines lie on top of each other. */
function overlaps(one: Path, other: Path): number {
  const covers = (a: number, b: number, c: number, d: number) =>
    Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d)) >
    2;
  return stretches(one).reduce(
    (sum, [[ax, ay], [bx, by]]) =>
      sum +
      stretches(other).filter(
        ([[cx, cy], [dx, dy]]) =>
          (ay === by && cy === dy && Math.abs(ay - cy) < 3 && covers(ax, bx, cx, dx)) ||
          (ax === bx && cx === dx && Math.abs(ax - cx) < 3 && covers(ay, by, cy, dy))
      ).length,
    0
  );
}
