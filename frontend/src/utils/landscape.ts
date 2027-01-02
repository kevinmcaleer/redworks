import type {
  Landscape,
  LandscapeProcess,
  ProcessLink,
  ProcessMap,
} from '../services/api';

/**
 * The organisation as levels: areas that hold more maps, processes that hold
 * steps, and the hand-overs between processes.
 *
 * Nothing here is drawn by hand. The map of an area is its children, and the
 * arrows on it are the hand-overs of the processes inside them, so a link made
 * once in a process shows at every level above it.
 */

/** The id of the organisation itself, which is the top of the tree. */
export const TOP = '';

export interface Place {
  id: string;
  kind: 'top' | 'area' | 'process';
  name: string;
  parentId: string | null;
  children: string[];
}

export type Tree = Map<string, Place>;

export function buildTree(landscape: Landscape): Tree {
  const tree: Tree = new Map();
  tree.set(TOP, {
    id: TOP,
    kind: 'top',
    name: landscape.organization_name || 'Processes',
    parentId: null,
    children: [],
  });
  const areaIds = new Set(landscape.areas.map((area) => area.id));
  const processIds = new Set(landscape.processes.map((process) => process.id));

  for (const area of landscape.areas) {
    const parentId =
      area.parent_id && areaIds.has(area.parent_id) ? area.parent_id : TOP;
    tree.set(area.id, {
      id: area.id,
      kind: 'area',
      name: area.name,
      parentId,
      children: [],
    });
  }
  for (const process of landscape.processes) {
    tree.set(process.id, {
      id: process.id,
      kind: 'process',
      name: process.name,
      parentId: parentOf(process, areaIds, processIds),
      children: [],
    });
  }
  for (const place of tree.values()) {
    if (place.parentId !== null) tree.get(place.parentId)!.children.push(place.id);
  }
  return tree;
}

/** The level below a step sits under its process; anything else under its area. */
function parentOf(
  process: LandscapeProcess,
  areaIds: Set<string>,
  processIds: Set<string>,
): string {
  const above = process.parent_map_id;
  if (above && above !== process.id && processIds.has(above)) return above;
  return process.area_id && areaIds.has(process.area_id) ? process.area_id : TOP;
}

/** From the top down to a place, both included. Empty for a place not there. */
export function pathTo(tree: Tree, id: string): Place[] {
  const path: Place[] = [];
  const seen = new Set<string>();
  for (
    let at = tree.get(id);
    at && !seen.has(at.id);
    at = tree.get(at.parentId ?? '\0')
  ) {
    seen.add(at.id);
    path.unshift(at);
  }
  return path;
}

/** Where a place opens: an area as its map, a process as its workspace. */
export function placePath(place: Pick<Place, 'id' | 'kind'>): string {
  if (place.kind === 'top') return '/';
  return place.kind === 'area' ? `/areas/${place.id}` : `/maps/${place.id}`;
}

/** Where the documents of a place are. */
export function documentsPath(place: Pick<Place, 'id' | 'kind'>): string {
  return place.kind === 'top' ? '/documents' : `${placePath(place)}/documents`;
}

/** Where the processes of a place are, as a table. A process opens as itself. */
export function listPath(place: Pick<Place, 'id' | 'kind'>): string {
  if (place.kind === 'process') return placePath(place);
  return place.kind === 'top' ? '/list' : `${placePath(place)}/list`;
}

/** Where a place is, in words: "Acme Co / Finance". */
export function whereIs(tree: Tree, id: string): string {
  return pathTo(tree, id)
    .slice(0, -1)
    .map((place) => place.name)
    .join(' / ');
}

/** A place and everything under it. */
export function within(tree: Tree, id: string): string[] {
  const place = tree.get(id);
  if (!place) return [];
  return [id, ...place.children.flatMap((child) => within(tree, child))];
}

/**
 * Whether a process is somewhere under an area.
 *
 * Future states and archived processes have no place in the tree, so they count
 * as being where their current process, their parent or their own area is.
 */
