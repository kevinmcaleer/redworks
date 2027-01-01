import type {
  DiscoveryActivity,
  DiscoveryMilestone,
  Procedure,
} from '../services/api';

/**
 * Editing rules for the discovery map, as pure functions.
 *
 * Every one takes an outline and returns a new one; nothing is mutated. That
 * makes each rule testable on its own, and it means the editor's state and the
 * save payload are the same object rather than two things kept in step.
 *
 * Activities are addressed by `local_id`, not by position. Paths shift the
 * moment anything moves, and half of these operations move things.
 */

export interface Outline {
  milestones: DiscoveryMilestone[];
  unassigned: DiscoveryActivity[];
  /** Lanes as they were dragged, top first. "" is the one with no role. */
  laneOrder?: string[];
  /** What the Procedure view says before the first step. */
  procedure?: Procedure;
}

/** Where an activity lives: a milestone's local_id, or the unassigned group. */
export const UNASSIGNED = '__unassigned__';

export const EMPTY_OUTLINE: Outline = { milestones: [], unassigned: [] };

let counter = 0;

/**
 * A handle for a newly created activity or milestone.
 *
 * `crypto.randomUUID` is not available on insecure origins, and an editor that
 * throws when opened over plain HTTP would be a poor trade for prettier ids.
 * A counter is enough: these only have to be unique within one session, and
 * the server replaces them with real ids on the first save.
 */
export function newLocalId(prefix = 'new'): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

export function newActivity(label = ''): DiscoveryActivity {
  return { local_id: newLocalId('a'), label, children: [] };
}

export function newMilestone(name = ''): DiscoveryMilestone {
  return { local_id: newLocalId('m'), name, activities: [] };
}

// ------------------------------------------------------------- inspection

/** Every activity in the outline, parents before children. */
export function flatten(activities: DiscoveryActivity[]): DiscoveryActivity[] {
  return activities.flatMap((activity) => [activity, ...flatten(activity.children)]);
}

export function allActivities(outline: Outline): DiscoveryActivity[] {
  return [
    ...outline.milestones.flatMap((m) => flatten(m.activities)),
    ...flatten(outline.unassigned),
  ];
}

export function findActivity(
  outline: Outline,
  localId: string
): DiscoveryActivity | undefined {
  return allActivities(outline).find((a) => a.local_id === localId);
}

/** The local_id of the group an activity sits in, or undefined if not found. */
export function groupOf(outline: Outline, localId: string): string | undefined {
  for (const milestone of outline.milestones) {
    if (flatten(milestone.activities).some((a) => a.local_id === localId)) {
      return milestone.local_id;
    }
  }
  if (flatten(outline.unassigned).some((a) => a.local_id === localId)) {
    return UNASSIGNED;
  }
  return undefined;
}

function activitiesIn(outline: Outline, group: string): DiscoveryActivity[] {
  if (group === UNASSIGNED) return outline.unassigned;
  return outline.milestones.find((m) => m.local_id === group)?.activities ?? [];
}

function withActivitiesIn(
  outline: Outline,
  group: string,
  activities: DiscoveryActivity[]
): Outline {
  if (group === UNASSIGNED) return { ...outline, unassigned: activities };
  return {
    ...outline,
    milestones: outline.milestones.map((m) =>
      m.local_id === group ? { ...m, activities } : m
    ),
  };
}

// -------------------------------------------------------- tree primitives

/** Rebuild a tree with one activity replaced. */
function mapTree(
  activities: DiscoveryActivity[],
  localId: string,
  change: (activity: DiscoveryActivity) => DiscoveryActivity
): DiscoveryActivity[] {
  return activities.map((activity) =>
    activity.local_id === localId
      ? change(activity)
      : { ...activity, children: mapTree(activity.children, localId, change) }
  );
}

/** Rebuild a tree without one activity, returning the tree and what was cut. */
function cut(
  activities: DiscoveryActivity[],
  localId: string
): { rest: DiscoveryActivity[]; removed: DiscoveryActivity | null } {
  let removed: DiscoveryActivity | null = null;
  const rest: DiscoveryActivity[] = [];

  for (const activity of activities) {
    if (activity.local_id === localId) {
      removed = activity;
      continue;
    }
    const below = cut(activity.children, localId);
    if (below.removed) removed = below.removed;
    rest.push({ ...activity, children: below.rest });
  }

  return { rest, removed };
}

