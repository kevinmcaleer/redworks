import { useCallback, useRef, useState } from 'react';
import { Button } from 'react-bootstrap';
import ActivityCard from './ActivityCard';
import ContextMenu, { type MenuPosition } from './ContextMenu';
import {
  activityToMilestone,
  addFirstActivity,
  addMilestone,
  addSibling,
  allActivities,
  copyActivity,
  findActivity,
  groupOf,
  indentActivity,
  insertActivity,
  milestoneToActivity,
  moveActivity,
  moveMilestone,
  outdentActivity,
  removeActivity,
  participantsInUse as allParticipants,
  removeMilestone,
  renameActivity,
  renameMilestone,
  setParticipant,
  UNASSIGNED,
  type Outline,
} from '../../utils/outline';
import type { DiscoveryActivity, DiscoveryMilestone } from '../../services/api';
import '../../styles/discovery.css';

/**
 * What is being dragged, and where it came from.
 *
 * Carried in React state rather than the drag event's dataTransfer: reading
 * dataTransfer during dragover is forbidden by the spec, and the drop targets
 * need to know whether they may accept before the drop happens.
 */
interface Dragging {
  kind: 'activity' | 'milestone';
  localId: string;
}

interface DiscoveryMapProps {
  outline: Outline;
  onChange: (next: Outline) => void;
  /**
   * Which card has the caret. Owned by the view rather than by the board, so
   * that focusing a row in the outline panel highlights the same activity on
   * the board — they are one selection, not two.
   */
  focusId: string | null;
  onFocusChange: (localId: string | null) => void;
  readOnly?: boolean;
  /** Drill into the process a step calls. */
  onOpenLinked?: (mapId: string) => void;
}

const MILESTONE_ROW = 'milestone-row';

/**
 * The discovery map: milestones across, activities stacked beneath each.
 *
 * Every edit goes through the pure helpers in `utils/outline` and comes back as
 * a whole new outline, so this component holds no model state of its own —
 * only what is focused, what is being dragged and what has been copied.
 */