export function isInside(
  tree: Tree,
  areaId: string,
  map: Pick<ProcessMap, 'id' | 'current_state_id' | 'parent_map_id' | 'space_id'>,
): boolean {
  if (areaId === TOP) return true;
  const place = [map.id, map.current_state_id, map.parent_map_id, map.space_id].find(
    (id) => id && tree.has(id),
  );
  return !!place && pathTo(tree, place).some((above) => above.id === areaId);
}

/** Every place in reading order, with how deep it is. */
export function outlineOf(
  tree: Tree,
  id = TOP,
  depth = 0,
): { place: Place; depth: number }[] {
  const place = tree.get(id);
  if (!place) return [];
  return [
    { place, depth },
    ...place.children.flatMap((child) => outlineOf(tree, child, depth + 1)),
  ];
}

/**
 * A place and everything under it, in the order the work happens.
 *
 * The order people gave the areas stands, except that whatever picks up a
 * hand-over comes after whatever hands it over. In a loop, the given order wins.
 */
export function inFlowOrder(tree: Tree, landscape: Landscape, id = TOP): string[] {
  const place = tree.get(id);
  if (!place) return [];
  const homeOf = new Map(
    place.children.flatMap((child) =>
      within(tree, child).map((inside) => [inside, child] as const),
    ),
  );
  const waitsFor = (child: string, left: string[]) =>
    landscape.links.some((link) => {
      const from = homeOf.get(link.from_map_id);
      return (
        homeOf.get(link.to_map_id) === child &&
        from !== undefined &&
        from !== child &&
        left.includes(from)
      );
    });

  let left = place.children;
  const ordered: string[] = [];
  while (left.length > 0) {
    const waiting = left;
    const next = waiting.find((child) => !waitsFor(child, waiting)) ?? waiting[0];
    ordered.push(next);
    left = waiting.filter((child) => child !== next);
  }
  return [id, ...ordered.flatMap((child) => inFlowOrder(tree, landscape, child))];
}

/** The areas directly inside a place, in order. */
export function areasIn(tree: Tree, id: string): string[] {
  const children = tree.get(id)?.children ?? [];
  return children.filter((child) => tree.get(child)?.kind === 'area');
}

/** Where a drop goes: to one side of another area. */
export interface AreaDrop {
  besideId: string;
  after: boolean;
}

/** The order with one area taken out and put beside another. */
export function placeBeside(
  order: string[],
  id: string,
  { besideId, after }: AreaDrop,
): string[] {
  if (id === besideId) return order;
  const rest = order.filter((each) => each !== id);
  rest.splice(rest.indexOf(besideId) + Number(after), 0, id);
  return rest;
}

export interface Sums {
  processes: number;
  /** Null when the caller is not shown them. */
  steps: number | null;
  painPoints: number | null;
}

export function sumsOf(tree: Tree, landscape: Landscape, id: string): Sums {
  const inside = new Set(within(tree, id));
  const found = landscape.processes.filter((process) => inside.has(process.id));
  const known = found.every((process) => process.steps !== null);
  const total = (pick: (process: LandscapeProcess) => number | null) =>
    known ? found.reduce((sum, process) => sum + (pick(process) ?? 0), 0) : null;
  return {
    processes: found.length,
    steps: total((process) => process.steps),
    painPoints: total((process) => process.pain_points),
  };
}

export function plural(count: number, word: string): string {
  if (count === 1) return `1 ${word}`;
  return `${count} ${word}${word.endsWith('s') ? 'es' : 's'}`;
}

// ------------------------------------------------------------- hand-overs

export interface Handover {
  link: ProcessLink;
  /** The process at the other end. */
  otherId: string;
  otherName: string;
}

/** What a process picks up and what it hands over, oldest first. */
export function handoversOf(
  landscape: Landscape,
  mapId: string,
): { incoming: Handover[]; outgoing: Handover[] } {
  const names = new Map(
    landscape.processes.map((process) => [process.id, process.name]),
  );
  const end = (link: ProcessLink, otherId: string): Handover[] =>
    names.has(otherId) ? [{ link, otherId, otherName: names.get(otherId)! }] : [];
  return {
    incoming: landscape.links.flatMap((link) =>
      link.to_map_id === mapId ? end(link, link.from_map_id) : [],
    ),
    outgoing: landscape.links.flatMap((link) =>
      link.from_map_id === mapId ? end(link, link.to_map_id) : [],
    ),
  };
}