/** Rebuild a tree with an activity inserted after a sibling (or at the end). */
function insertAfter(
  activities: DiscoveryActivity[],
  afterLocalId: string | null,
  inserted: DiscoveryActivity
): DiscoveryActivity[] {
  if (afterLocalId === null) return [...activities, inserted];

  const result: DiscoveryActivity[] = [];
  let placed = false;
  for (const activity of activities) {
    const children = insertAfter(activity.children, afterLocalId, inserted);
    if (children !== activity.children) placed = true;
    result.push(children === activity.children ? activity : { ...activity, children });
    if (activity.local_id === afterLocalId) {
      result.push(inserted);
      placed = true;
    }
  }
  return placed ? result : activities;
}

function siblingsOf(
  activities: DiscoveryActivity[],
  localId: string
): DiscoveryActivity[] | null {
  if (activities.some((a) => a.local_id === localId)) return activities;
  for (const activity of activities) {
    const found = siblingsOf(activity.children, localId);
    if (found) return found;
  }
  return null;
}

/** The activity one level up, or null when the activity is already a root. */
function parentOf(
  activities: DiscoveryActivity[],
  localId: string
): DiscoveryActivity | null {
  for (const activity of activities) {
    if (activity.children.some((c) => c.local_id === localId)) return activity;
    const found = parentOf(activity.children, localId);
    if (found) return found;
  }
  return null;
}

// -------------------------------------------------------------- milestones

export function addMilestone(outline: Outline, afterLocalId?: string): {
  outline: Outline;
  milestone: DiscoveryMilestone;
} {
  const milestone = newMilestone();
  const index = outline.milestones.findIndex((m) => m.local_id === afterLocalId);
  const milestones = [...outline.milestones];
  milestones.splice(index < 0 ? milestones.length : index + 1, 0, milestone);
  return { outline: { ...outline, milestones }, milestone };
}

/**
 * A phase straight after another, with a step waiting in it: the process map
 * draws steps, so one with none would not show there.
 */
export function insertPhase(
  outline: Outline,
  afterLocalId: string
): { outline: Outline; milestone: DiscoveryMilestone } {
  const added = addMilestone(outline, afterLocalId);
  const { local_id } = added.milestone;
  return { ...added, outline: appendActivity(added.outline, local_id).outline };
}

export function renameMilestone(
  outline: Outline,
  localId: string,
  name: string
): Outline {
  return {
    ...outline,
    milestones: outline.milestones.map((m) =>
      m.local_id === localId ? { ...m, name } : m
    ),
  };
}

/**
 * Remove a milestone. Its activities move to unassigned rather than going with
 * it — losing the work because the stage it sat in was deleted would be a
 * surprising amount of damage for one gesture.
 */
export function removeMilestone(outline: Outline, localId: string): Outline {
  const doomed = outline.milestones.find((m) => m.local_id === localId);
  if (!doomed) return outline;

  return {
    milestones: outline.milestones.filter((m) => m.local_id !== localId),
    unassigned: [...outline.unassigned, ...doomed.activities],
  };
}

export function moveMilestone(
  outline: Outline,
  localId: string,
  toIndex: number
): Outline {
  const from = outline.milestones.findIndex((m) => m.local_id === localId);
  if (from < 0) return outline;

  const milestones = [...outline.milestones];
  const [moved] = milestones.splice(from, 1);
  milestones.splice(Math.max(0, Math.min(toIndex, milestones.length)), 0, moved);
  return { ...outline, milestones };
}

// -------------------------------------------------------------- activities

/** Add the first activity of a milestone, for Tab out of its header. */
export function addFirstActivity(
  outline: Outline,
  group: string
): { outline: Outline; activity: DiscoveryActivity } {
  const activity = newActivity();
  return {
    outline: withActivitiesIn(outline, group, [
      activity,
      ...activitiesIn(outline, group),
    ]),
    activity,
  };
}

/** Add a sibling directly after an activity — what Enter does. */
export function addSibling(
  outline: Outline,
  localId: string
): { outline: Outline; activity: DiscoveryActivity } {
  const group = groupOf(outline, localId);
  const activity = newActivity();
  if (!group) return { outline, activity };

  return {
    outline: withActivitiesIn(
      outline,
      group,
      insertAfter(activitiesIn(outline, group), localId, activity)
    ),
    activity,
  };
}

/**
 * Add a step for when an activity goes wrong, directly after it.
 *
 * `rejoins` closes the new path by saying where it goes, which keeps it apart
 * from an exception path that is already there.
 */
export function addException(
  outline: Outline,
  localId: string,
  rejoins: string | null
): { outline: Outline; activity: DiscoveryActivity } {
  const added = addSibling(outline, localId);
  const data = { exception: true, ...(rejoins ? { then_to: rejoins } : {}) };
  return {
    outline: patchActivity(added.outline, added.activity.local_id, () => ({ data })),
    activity: { ...added.activity, data },
  };
}

