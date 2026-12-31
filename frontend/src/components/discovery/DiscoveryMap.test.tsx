/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { useState } from 'react';
import DiscoveryMap from './DiscoveryMap';
import {
  addFirstActivity,
  addMilestone,
  EMPTY_OUTLINE,
  renameActivity,
  type Outline,
} from '../../utils/outline';

vi.mock('../../styles/discovery.css', () => ({}));

/**
 * The board is controlled, so a test that just passes a fixed outline can
 * never observe an edit. This harness holds the state the real view holds.
 */
function Harness({
  initial = EMPTY_OUTLINE,
  readOnly = false,
  onOutline,
  onOpenLinked,
}: {
  initial?: Outline;
  readOnly?: boolean;
  onOutline?: (outline: Outline) => void;
  onOpenLinked?: (mapId: string) => void;
}) {
  const [outline, setOutline] = useState(initial);
  const [focusId, setFocusId] = useState<string | null>(null);

  return (
    <DiscoveryMap
      outline={outline}
      onChange={(next) => {
        setOutline(next);
        onOutline?.(next);
      }}
      focusId={focusId}
      onFocusChange={setFocusId}
      readOnly={readOnly}
      onOpenLinked={onOpenLinked}
    />
  );
}

function buildOne(): Outline {
  const { outline, milestone } = addMilestone(EMPTY_OUTLINE);
  const { outline: next, activity } = addFirstActivity(outline, milestone.local_id);
  return renameActivity(next, activity.local_id, 'Take the order');
}

function milestoneInputs(): HTMLInputElement[] {
  return screen
    .getAllByRole('textbox')
    .filter((input) =>
      (input.getAttribute('aria-label') ?? '').startsWith('Milestone ')
    ) as HTMLInputElement[];
}

function activityInputs(): HTMLInputElement[] {
  return screen
    .getAllByRole('textbox')
    .filter((input) =>
      (input.getAttribute('aria-label') ?? '').startsWith('Activity ')
    ) as HTMLInputElement[];
}

/** Type a whole label into whatever field currently has focus. */
function typeIntoFocused(text: string) {
  const active = document.activeElement as HTMLInputElement;
  fireEvent.change(active, { target: { value: text } });
}

beforeEach(() => cleanup());
afterEach(cleanup);

describe('capturing keyboard-only', () => {
  it('captures three milestones and ten activities without a mouse', () => {
    /**
     * The acceptance criterion for #25, worked exactly as an interview would:
     * one click to start, then Enter, Tab and typing.
     */
    render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));

    const stages = ['Capture', 'Fulfil', 'Close'];
    const perStage = [
      ['Take the order', 'Check stock', 'Confirm price', 'Send confirmation'],
      ['Pick', 'Pack', 'Ship'],
      ['Invoice', 'Collect payment', 'File the paperwork'],
    ];

    stages.forEach((stage, stageIndex) => {
      typeIntoFocused(stage);
      // Tab moves into the stage, creating its first activity.
      fireEvent.keyDown(document.activeElement!, { key: 'Tab' });

      perStage[stageIndex].forEach((label, activityIndex) => {
        typeIntoFocused(label);
        if (activityIndex < perStage[stageIndex].length - 1) {
          fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
        }
      });

      if (stageIndex < stages.length - 1) {
        // Escape back to the header, Enter for the next stage.
        fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
        fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
      }
    });

    expect(milestoneInputs().map((input) => input.value)).toEqual(stages);
    expect(activityInputs()).toHaveLength(10);
    expect(activityInputs().map((input) => input.value)).toEqual(perStage.flat());
  });

  it('Enter adds a sibling directly below', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('Stage');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    typeIntoFocused('First');

    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    typeIntoFocused('Second');

    expect(activityInputs().map((i) => i.value)).toEqual(['First', 'Second']);
  });

  it('Tab makes an activity part of the one above it', () => {
    let latest: Outline = EMPTY_OUTLINE;
    render(<Harness onOutline={(o) => (latest = o)} />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('Stage');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    typeIntoFocused('Parent');
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    typeIntoFocused('Child');

    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });

    const activities = latest.milestones[0].activities;
    expect(activities).toHaveLength(1);
    expect(activities[0].children[0].label).toBe('Child');
  });

  it('Shift+Tab promotes it back', () => {
    let latest: Outline = EMPTY_OUTLINE;
    render(<Harness onOutline={(o) => (latest = o)} />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('Stage');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    typeIntoFocused('Parent');
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    typeIntoFocused('Child');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });

    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });

    expect(latest.milestones[0].activities).toHaveLength(2);
  });

  it('Shift+Delete removes an activity, plain Backspace does not', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('Stage');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    typeIntoFocused('Keep');
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    typeIntoFocused('Drop');

    // Backspacing over a label must not delete the activity it is on.
    fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
    expect(activityInputs()).toHaveLength(2);

    fireEvent.keyDown(document.activeElement!, { key: 'Delete', shiftKey: true });
    expect(activityInputs().map((i) => i.value)).toEqual(['Keep']);
  });

  it('Enter in a milestone header starts the next stage', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('First');

    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    typeIntoFocused('Second');

    expect(milestoneInputs().map((i) => i.value)).toEqual(['First', 'Second']);
  });

  it('leaves the caret in "Who does it?" when that is what was clicked', () => {
    const seed = buildOne();
    render(<Harness initial={seed} />);
    const who = screen.getByLabelText('Participant for Take the order');

    act(() => who.focus());

    expect(document.activeElement).toBe(who);
  });

  it('Tab into a stage that already has activities focuses the first one', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('Stage');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    typeIntoFocused('Only');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });

    expect(activityInputs()).toHaveLength(1);
    expect((document.activeElement as HTMLInputElement).value).toBe('Only');
  });

  it('arrows move between activities without changing anything', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('Stage');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    typeIntoFocused('One');
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    typeIntoFocused('Two');

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });

    expect((document.activeElement as HTMLInputElement).value).toBe('One');
    expect(activityInputs()).toHaveLength(2);
  });
});

