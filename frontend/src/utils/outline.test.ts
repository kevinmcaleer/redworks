import { describe, it, expect } from 'vitest';
import {
  activityToMilestone,
  addFirstActivity,
  addMilestone,
  addOnPath,
  addSibling,
  allActivities,
  applyIds,
  copyActivity,
  EMPTY_OUTLINE,
  findActivity,
  groupOf,
  indentActivity,
  insertActivity,
  milestoneToActivity,
  moveActivity,
  moveMilestone,
  newActivity,
  newMilestone,
  outdentActivity,
  participantsInUse,
  removeActivity,
  removeMilestone,
  renameActivity,
  renameMilestone,
  setParticipant,
  UNASSIGNED,
  withLocalIds,
  type Outline,
} from './outline';
import type { DiscoveryActivity, DiscoveryMilestone } from '../services/api';

/** A readable shorthand for building fixtures: 'A' or 'A>B' for a child. */
function tree(...labels: string[]): DiscoveryActivity[] {
  return labels.map((spec) => {
    const [head, ...rest] = spec.split('>');
    const activity = newActivity(head);
    activity.local_id = head;
    if (rest.length) activity.children = tree(rest.join('>'));
    return activity;
  });
}

function stage(name: string, ...labels: string[]): DiscoveryMilestone {
  const milestone = newMilestone(name);
  milestone.local_id = name;
  milestone.activities = tree(...labels);
  return milestone;
}

function outlineOf(milestones: DiscoveryMilestone[], unassigned: DiscoveryActivity[] = []): Outline {
  return { milestones, unassigned };
}

/** Renders an outline as indented text, so a whole shape fits in one assertion. */
function shape(outline: Outline): string[] {
  const lines: string[] = [];
  const walk = (activities: DiscoveryActivity[], depth: number) => {
    for (const activity of activities) {
      lines.push(`${'  '.repeat(depth)}${activity.label}`);
      walk(activity.children, depth + 1);
    }
  };
  for (const milestone of outline.milestones) {
    lines.push(`# ${milestone.name}`);
    walk(milestone.activities, 1);
  }
  if (outline.unassigned.length) {
    lines.push('# (unassigned)');
    walk(outline.unassigned, 1);
  }
  return lines;
}

describe('adding along a path', () => {
  const fix = {
    ...newActivity('Fix'),
    local_id: 'fix',
    data: { exception: true, then_to: 'end' },
  };
  const outline = { milestones: [], unassigned: [fix] };

  it('carries an exception path on, and where it goes with it', () => {
    const { unassigned } = addOnPath(outline, 'fix').outline;

    expect(unassigned.map((step) => step.data)).toEqual([
      { exception: true, then_to: undefined },
      { exception: true, then_to: 'end' },
    ]);
  });

  it('adds an ordinary step after an ordinary one', () => {
    const plain = { milestones: [], unassigned: [{ ...fix, data: {} }] };

    expect(addOnPath(plain, 'fix').activity.data).toBeUndefined();
  });
});

describe('milestones', () => {
  it('adds one after the named milestone', () => {
    const outline = outlineOf([stage('One'), stage('Two')]);

    const { outline: next, milestone } = addMilestone(outline, 'One');

    expect(next.milestones.map((m) => m.local_id)).toEqual(['One', milestone.local_id, 'Two']);
  });

  it('appends when no milestone is named', () => {
    const { outline } = addMilestone(EMPTY_OUTLINE);

    expect(outline.milestones).toHaveLength(1);
  });

  it('renames one', () => {
    const outline = renameMilestone(outlineOf([stage('One')]), 'One', 'Renamed');

    expect(outline.milestones[0].name).toBe('Renamed');
  });

  it('keeps a deleted milestone’s activities as unassigned', () => {
    /** Losing the work because its stage was deleted would be a lot of damage. */
    const outline = removeMilestone(outlineOf([stage('One', 'A', 'B')]), 'One');

    expect(outline.milestones).toHaveLength(0);
    expect(outline.unassigned.map((a) => a.label)).toEqual(['A', 'B']);
  });

  it('reorders them', () => {
    const outline = moveMilestone(outlineOf([stage('One'), stage('Two'), stage('Three')]), 'Three', 0);

    expect(outline.milestones.map((m) => m.name)).toEqual(['Three', 'One', 'Two']);
  });

  it('ignores a reorder of something that is not there', () => {
    const outline = outlineOf([stage('One')]);

    expect(moveMilestone(outline, 'nope', 0)).toBe(outline);
  });
});

