/**
 * The outline's refusals.
 *
 * Almost every edit here is written to do nothing rather than half-do
 * something — an unknown id, an activity with nothing above it to indent
 * under, a root with no parent to outdent to. The happy paths are covered in
 * outline.test.ts; this file is about the guards, because a guard that stops
 * holding turns a keystroke into lost work.
 */
import { describe, it, expect } from 'vitest';
import type { DiscoveryActivity, DiscoveryMilestone } from '../services/api';
import {
  UNASSIGNED,
  activityToMilestone,
  addSibling,
  indentActivity,
  milestoneToActivity,
  moveActivity,
  outdentActivity,
  removeActivity,
  removeMilestone,
  renameActivity,
  withLocalIds,
  type Outline,
} from './outline';

function activity(
  local_id: string,
  label: string,
  children: DiscoveryActivity[] = []
): DiscoveryActivity {
  return { local_id, label, children } as DiscoveryActivity;
}

function milestone(
  local_id: string,
  name: string,
  activities: DiscoveryActivity[] = []
): DiscoveryMilestone {
  return { local_id, name, activities } as DiscoveryMilestone;
}

/**
 *  m1  ── a1 ── a1a ── a1a1
 *      └─ a2
 *  unassigned ── u1
 */
function outline(): Outline {
  return {
    milestones: [
      milestone('m1', 'Ordering', [
        activity('a1', 'Take the call', [
          activity('a1a', 'Log it', [activity('a1a1', 'Deeply nested')]),
        ]),
        activity('a2', 'Pack it'),
      ]),
    ],
    unassigned: [activity('u1', 'Stray')],
  };
}

describe('an id that is not in the outline', () => {
  it('leaves a rename alone', () => {
    const before = outline();

    expect(renameActivity(before, 'nope', 'New name')).toBe(before);
  });

  it('leaves a removal alone', () => {
    const before = outline();

    expect(removeActivity(before, 'nope')).toBe(before);
  });

  it('leaves an indent alone', () => {
    const before = outline();

    expect(indentActivity(before, 'nope')).toBe(before);
  });

  it('leaves an outdent alone', () => {
    const before = outline();

    expect(outdentActivity(before, 'nope')).toBe(before);
  });

  it('leaves a move alone', () => {
    const before = outline();

    expect(moveActivity(before, 'nope', UNASSIGNED, null)).toBe(before);
  });

  it('leaves a promotion to milestone alone', () => {
    const before = outline();

    expect(activityToMilestone(before, 'nope')).toBe(before);
  });

  it('leaves a milestone removal alone', () => {
    const before = outline();

    expect(removeMilestone(before, 'nope')).toBe(before);
  });

  it('leaves a milestone demotion alone', () => {
    const before = outline();

    expect(milestoneToActivity(before, 'nope', UNASSIGNED)).toBe(before);
  });

  it('still hands back a fresh activity when a sibling cannot be placed', () => {
    const before = outline();

    const { outline: after, activity: made } = addSibling(before, 'nope');

    expect(after).toBe(before);
    // The caller focuses whatever comes back, so it must not be undefined.
    expect(made.local_id).toBeTruthy();
  });
});

describe('indenting what has nothing above it', () => {
  it('refuses for the first activity in a milestone', () => {
    const before = outline();

    expect(indentActivity(before, 'a1')).toBe(before);
  });

  it('refuses for the first child of an activity', () => {
    const before = outline();

    expect(indentActivity(before, 'a1a')).toBe(before);
  });

  it('refuses for the only unassigned activity', () => {
    const before = outline();

    expect(indentActivity(before, 'u1')).toBe(before);
  });
});

describe('outdenting what has no parent', () => {
  it('refuses for an activity already at the top level', () => {
    const before = outline();

    expect(outdentActivity(before, 'a1')).toBe(before);
  });

  it('promotes a deeply nested activity to sit after its parent', () => {
    // Reaching a1a1 means walking past two levels, which is the recursive
    // half of the parent search.
    const after = outdentActivity(outline(), 'a1a1');

    const roots = after.milestones[0].activities;
    const logIt = roots[0].children.find((child) => child.local_id === 'a1a')!;
    expect(logIt.children).toEqual([]);
    expect(roots[0].children.map((child) => child.local_id)).toEqual(['a1a', 'a1a1']);
  });
});

describe('moving into its own subtree', () => {
  it('refuses, rather than detaching the branch from the outline', () => {
    const before = outline();

    expect(moveActivity(before, 'a1', 'm1', 'a1a')).toBe(before);
  });

  it('refuses even for a grandchild', () => {
    const before = outline();

    expect(moveActivity(before, 'a1', 'm1', 'a1a1')).toBe(before);
  });
});

describe('promoting an activity to a milestone', () => {
  it('appends it when no position is given', () => {
    const after = activityToMilestone(outline(), 'a2');

    expect(after.milestones.map((m) => m.name)).toEqual(['Ordering', 'Pack it']);
  });

  it('inserts it at the position given', () => {
    const after = activityToMilestone(outline(), 'a2', 0);

    expect(after.milestones.map((m) => m.name)).toEqual(['Pack it', 'Ordering']);
  });

  it('carries its children up as the new milestone’s activities', () => {
    const after = activityToMilestone(outline(), 'a1');

    const made = after.milestones.find((m) => m.name === 'Take the call')!;
    expect(made.activities.map((a) => a.local_id)).toEqual(['a1a']);
  });
});

describe('demoting a milestone into itself', () => {
  it('refuses, since it cannot become its own child', () => {
    const before = outline();

    expect(milestoneToActivity(before, 'm1', 'm1')).toBe(before);
  });
});

describe('adopting ids from the server', () => {
  it('keeps a local_id that is already there', () => {
    const result = withLocalIds([milestone('m1', 'Ordering', [activity('a1', 'x')])], []);

    expect(result.milestones[0].local_id).toBe('m1');
    expect(result.milestones[0].activities[0].local_id).toBe('a1');
  });

  it('falls back to the server id when there is no local one', () => {
    const result = withLocalIds(
      [
        {
          id: 'server-m',
          local_id: '',
          name: 'Ordering',
          activities: [{ id: 'server-a', local_id: '', label: 'x', children: [] }],
        } as DiscoveryMilestone,
      ],
      []
    );

    expect(result.milestones[0].local_id).toBe('server-m');
    expect(result.milestones[0].activities[0].local_id).toBe('server-a');
  });

  it('invents one when the server sent neither', () => {
    const result = withLocalIds(
      [{ local_id: '', name: 'Ordering', activities: [] } as unknown as DiscoveryMilestone],
      [{ local_id: '', label: 'x', children: [] } as DiscoveryActivity]
    );

    expect(result.milestones[0].local_id).toBeTruthy();
    expect(result.unassigned[0].local_id).toBeTruthy();
  });

  it('copes with children and activities the server omitted entirely', () => {
    const result = withLocalIds(
      [{ local_id: 'm1', name: 'Ordering' } as DiscoveryMilestone],
      undefined as unknown as DiscoveryActivity[]
    );

    expect(result.milestones[0].activities).toEqual([]);
    expect(result.unassigned).toEqual([]);
  });

  it('adopts ids all the way down a nested activity', () => {
    const result = withLocalIds(
      [
        milestone('m1', 'Ordering', [
          {
            id: 'server-a',
            local_id: '',
            label: 'parent',
            children: [{ id: 'server-b', local_id: '', label: 'child' } as DiscoveryActivity],
          } as DiscoveryActivity,
        ]),
      ],
      []
    );

    expect(result.milestones[0].activities[0].children[0].local_id).toBe('server-b');
  });
});