// ----------------------------------------------------------- an area's map

export const BLOCK_WIDTH = 236;
export const BLOCK_HEIGHT = 124;
const MARGIN = 32;
const TOP_MARGIN = 36;
const COLUMN_PITCH = 360;
const ROW_PITCH = 152;
const LOOSE_GAP = 24;
const LOOSE_PER_ROW = 4;
/** Room for the words over the blocks nothing is linked to. */
const LOOSE_HEADING = 44;

export interface Block {
  id: string;
  kind: 'area' | 'process';
  name: string;
  x: number;
  y: number;
  sums: Sums;
  /** For a process, how many roles do its steps. */
  roles: number | null;
  /** Hand-overs that leave this map: "From Purchasing", "To Sales". */
  beyond: string[];
  /** Nothing on this map is linked to it, so it sits where the order puts it. */
  loose: boolean;
}

export interface AreaMap {
  blocks: Block[];
  /** SVG path data: the lines, and the heads on them. */
  lines: string;
  heads: string;
  labels: { x: number; y: number; text: string }[];
  /** Where the blocks nothing is linked to start, when some are and some are not. */
  looseHeadingY: number | null;
  /** Where the next block would go. */
  add: { x: number; y: number };
  width: number;
  height: number;
}

interface Arrow {
  from: string;
  to: string;
  what: string[];
}

/** Lay out the children of one area, and the hand-overs between them. */
export function layoutArea(tree: Tree, landscape: Landscape, areaId: string): AreaMap {
  const children = tree.get(areaId)?.children ?? [];
  const above = new Set(pathTo(tree, areaId).map((place) => place.id));
  const homeOf = new Map<string, string>();
  children.forEach((child) =>
    within(tree, child).forEach((id) => homeOf.set(id, child)),
  );
  /** The first place on the way to a process that is not on the way to this area. */
  const outsideName = (id: string) =>
    pathTo(tree, id).find((place) => !above.has(place.id))?.name ?? '';

  const arrows = new Map<string, Arrow>();
  const beyond = new Map<string, string[]>();
  const note = (child: string, text: string) => {
    const said = beyond.get(child) ?? [];
    if (!said.includes(text)) beyond.set(child, [...said, text]);
  };
  for (const link of landscape.links) {
    const from = homeOf.get(link.from_map_id);
    const to = homeOf.get(link.to_map_id);
    if (from && to && from !== to) {
      const arrow = arrows.get(`${from}>${to}`) ?? { from, to, what: [] };
      if (link.what && !arrow.what.includes(link.what)) arrow.what.push(link.what);
      arrows.set(`${from}>${to}`, arrow);
    } else if (from && !to && tree.has(link.to_map_id)) {
      note(from, `To ${outsideName(link.to_map_id)}`);
    } else if (to && !from && tree.has(link.from_map_id)) {
      note(to, `From ${outsideName(link.from_map_id)}`);
    }
  }

  const drawn = [...arrows.values()];
  const places = placeBlocks(children, drawn);
  const { lines, heads, labels } = drawArrows(drawn, places.at);
  const processes = new Map(
    landscape.processes.map((process) => [process.id, process]),
  );

  return {
    blocks: children.map((id) => {
      const place = tree.get(id)!;
      return {
        id,
        kind: place.kind === 'area' ? 'area' : 'process',
        name: place.name,
        ...places.at.get(id)!,
        sums: sumsOf(tree, landscape, id),
        roles: processes.get(id)?.roles ?? null,
        beyond: beyond.get(id) ?? [],
        loose: places.loose.has(id),
      };
    }),
    lines,
    heads,
    labels,
    looseHeadingY: places.looseHeadingY,
    add: places.add,
    width: places.width,
    height: places.height,
  };
}

interface Point {
  x: number;
  y: number;
}

/**
 * Blocks that hand over run left to right in the order they do. The rest sit
 * in rows underneath, where they are no less findable for being unlinked.
 */