describe('capturing activities', () => {
  it('adds a sibling directly after the current one — what Enter does', () => {
    const outline = outlineOf([stage('M', 'A', 'B')]);

    const { outline: next, activity } = addSibling(outline, 'A');

    expect(next.milestones[0].activities.map((a) => a.local_id)).toEqual([
      'A',
      activity.local_id,
      'B',
    ]);
  });

  it('adds a sibling inside a nested level', () => {
    const outline = outlineOf([stage('M', 'A>Child')]);

    const { outline: next, activity } = addSibling(outline, 'Child');

    expect(next.milestones[0].activities[0].children.map((a) => a.local_id)).toEqual([
      'Child',
      activity.local_id,
    ]);
  });

  it('adds the first activity of a milestone — what Tab out of the header does', () => {
    const { outline } = addFirstActivity(outlineOf([stage('M')]), 'M');

    expect(outline.milestones[0].activities).toHaveLength(1);
  });

  it('renames one', () => {
    const outline = renameActivity(outlineOf([stage('M', 'A>Child')]), 'Child', 'Renamed');

    expect(outline.milestones[0].activities[0].children[0].label).toBe('Renamed');
  });

  it('removes one along with everything under it', () => {
    const outline = removeActivity(outlineOf([stage('M', 'A>Child', 'B')]), 'A');

    expect(shape(outline)).toEqual(['# M', '  B']);
  });
});

describe('indenting', () => {
  it('makes an activity a child of the one above — what Tab does', () => {
    const outline = indentActivity(outlineOf([stage('M', 'A', 'B')]), 'B');

    expect(shape(outline)).toEqual(['# M', '  A', '    B']);
  });

  it('does nothing to the first activity, which has nothing to nest under', () => {
    const outline = outlineOf([stage('M', 'A', 'B')]);

    expect(shape(indentActivity(outline, 'A'))).toEqual(shape(outline));
  });

  it('takes an activity’s own children with it', () => {
    const outline = indentActivity(outlineOf([stage('M', 'A', 'B>Grand')]), 'B');

    expect(shape(outline)).toEqual(['# M', '  A', '    B', '      Grand']);
  });

  it('promotes an activity to sit after its parent — what Shift+Tab does', () => {
    const outline = outdentActivity(outlineOf([stage('M', 'A>Child', 'C')]), 'Child');

    expect(shape(outline)).toEqual(['# M', '  A', '  Child', '  C']);
  });

  it('does nothing when there is no parent to be promoted past', () => {
    const outline = outlineOf([stage('M', 'A')]);

    expect(outdentActivity(outline, 'A')).toBe(outline);
  });

  it('round-trips: indent then outdent restores the shape', () => {
    const before = outlineOf([stage('M', 'A', 'B')]);

    const after = outdentActivity(indentActivity(before, 'B'), 'B');

    expect(shape(after)).toEqual(shape(before));
  });
});

describe('moving between milestones', () => {
  it('moves an activity to another milestone', () => {
    const outline = moveActivity(
      outlineOf([stage('One', 'A'), stage('Two', 'B')]),
      'A',
      'Two',
      'B'
    );

    expect(shape(outline)).toEqual(['# One', '# Two', '  B', '  A']);
  });

  it('moves an activity to the unassigned group', () => {
    const outline = moveActivity(outlineOf([stage('One', 'A')]), 'A', UNASSIGNED, null);

    expect(shape(outline)).toEqual(['# One', '# (unassigned)', '  A']);
  });

  it('takes children along', () => {
    const outline = moveActivity(
      outlineOf([stage('One', 'A>Child'), stage('Two')]),
      'A',
      'Two',
      null
    );

    expect(shape(outline)).toEqual(['# One', '# Two', '  A', '    Child']);
  });

  it('refuses to drop an activity inside its own subtree', () => {
    /** The branch would end up with no root, detaching it from the outline. */
    const outline = outlineOf([stage('M', 'A>Child')]);

    expect(moveActivity(outline, 'A', 'M', 'Child')).toBe(outline);
  });
});

describe('conversions', () => {
  it('turns an activity into a milestone, its children becoming its activities', () => {
    const outline = activityToMilestone(outlineOf([stage('M', 'A>Child')]), 'A', 1);

    expect(shape(outline)).toEqual(['# M', '# A', '  Child']);
  });

  it('turns a milestone into an activity of another one', () => {
    const outline = milestoneToActivity(
      outlineOf([stage('One', 'A'), stage('Two', 'B')]),
      'Two',
      'One',
      'A'
    );

    expect(shape(outline)).toEqual(['# One', '  A', '  Two', '    B']);
  });

  it('refuses to move a milestone into itself', () => {
    const outline = outlineOf([stage('One')]);

    expect(milestoneToActivity(outline, 'One', 'One')).toBe(outline);
  });

  it('round-trips: an activity promoted and demoted keeps its shape', () => {
    const before = outlineOf([stage('M', 'A>Child')]);

    const promoted = activityToMilestone(before, 'A', 1);
    const back = milestoneToActivity(promoted, promoted.milestones[1].local_id, 'M', null);

    expect(shape(back)).toEqual(shape(before));
  });
});

