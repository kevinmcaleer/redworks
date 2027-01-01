import type { Landscape } from '../services/api';
import { phasesOf } from './capture';
import { routesThrough } from './flowPaths';
import { handoversOf } from './landscape';
import type { Outline } from './outline';

/**
 * What a map below a step inherits from the step it opens.
 *
 * The map below is the inside of one step, so whatever led into that step
 * leads into the map, and whatever followed it follows the map. Nothing is
 * stored: it is read off the parent process each time.
 */

export interface Inherited {
  key: string;
  /** The step before or after in the parent, or a process the parent links to. */
  kind: 'step' | 'process';
  name: string;
  /** What is handed over, when the parent's link says. */
  what: string | null;
  /** The process to open to see it. */
  mapId: string;
}

export interface StepContext {
  parentId: string;
  parentName: string;
  /** What the parent calls the step this map is the inside of. */
  stepName: string;
  incoming: Inherited[];
  outgoing: Inherited[];
}

/**
 * The inputs and outputs of the step of `parent` that opens `mapId`.
 * Null when no step of it does.
 */
export function contextOfStep(
  landscape: Landscape,
  parentId: string,
  parent: Outline,
  mapId: string
): StepContext | null {
  const entries = phasesOf(parent).flatMap((phase) => phase.steps);
  const drawnAs = new Map<string, string>();
  let top = '';
  for (const { id, depth } of entries) {
    if (depth === 0) top = id;
    drawnAs.set(id, top);
  }
  const opener = entries.find((entry) => entry.step.linked_map_id === mapId);
  if (!opener) return null;
  // A step inside another is drawn as the one it is inside, and so are its lines.
  const at = drawnAs.get(opener.id)!;
  const names = new Map(entries.map((entry) => [entry.id, entry.step.label.trim()]));
  const around = handoversOf(landscape, parentId);
  // Ends are read as the step drawn for them, and a line within one step is none.
  const drawn = (id: string | null) => (id === null ? null : (drawnAs.get(id) ?? id));
  const routes = routesThrough(entries, drawnAs)
    .map((route) => ({ from: drawn(route.from), to: drawn(route.to) }))
    .filter((route) => route.from !== route.to);

  const step = (id: string): Inherited => ({
    key: `step-${id}`,
    kind: 'step',
    name: names.get(id) || 'Unnamed step',
    what: null,
    mapId: parentId,
  });
  const ends = (side: 'incoming' | 'outgoing'): Inherited[] =>
    around[side].map(({ link, otherId, otherName }) => ({
      key: `link-${link.id}`,
      kind: 'process',
      name: otherName,
      what: link.what,
      mapId: otherId,
    }));
  const unique = (found: Inherited[]) =>
    found.filter((each, index) => found.findIndex((other) => other.key === each.key) === index);

  return {
    parentId,
    parentName: landscape.processes.find((each) => each.id === parentId)?.name ?? '',
    stepName: opener.step.label.trim(),
    // Where the parent starts or ends here, its own links carry on through.
    incoming: unique(
      routes
        .filter((route) => route.to === at)
        .flatMap((route) => (route.from === null ? ends('incoming') : [step(route.from)]))
    ),
    outgoing: unique(
      routes
        .filter((route) => route.from === at)
        .flatMap((route) => (route.to === null ? ends('outgoing') : [step(route.to)]))
    ),
  };
}