function placeBlocks(children: string[], arrows: Arrow[]) {
  const rank = new Map(children.map((id) => [id, 0]));
  // As many passes as blocks settles any chain, and a loop cannot run away.
  children.forEach(() =>
    arrows.forEach(({ from, to }) => {
      if (rank.get(from)! + 1 < children.length) {
        rank.set(to, Math.max(rank.get(to)!, rank.get(from)! + 1));
      }
    }),
  );
  const linked = children.filter((id) =>
    arrows.some((arrow) => arrow.from === id || arrow.to === id),
  );
  const loose = children.filter((id) => !linked.includes(id));
  const ranks = [...new Set(linked.map((id) => rank.get(id)!))].sort((a, b) => a - b);
  const columns = ranks.map((each) => linked.filter((id) => rank.get(id) === each));
  const rows = Math.max(0, ...columns.map((column) => column.length));

  const at = new Map<string, Point>();
  columns.forEach((column, index) =>
    column.forEach((id, row) =>
      at.set(id, {
        x: MARGIN + index * COLUMN_PITCH,
        y: TOP_MARGIN + ((rows - column.length) / 2 + row) * ROW_PITCH,
      }),
    ),
  );
  const looseY = TOP_MARGIN + rows * ROW_PITCH + (rows ? LOOSE_HEADING : 0);
  const looseAt = (index: number): Point => ({
    x: MARGIN + (index % LOOSE_PER_ROW) * (BLOCK_WIDTH + LOOSE_GAP),
    y: looseY + Math.floor(index / LOOSE_PER_ROW) * ROW_PITCH,
  });
  loose.forEach((id, index) => at.set(id, looseAt(index)));
  const add = looseAt(loose.length);

  return {
    at,
    add,
    loose: new Set(loose),
    looseHeadingY: rows && loose.length ? looseY - 28 : null,
    width:
      Math.max(
        columns.length * COLUMN_PITCH,
        Math.min(loose.length + 1, LOOSE_PER_ROW) * (BLOCK_WIDTH + LOOSE_GAP),
      ) +
      MARGIN * 2,
    height: add.y + BLOCK_HEIGHT + 60,
  };
}

function drawArrows(arrows: Arrow[], at: Map<string, Point>) {
  let lines = '';
  let heads = '';
  const labels: AreaMap['labels'] = [];
  const into = new Map<string, Arrow[]>();
  arrows.forEach((arrow) => into.set(arrow.to, [...(into.get(arrow.to) ?? []), arrow]));
  into.forEach((arriving) =>
    arriving.sort((a, b) => at.get(a.from)!.y - at.get(b.from)!.y),
  );

  for (const arrow of arrows) {
    const from = at.get(arrow.from)!;
    const to = at.get(arrow.to)!;
    const arriving = into.get(arrow.to)!;
    const x1 = from.x + BLOCK_WIDTH;
    const y1 = from.y + BLOCK_HEIGHT / 2;
    const x2 = to.x;
    // Straight across when the two are level enough; else a place of its own.
    const level = y1 > to.y + 24 && y1 < to.y + BLOCK_HEIGHT - 24;
    const spread = (arriving.indexOf(arrow) - (arriving.length - 1) / 2) * 20;
    const y2 = level ? y1 : Math.round(to.y + BLOCK_HEIGHT / 2 + spread);
    const back = x2 <= x1;
    if (back) {
      // A hand-over back to an earlier block goes round underneath both.
      const under = Math.max(from.y, to.y) + BLOCK_HEIGHT + 14;
      lines += `M${x1} ${y1}H${x1 + 16}V${under}H${x2 - 20}V${y2}H${x2 - 6}`;
    } else {
      lines +=
        y1 === y2
          ? `M${x1} ${y1}H${x2 - 6}`
          : `M${x1} ${y1}H${x2 - 34}V${y2}H${x2 - 6}`;
    }
    heads += `M${x2} ${y2}l-9 -5v10z`;
    if (arrow.what.length) {
      // Clear of the line, whichever way it turns.
      labels.push({
        x: x1 + 10,
        y: y2 < y1 || back ? y1 + 5 : y1 - 20,
        text: arrow.what.join(', '),
      });
    }
  }
  return { lines, heads, labels };
}