describe('copy and insert', () => {
  it('copies an activity with its children and its data', () => {
    const source = newActivity('Original');
    source.id = 'server-id';
    source.description = 'why it matters';
    source.data = { cost: 3 };
    source.children = tree('Child');

    const copy = copyActivity(source);

    expect(copy.label).toBe('Original');
    expect(copy.description).toBe('why it matters');
    expect(copy.data).toEqual({ cost: 3 });
    expect(copy.children[0].label).toBe('Child');
  });

  it('gives the copy fresh handles and no server id, so pasting creates', () => {
    const source = newActivity('Original');
    source.id = 'server-id';
    source.children = tree('Child');

    const copy = copyActivity(source);

    expect(copy.id).toBeNull();
    expect(copy.local_id).not.toBe(source.local_id);
    expect(copy.children[0].local_id).not.toBe(source.children[0].local_id);
  });

  it('inserts a copy after the named activity', () => {
    const outline = outlineOf([stage('M', 'A', 'B')]);
    const copied = copyActivity(findActivity(outline, 'A')!);

    const { outline: next } = insertActivity(outline, copied, 'M', 'A');

    expect(shape(next)).toEqual(['# M', '  A', '  A', '  B']);
  });

  it('pasting twice yields two activities, not one in two places', () => {
    const outline = outlineOf([stage('M', 'A')]);
    const copied = copyActivity(findActivity(outline, 'A')!);

    const first = insertActivity(outline, copied, 'M', 'A');
    const second = insertActivity(first.outline, copied, 'M', 'A');

    const ids = allActivities(second.outline).map((a) => a.local_id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('server results', () => {
  it('records assigned ids without disturbing anything else', () => {
    /**
     * Adopting the server's whole answer would undo a keystroke that arrived
     * mid-save, so only the ids are taken.
     */
    const outline = outlineOf([stage('M', 'A')]);

    const stamped = applyIds(outline, { M: 'milestone-uuid' }, { A: 'activity-uuid' });

    expect(stamped.milestones[0].id).toBe('milestone-uuid');
    expect(stamped.milestones[0].activities[0].id).toBe('activity-uuid');
    expect(stamped.milestones[0].activities[0].label).toBe('A');
  });

  it('stamps ids onto nested children too', () => {
    const outline = outlineOf([stage('M', 'A>Child')]);

    const stamped = applyIds(outline, {}, { Child: 'child-uuid' });

    expect(stamped.milestones[0].activities[0].children[0].id).toBe('child-uuid');
  });

  it('leaves an id alone when the save did not mention it', () => {
    const outline = outlineOf([stage('M', 'A')]);
    outline.milestones[0].activities[0].id = 'already-known';

    const stamped = applyIds(outline, {}, {});

    expect(stamped.milestones[0].activities[0].id).toBe('already-known');
  });

  it('reuses persisted ids as handles when loading, so a reload renumbers nothing', () => {
    const loaded = withLocalIds(
      [
        {
          id: 'm-uuid',
          local_id: '',
          name: 'Capture',
          activities: [{ id: 'a-uuid', local_id: '', label: 'A', children: [] }],
        },
      ],
      []
    );

    expect(loaded.milestones[0].local_id).toBe('m-uuid');
    expect(loaded.milestones[0].activities[0].local_id).toBe('a-uuid');
  });

  it('copes with a server payload that omits the child arrays', () => {
    const loaded = withLocalIds(
      [{ id: 'm', local_id: '', name: 'M' } as DiscoveryMilestone],
      []
    );

    expect(loaded.milestones[0].activities).toEqual([]);
  });
});

describe('locating activities', () => {
  it('reports which group an activity is in', () => {
    const outline = outlineOf([stage('M', 'A>Child')], tree('Loose'));

    expect(groupOf(outline, 'Child')).toBe('M');
    expect(groupOf(outline, 'Loose')).toBe(UNASSIGNED);
    expect(groupOf(outline, 'nope')).toBeUndefined();
  });

  it('lists every activity, parents before children', () => {
    const outline = outlineOf([stage('M', 'A>Child', 'B')]);

    expect(allActivities(outline).map((a) => a.label)).toEqual(['A', 'Child', 'B']);
  });
});

describe('who does the work', () => {
  it('records a participant on an activity', () => {
    const outline = setParticipant(outlineOf([stage('M', 'A')]), 'A', 'Sales');

    expect(outline.milestones[0].activities[0].participant).toBe('Sales');
  });

  it('records one on a nested step too', () => {
    const outline = setParticipant(outlineOf([stage('M', 'A>Child')]), 'Child', 'Ops');

    expect(outline.milestones[0].activities[0].children[0].participant).toBe('Ops');
  });

  it('lists the participants in use for the type-ahead', () => {
    let outline = outlineOf([stage('M', 'A', 'B')], tree('Loose'));
    outline = setParticipant(outline, 'A', 'Sales');
    outline = setParticipant(outline, 'B', 'Ops');
    outline = setParticipant(outline, 'Loose', 'Sales');

    expect(participantsInUse(outline)).toEqual(['Ops', 'Sales']);
  });

  it('ignores blanks and whitespace in that list', () => {
    const outline = setParticipant(outlineOf([stage('M', 'A')]), 'A', '   ');

    expect(participantsInUse(outline)).toEqual([]);
  });

  it('leaves an outline alone when the activity is not in it', () => {
    const outline = outlineOf([stage('M', 'A')]);

    expect(setParticipant(outline, 'nope', 'Sales')).toBe(outline);
  });
});