/**
 * Add a step after an activity, on the path that one is on.
 *
 * After an exception it is the next step of that path, and takes over where the
 * path goes.
 */
export function addOnPath(
  outline: Outline,
  localId: string
): { outline: Outline; activity: DiscoveryActivity } {
  const { exception, then_to } = findActivity(outline, localId)?.data ?? {};
  if (exception !== true) return addSibling(outline, localId);

  const added = addException(
    outline,
    localId,
    typeof then_to === 'string' ? then_to : null
  );
  return {
    ...added,
    outline: patchActivity(added.outline, localId, ({ data }) => ({
      data: { ...data, then_to: undefined },
    })),
  };
}

/**
 * Say who does an activity.
 *
 * Captured here rather than only on the diagram: it is known during the
 * interview, and Create Diagram reads it to derive the lanes. Setting it
 * afterwards would mean every first generation produced one Unassigned lane.
 */
export function setParticipant(
  outline: Outline,
  localId: string,
  participant: string
): Outline {
  const group = groupOf(outline, localId);
  if (!group) return outline;

  return withActivitiesIn(
    outline,
    group,
    mapTree(activitiesIn(outline, group), localId, (activity) => ({
      ...activity,
      participant,
    }))
  );
}

/** Every participant named anywhere in the outline, for the type-ahead. */
export function participantsInUse(outline: Outline): string[] {
  const names = new Set<string>();
  for (const activity of allActivities(outline)) {
    const name = (activity.participant ?? '').trim();
    if (name) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

export function renameActivity(
  outline: Outline,
  localId: string,
  label: string
): Outline {
  const group = groupOf(outline, localId);
  if (!group) return outline;

  return withActivitiesIn(
    outline,
    group,
    mapTree(activitiesIn(outline, group), localId, (activity) => ({ ...activity, label }))
  );
}

/** Change any of an activity's own answers, leaving its place alone. */
export function patchActivity(
  outline: Outline,
  localId: string,
  change: (activity: DiscoveryActivity) => Partial<DiscoveryActivity>
): Outline {
  const group = groupOf(outline, localId);
  if (!group) return outline;

  return withActivitiesIn(
    outline,
    group,
    mapTree(activitiesIn(outline, group), localId, (activity) => ({
      ...activity,
      ...change(activity),
    }))
  );
}

/** Add an activity at the end of a group. */
export function appendActivity(
  outline: Outline,
  group: string
): { outline: Outline; activity: DiscoveryActivity } {
  const activity = newActivity();
  return {
    outline: withActivitiesIn(outline, group, [
      ...activitiesIn(outline, group),
      activity,
    ]),
    activity,
  };
}

/**
 * Move an activity one place up or down among its siblings.
 *
 * Past the end of its phase it goes into the next one along, which is how a
 * step captured in the wrong phase gets to the right one from the keyboard.
 */
export function stepActivity(outline: Outline, localId: string, by: -1 | 1): Outline {
  const group = groupOf(outline, localId);
  if (!group) return outline;

  const roots = activitiesIn(outline, group);
  const siblings = siblingsOf(roots, localId) ?? [];
  const neighbour = siblings[siblings.findIndex((a) => a.local_id === localId) + by];
  if (neighbour) {
    const [mover, after] =
      by === 1 ? [localId, neighbour.local_id] : [neighbour.local_id, localId];
    return moveActivity(outline, mover, group, after);
  }

  const isRoot = siblings === roots;
  const nextGroup = neighbouringGroup(outline, group, by);
  if (!isRoot || !nextGroup) return outline;

  const { rest, removed } = cut(roots, localId);
  if (!removed) return outline;
  const lifted = withActivitiesIn(outline, group, rest);
  const there = activitiesIn(lifted, nextGroup);
  return withActivitiesIn(
    lifted,
    nextGroup,
    by === 1 ? [removed, ...there] : [...there, removed]
  );
}

function neighbouringGroup(
  outline: Outline,
  group: string,
  by: -1 | 1
): string | undefined {
  const groups = outline.milestones.map((m) => m.local_id);
  if (outline.unassigned.length > 0) groups.push(UNASSIGNED);
  return groups[groups.indexOf(group) + by];
}

/** Remove an activity and everything under it — what Shift+Delete does. */
export function removeActivity(outline: Outline, localId: string): Outline {
  const group = groupOf(outline, localId);
  if (!group) return outline;

  return withActivitiesIn(outline, group, cut(activitiesIn(outline, group), localId).rest);
}

/**
 * Make an activity a child of the one above it — what Tab does.
 *
 * A no-op for the first activity in its group: there is nothing above it to
 * become a step of, and silently moving it somewhere else would be worse than
 * doing nothing.
 */
export function indentActivity(outline: Outline, localId: string): Outline {
  const group = groupOf(outline, localId);
  if (!group) return outline;

  const roots = activitiesIn(outline, group);
  const siblings = siblingsOf(roots, localId);
  if (!siblings) return outline;

  const index = siblings.findIndex((a) => a.local_id === localId);
  if (index <= 0) return outline;

  const newParent = siblings[index - 1];
  const { rest, removed } = cut(roots, localId);
  if (!removed) return outline;

  return withActivitiesIn(
    outline,
    group,
    mapTree(rest, newParent.local_id, (parent) => ({
      ...parent,
      children: [...parent.children, removed],
    }))
  );
}

/**
 * Promote an activity to sit after its parent — what Shift+Tab does.
 *
 * Its own children come with it: they are steps of *it*, not of its parent.
 */
export function outdentActivity(outline: Outline, localId: string): Outline {
  const group = groupOf(outline, localId);
  if (!group) return outline;

  const roots = activitiesIn(outline, group);
  const parent = parentOf(roots, localId);
  if (!parent) return outline;

  const { rest, removed } = cut(roots, localId);
  if (!removed) return outline;

  return withActivitiesIn(outline, group, insertAfter(rest, parent.local_id, removed));
}

/** Move an activity to another group, or to a new place in its own. */
export function moveActivity(
  outline: Outline,
  localId: string,
  toGroup: string,
  afterLocalId: string | null
): Outline {
  // Dropping something into its own subtree would detach both from the
  // outline entirely — the branch would have no root.
  if (afterLocalId && flatten([findActivity(outline, localId)!]).some(
    (a) => a.local_id === afterLocalId
  )) {
    return outline;
  }

  const fromGroup = groupOf(outline, localId);
  if (!fromGroup) return outline;

  const { rest, removed } = cut(activitiesIn(outline, fromGroup), localId);
  if (!removed) return outline;

  const lifted = withActivitiesIn(outline, fromGroup, rest);
  return withActivitiesIn(
    lifted,
    toGroup,
    insertAfter(activitiesIn(lifted, toGroup), afterLocalId, removed)
  );
}

/** Rebuild a tree with an activity put just before another. */
function insertBefore(
  activities: DiscoveryActivity[],
  beforeLocalId: string,
  inserted: DiscoveryActivity
): DiscoveryActivity[] {
  return activities.flatMap((activity) => {
    const kept = {
      ...activity,
      children: insertBefore(activity.children, beforeLocalId, inserted),
    };
    return activity.local_id === beforeLocalId ? [inserted, kept] : [kept];
  });
}

/** Put an activity, with what is inside it, before another or last in a group. */
export function dropActivity(
  outline: Outline,
  localId: string,
  toGroup: string,
  beforeLocalId: string | null
): Outline {
  if (beforeLocalId === null) {
    const last = activitiesIn(outline, toGroup).at(-1);
    if (last?.local_id === localId) return outline;
    return moveActivity(outline, localId, toGroup, null);
  }

  const moving = findActivity(outline, localId);
  // Nowhere to go: before itself, or before a step inside it.
  if (!moving || flatten([moving]).some((a) => a.local_id === beforeLocalId)) {
    return outline;
  }
  const siblings = siblingsOf(activitiesIn(outline, toGroup), beforeLocalId);
  if (!siblings) return outline;
  const at = siblings.findIndex((a) => a.local_id === beforeLocalId);
  if (siblings[at - 1]?.local_id === localId) return outline;

  const lifted = removeActivity(outline, localId);
  return withActivitiesIn(
    lifted,
    toGroup,
    insertBefore(activitiesIn(lifted, toGroup), beforeLocalId, moving)
  );
}

/** Move one lane before another, or to the bottom. Lanes are named by role. */
export function moveLane(
  outline: Outline,
  lanes: string[],
  lane: string,
  before: string | null
): Outline {
  if (lane === before) return outline;
  const order = lanes.filter((name) => name !== lane);
  order.splice(before === null ? order.length : order.indexOf(before), 0, lane);
  if (order.join('\n') === lanes.join('\n')) return outline;
  // At the bottom is where the lane with no role goes anyway, and leaving it
  // unsaid keeps it below roles that are named later.
  if (order.at(-1) === '') order.pop();
  return { ...outline, laneOrder: order };
}

// ------------------------------------------------------------- conversions

/**
 * Turn an activity into a milestone, its children becoming its activities.
 *
 * Dragging a step up into the milestone row says "this is a stage, not a task"
 * — and the things that were steps of it are what happens during that stage.
 */
export function activityToMilestone(
  outline: Outline,
  localId: string,
  atIndex?: number
): Outline {
  const group = groupOf(outline, localId);
  if (!group) return outline;

  const { rest, removed } = cut(activitiesIn(outline, group), localId);
  if (!removed) return outline;

  const lifted = withActivitiesIn(outline, group, rest);
  const milestone: DiscoveryMilestone = {
    local_id: newLocalId('m'),
    name: removed.label,
    activities: removed.children,
  };
  const milestones = [...lifted.milestones];
  milestones.splice(atIndex ?? milestones.length, 0, milestone);
  return { ...lifted, milestones };
}

/**
 * Turn a milestone into an activity of another milestone — the reverse.
 *
 * Its activities become that activity's children, so the shape survives the
 * round trip even though the level changed.
 */
export function milestoneToActivity(
  outline: Outline,
  milestoneLocalId: string,
  toGroup: string,
  afterLocalId: string | null = null
): Outline {
  const milestone = outline.milestones.find((m) => m.local_id === milestoneLocalId);
  if (!milestone || milestone.local_id === toGroup) return outline;

  const activity: DiscoveryActivity = {
    local_id: newLocalId('a'),
    label: milestone.name,
    children: milestone.activities,
  };
  const without: Outline = {
    ...outline,
    milestones: outline.milestones.filter((m) => m.local_id !== milestoneLocalId),
  };

  return withActivitiesIn(
    without,
    toGroup,
    insertAfter(activitiesIn(without, toGroup), afterLocalId, activity)
  );
}

// -------------------------------------------------------- copy and insert

/**
 * A detached copy of an activity and everything under it.
 *
 * Fresh local ids throughout and no `id`, so pasting creates new activities
 * rather than moving the originals. Descriptions and data come along — a copy
 * that lost them would be a copy of the label only.
 */
export function copyActivity(activity: DiscoveryActivity): DiscoveryActivity {
  return {
    ...activity,
    id: null,
    local_id: newLocalId('a'),
    children: activity.children.map(copyActivity),
  };
}

/** Paste a copied activity after another one, or at the end of a group. */
export function insertActivity(
  outline: Outline,
  copied: DiscoveryActivity,
  group: string,
  afterLocalId: string | null
): { outline: Outline; activity: DiscoveryActivity } {
  // Copied again on insert, so pasting twice yields two activities rather than
  // the same one in two places.
  const activity = copyActivity(copied);
  return {
    outline: withActivitiesIn(
      outline,
      group,
      insertAfter(activitiesIn(outline, group), afterLocalId, activity)
    ),
    activity,
  };
}

// --------------------------------------------------------- server results

/**
 * Record the ids the server assigned, leaving everything else alone.
 *
 * Adopting the server's whole answer would be simpler, but it would also undo
 * any keystroke that arrived while the save was in flight. Matching on
 * `local_id` touches only what actually changed.
 */
export function applyIds(
  outline: Outline,
  milestoneIds: Record<string, string>,
  activityIds: Record<string, string>
): Outline {
  const stamp = (activity: DiscoveryActivity): DiscoveryActivity => ({
    ...activity,
    id: activityIds[activity.local_id] ?? activity.id ?? null,
    children: activity.children.map(stamp),
  });

  return {
    ...outline,
    milestones: outline.milestones.map((milestone) => ({
      ...milestone,
      id: milestoneIds[milestone.local_id] ?? milestone.id ?? null,
      activities: milestone.activities.map(stamp),
    })),
    unassigned: outline.unassigned.map(stamp),
  };
}

/**
 * Give server-loaded rows the local ids the editor addresses them by.
 *
 * The persisted id is reused as the handle: it is already unique and stable,
 * and reusing it means a reload does not renumber everything on screen.
 */
export function withLocalIds(
  milestones: DiscoveryMilestone[],
  unassigned: DiscoveryActivity[]
): Outline {
  const adopt = (activity: DiscoveryActivity): DiscoveryActivity => ({
    ...activity,
    local_id: activity.local_id || activity.id || newLocalId('a'),
    children: (activity.children ?? []).map(adopt),
  });

  return {
    milestones: milestones.map((milestone) => ({
      ...milestone,
      local_id: milestone.local_id || milestone.id || newLocalId('m'),
      activities: (milestone.activities ?? []).map(adopt),
    })),
    unassigned: (unassigned ?? []).map(adopt),
  };
}