describe('the context menu', () => {
  function withOneActivity() {
    let latest: Outline = EMPTY_OUTLINE;
    render(<Harness onOutline={(o) => (latest = o)} />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('Stage');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    typeIntoFocused('Original');
    return () => latest;
  }

  it('copies an activity and inserts it again, data and all', () => {
    const latest = withOneActivity();
    const card = screen.getByTestId(/^activity-/);

    fireEvent.contextMenu(card);
    fireEvent.click(screen.getByRole('menuitem', { name: /copy activity/i }));
    fireEvent.contextMenu(screen.getByTestId(/^activity-/));
    fireEvent.click(screen.getByRole('menuitem', { name: /insert copied/i }));

    const activities = latest().milestones[0].activities;
    expect(activities.map((a) => a.label)).toEqual(['Original', 'Original']);
    expect(activities[0].local_id).not.toBe(activities[1].local_id);
  });

  it('offers insert only once something has been copied', () => {
    withOneActivity();

    fireEvent.contextMenu(screen.getByTestId(/^activity-/));

    expect(
      screen.getByRole('menuitem', { name: /insert copied/i })
    ).toHaveProperty('disabled', true);
  });

  it('deletes an activity', () => {
    const latest = withOneActivity();

    fireEvent.contextMenu(screen.getByTestId(/^activity-/));
    fireEvent.click(screen.getByRole('menuitem', { name: /delete activity/i }));

    expect(latest().milestones[0].activities).toHaveLength(0);
  });

  it('closes on Escape', () => {
    withOneActivity();
    fireEvent.contextMenu(screen.getByTestId(/^activity-/));

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('drag and drop', () => {
  function dragTo(source: HTMLElement, target: HTMLElement) {
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', getData: vi.fn() };
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
  }

  function boardWithTwoStages() {
    let latest: Outline = EMPTY_OUTLINE;
    render(<Harness onOutline={(o) => (latest = o)} />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('One');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    typeIntoFocused('Task');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    typeIntoFocused('Two');
    return () => latest;
  }

  it('moves an activity into another stage', () => {
    const latest = boardWithTwoStages();
    const card = screen.getByTestId(/^activity-/);
    const secondColumn = screen.getAllByTestId(/^column-/)[1];

    dragTo(card, secondColumn);

    expect(latest().milestones[0].activities).toHaveLength(0);
    expect(latest().milestones[1].activities.map((a) => a.label)).toEqual(['Task']);
  });

  it('dragging an activity into the header row makes it a stage', () => {
    const latest = boardWithTwoStages();
    const card = screen.getByTestId(/^activity-/);

    dragTo(card, screen.getByTestId('milestone-row-1'));

    expect(latest().milestones.map((m) => m.name)).toEqual(['One', 'Task', 'Two']);
  });

  it('its children come with it, as the new stage’s activities', () => {
    let latest: Outline = EMPTY_OUTLINE;
    render(<Harness onOutline={(o) => (latest = o)} />);
    fireEvent.click(screen.getByRole('button', { name: /\+ milestone/i }));
    typeIntoFocused('Stage');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    typeIntoFocused('Parent');
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    typeIntoFocused('Child');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });

    dragTo(screen.getAllByTestId(/^activity-/)[0], screen.getByTestId('milestone-row-0'));

    const promoted = latest.milestones.find((m) => m.name === 'Parent');
    expect(promoted?.activities.map((a) => a.label)).toEqual(['Child']);
  });

  it('dragging a stage onto a column turns it into an activity there', () => {
    const latest = boardWithTwoStages();

    dragTo(screen.getByTestId('milestone-row-1'), screen.getAllByTestId(/^column-/)[0]);

    expect(latest().milestones.map((m) => m.name)).toEqual(['One']);
    expect(latest().milestones[0].activities.map((a) => a.label)).toEqual(['Task', 'Two']);
  });

  it('reorders stages', () => {
    const latest = boardWithTwoStages();

    dragTo(screen.getByTestId('milestone-row-1'), screen.getByTestId('milestone-row-0'));

    expect(latest().milestones.map((m) => m.name)).toEqual(['Two', 'One']);
  });
});

describe('what a viewer is offered', () => {
  const outline: Outline = {
    milestones: [
      {
        local_id: 'm1',
        name: 'Stage',
        activities: [{ local_id: 'a1', label: 'Step', children: [] }],
      },
    ],
    unassigned: [],
  };

  it('shows the content but offers no way to change it', () => {
    render(<Harness initial={outline} readOnly />);

    expect(screen.getByDisplayValue('Step')).toHaveProperty('readOnly', true);
    expect(screen.queryByRole('button', { name: /\+ milestone/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /\+ activity/i })).toBeNull();
  });

  it('ignores the keys that would otherwise capture', () => {
    let changed = false;
    render(<Harness initial={outline} readOnly onOutline={() => (changed = true)} />);

    fireEvent.keyDown(screen.getByDisplayValue('Step'), { key: 'Enter' });

    expect(changed).toBe(false);
  });

  it('offers no context menu', () => {
    render(<Harness initial={outline} readOnly />);

    fireEvent.contextMenu(screen.getByTestId('activity-a1'));

    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('unassigned activities', () => {
  it('are shown in their own column so they cannot be lost unseen', () => {
    /**
     * They are usually ones drawn on the diagram. An outline save deletes what
     * it leaves out, so anything invisible here would be destroyed on the next
     * keystroke.
     */
    render(
      <Harness
        initial={{
          milestones: [],
          unassigned: [{ local_id: 'a1', label: 'Drawn on the canvas', children: [] }],
        }}
      />
    );

    const column = screen.getByTestId('column-__unassigned__');
    expect(within(column).getByDisplayValue('Drawn on the canvas')).toBeTruthy();
  });
});

/**
 * Outline nesting is subprocess structure — pressing Tab says the work happens
 * inside the step above — so the outline says which steps have a level under
 * them, and where that level lives.
 */
describe('hierarchy in the outline', () => {
  const withNesting = (over: Record<string, unknown> = {}): Outline => ({
    ...EMPTY_OUTLINE,
    milestones: [
      {
        local_id: 'm1',
        name: 'Capture',
        color: null,
        activities: [
          {
            local_id: 'parent',
            label: 'Pack',
            children: [{ local_id: 'child', label: 'Print label', children: [] }],
            ...over,
          },
        ],
      },
    ],
  });

  it('marks a step that has steps inside it', () => {
    render(<Harness initial={withNesting()} />);

    expect(screen.getByTitle('Has steps inside it')).toBeTruthy();
  });

  it('marks nothing on a step with nothing inside it', () => {
    const flat: Outline = {
      ...EMPTY_OUTLINE,
      milestones: [
        {
          local_id: 'm1',
          name: 'Capture',
          color: null,
          activities: [{ local_id: 'a', label: 'Ship', children: [] }],
        },
      ],
    };

    render(<Harness initial={flat} />);

    expect(screen.queryByTitle('Has steps inside it')).toBeNull();
  });

  it('offers to open the process a step calls, instead of the nesting mark', () => {
    /** A link says the detail is a blueprint of its own, not held here. */
    render(<Harness initial={withNesting({ linked_map_id: 'other' })} />);

    expect(screen.getByTitle('Open the process this calls')).toBeTruthy();
    expect(screen.queryByTitle('Has steps inside it')).toBeNull();
  });

  it('drills into the process when that is clicked', () => {
    const opened = vi.fn();
    render(
      <Harness initial={withNesting({ linked_map_id: 'other' })} onOpenLinked={opened} />
    );

    fireEvent.click(screen.getByTitle('Open the process this calls'));

    expect(opened).toHaveBeenCalledWith('other');
  });
});
