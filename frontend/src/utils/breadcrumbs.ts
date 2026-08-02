/**
 * The trail of blueprints you came through to get here.
 *
 * A linked process is called rather than contained, so it has no single parent
 * — the same child can be called from Order to Cash and from Onboarding, and
 * "up" means whichever one you actually came from. The child cannot know that,
 * so the path travelled is carried in the address: it belongs to the visit, not
 * to the process.
 *
 * Carrying it in the URL rather than in memory also means the back button, a
 * reload and a pasted link all behave the same way.
 */

const PARAM = 'trail';

export function parseTrail(search: string): string[] {
  const raw = new URLSearchParams(search).get(PARAM);
  if (!raw) return [];
  return raw.split(',').filter(Boolean);
}

/**
 * The trail to hand to a blueprint you are opening from this one.
 *
 * A blueprint already on the trail truncates it rather than extending it:
 * following A → B → A should leave you one step from A, not two, and a trail
 * that can grow forever is one a recursive process could fill.
 */
export function pushTrail(trail: string[], from: string): string[] {
  const seen = trail.indexOf(from);
  return seen >= 0 ? trail.slice(0, seen + 1) : [...trail, from];
}

export function trailQuery(trail: string[]): string {
  return trail.length ? `?${PARAM}=${trail.join(',')}` : '';
}

/** Where a crumb goes: that blueprint, with the trail up to it. */
export function crumbPath(trail: string[], index: number, view: string): string {
  return `/maps/${trail[index]}/${view}${trailQuery(trail.slice(0, index))}`;
}

export function drillPath(
  trail: string[],
  from: string,
  to: string,
  view: string
): string {
  return `/maps/${to}/${view}${trailQuery(pushTrail(trail, from))}`;
}