function DiscoveryMap({
  outline,
  onChange,
  focusId,
  onFocusChange,
  readOnly = false,
  onOpenLinked,
}: DiscoveryMapProps) {
  const setFocusId = onFocusChange;
  const [menu, setMenu] = useState<{ localId: string; at: MenuPosition } | null>(null);
  const [copied, setCopied] = useState<DiscoveryActivity | null>(null);
  const draggingRef = useRef<Dragging | null>(null);
  const participants = allParticipants(outline);

  const apply = useCallback(
    (next: Outline, focus?: string) => {
      onChange(next);
      if (focus !== undefined) setFocusId(focus);
    },
    [onChange, setFocusId]
  );

  // ------------------------------------------------------------- keyboard

  const handleAddSibling = (localId: string) => {
    const { outline: next, activity } = addSibling(outline, localId);
    apply(next, activity.local_id);
  };

  const handleMoveFocus = (localId: string, direction: -1 | 1) => {
    const order = allActivities(outline).map((a) => a.local_id);
    const index = order.indexOf(localId);
    const target = order[index + direction];
    if (target) setFocusId(target);
  };

  const handleRemove = (localId: string) => {
    const order = allActivities(outline).map((a) => a.local_id);
    const index = order.indexOf(localId);
    // Focus what took its place, or what was above it if it was last.
    const nextFocus = order[index + 1] ?? order[index - 1] ?? null;
    apply(removeActivity(outline, localId), nextFocus ?? undefined);
  };

  const handleMilestoneKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
    milestone: DiscoveryMilestone
  ) => {
    if (readOnly) return;

    if (event.key === 'Enter') {
      event.preventDefault();
      const { outline: next, milestone: created } = addMilestone(
        outline,
        milestone.local_id
      );
      apply(next, `milestone:${created.local_id}`);
    } else if (event.key === 'Tab' && !event.shiftKey) {
      // Tab moves *into* the milestone rather than to the next control, which
      // is what makes capture keyboard-only: name a stage, Tab, start typing.
      event.preventDefault();
      const first = milestone.activities[0];
      if (first) {
        setFocusId(first.local_id);
      } else {
        const { outline: next, activity } = addFirstActivity(outline, milestone.local_id);
        apply(next, activity.local_id);
      }
    }
  };

  // ----------------------------------------------------------------- drag

  const startDrag = (event: React.DragEvent, dragging: Dragging) => {
    draggingRef.current = dragging;
    event.dataTransfer.effectAllowed = 'move';
    // Some browsers refuse to start a drag with no data attached.
    event.dataTransfer.setData('text/plain', dragging.localId);
  };

  const dropOnActivity = (event: React.DragEvent, targetLocalId: string) => {
    event.preventDefault();
    event.stopPropagation();
    const dragging = draggingRef.current;
    draggingRef.current = null;
    if (!dragging || readOnly) return;

    const group = groupOf(outline, targetLocalId);
    if (!group) return;

    if (dragging.kind === 'milestone') {
      apply(milestoneToActivity(outline, dragging.localId, group, targetLocalId));
      return;
    }
    if (dragging.localId === targetLocalId) return;
    apply(moveActivity(outline, dragging.localId, group, targetLocalId));
  };

  const dropOnMilestone = (event: React.DragEvent, group: string) => {
    event.preventDefault();
    const dragging = draggingRef.current;
    draggingRef.current = null;
    if (!dragging || readOnly) return;

    if (dragging.kind === 'milestone') {
      apply(milestoneToActivity(outline, dragging.localId, group, null));
      return;
    }
    apply(moveActivity(outline, dragging.localId, group, null));
  };

  const dropOnMilestoneRow = (event: React.DragEvent, index: number) => {
    event.preventDefault();
    const dragging = draggingRef.current;
    draggingRef.current = null;
    if (!dragging || readOnly) return;

    if (dragging.kind === 'milestone') {
      apply(moveMilestone(outline, dragging.localId, index));
      return;
    }
    // An activity dragged up into the header row is being called a stage. Its
    // children are what happens during that stage.
    apply(activityToMilestone(outline, dragging.localId, index));
  };

  // --------------------------------------------------------- context menu

  const menuActions = menu
    ? [
        {
          label: 'Copy activity',
          onSelect: () => {
            const activity = findActivity(outline, menu.localId);
            if (activity) setCopied(copyActivity(activity));
          },
        },
        {
          label: 'Insert copied activity',
          disabled: !copied,
          onSelect: () => {
            const group = groupOf(outline, menu.localId);
            if (!copied || !group) return;
            const { outline: next, activity } = insertActivity(
              outline,
              copied,
              group,
              menu.localId
            );
            apply(next, activity.local_id);
          },
        },
        {
          label: 'Delete activity',
          variant: 'danger' as const,
          onSelect: () => handleRemove(menu.localId),
        },
      ]
    : [];

  // -------------------------------------------------------------- render

  const renderActivities = (
    activities: DiscoveryActivity[],
    depth = 0
  ): React.ReactNode[] =>
    activities.flatMap((activity) => [
      <ActivityCard
        key={activity.local_id}
        activity={activity}
        depth={depth}
        onOpenLinked={onOpenLinked}
        focused={focusId === activity.local_id}
        readOnly={readOnly}
        onRename={(label) => onChange(renameActivity(outline, activity.local_id, label))}
        onParticipantChange={(participant) =>
          onChange(setParticipant(outline, activity.local_id, participant))
        }
        onFocus={() => setFocusId(activity.local_id)}
        onAddSibling={() => handleAddSibling(activity.local_id)}
        onIndent={() => apply(indentActivity(outline, activity.local_id))}
        onOutdent={() => apply(outdentActivity(outline, activity.local_id))}
        onRemove={() => handleRemove(activity.local_id)}
        onMoveFocus={(direction) => handleMoveFocus(activity.local_id, direction)}
        onLeave={() => {
          const group = groupOf(outline, activity.local_id);
          if (group && group !== UNASSIGNED) setFocusId(`milestone:${group}`);
        }}
        onContextMenu={(event) => {
          if (readOnly) return;
          event.preventDefault();
          setMenu({
            localId: activity.local_id,
            at: { x: event.clientX, y: event.clientY },
          });
        }}
        onDragStart={(event) =>
          startDrag(event, { kind: 'activity', localId: activity.local_id })
        }
        onDrop={(event) => dropOnActivity(event, activity.local_id)}
      />,
      ...renderActivities(activity.children, depth + 1),
    ]);

  const column = (
    key: string,
    header: React.ReactNode,
    group: string,
    activities: DiscoveryActivity[]
  ) => (
    <div className="discovery-column" key={key}>
      {header}
      <div
        className="discovery-column-body"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => dropOnMilestone(event, group)}
        data-testid={`column-${group}`}
      >
        {renderActivities(activities)}
        {!readOnly && (
          <Button
            variant="link"
            size="sm"
            className="discovery-add-activity"
            onClick={() => {
              const { outline: next, activity } = addFirstActivity(outline, group);
              apply(next, activity.local_id);
            }}
          >
            + Activity
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <div className="discovery-board" data-testid="discovery-board">
      {/* One shared suggestion list, so every card offers the same names. */}
      <datalist id="outline-participants">
        {participants.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {outline.milestones.map((milestone, index) =>
        column(
          milestone.local_id,
          <div
            className="discovery-milestone-header"
            draggable={!readOnly}
            onDragStart={(event) =>
              startDrag(event, { kind: 'milestone', localId: milestone.local_id })
            }
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => dropOnMilestoneRow(event, index)}
            data-testid={`${MILESTONE_ROW}-${index}`}
          >
            <input
              className="discovery-milestone-input"
              value={milestone.name}
              readOnly={readOnly}
              aria-label={`Milestone ${milestone.name || 'untitled'}`}
              placeholder="Name this stage"
              autoFocus={focusId === `milestone:${milestone.local_id}`}
              ref={(element) => {
                if (element && focusId === `milestone:${milestone.local_id}`) {
                  if (document.activeElement !== element) element.focus();
                }
              }}
              onChange={(event) =>
                onChange(renameMilestone(outline, milestone.local_id, event.target.value))
              }
              onFocus={() => setFocusId(`milestone:${milestone.local_id}`)}
              onKeyDown={(event) => handleMilestoneKeyDown(event, milestone)}
              onDoubleClick={(event) => event.currentTarget.select()}
            />
            {!readOnly && (
              <Button
                variant="link"
                size="sm"
                className="discovery-remove-milestone"
                aria-label={`Remove milestone ${milestone.name || 'untitled'}`}
                onClick={() => apply(removeMilestone(outline, milestone.local_id))}
              >
                ×
              </Button>
            )}
          </div>,
          milestone.local_id,
          milestone.activities
        )
      )}

      {outline.unassigned.length > 0 &&
        column(
          UNASSIGNED,
          <div className="discovery-milestone-header discovery-unassigned">
            <span className="discovery-milestone-input">Unassigned</span>
          </div>,
          UNASSIGNED,
          outline.unassigned
        )}

      {!readOnly && (
        <div className="discovery-column discovery-column-new">
          <Button
            variant="outline-primary"
            size="sm"
            onClick={() => {
              const { outline: next, milestone } = addMilestone(outline);
              apply(next, `milestone:${milestone.local_id}`);
            }}
          >
            + Milestone
          </Button>
        </div>
      )}

      {menu && (
        <ContextMenu
          at={menu.at}
          actions={menuActions}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

export default DiscoveryMap;
