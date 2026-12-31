import { useEffect, useRef } from 'react';
import type { DiscoveryActivity } from '../../services/api';

export interface ActivityKeys {
  /** Enter: a sibling directly below. */
  onAddSibling: () => void;
  /** Tab: become a step of the activity above. */
  onIndent: () => void;
  /** Shift+Tab: promote to sit after the parent. */
  onOutdent: () => void;
  /** Shift+Delete: remove this activity and everything under it. */
  onRemove: () => void;
  onMoveFocus: (direction: -1 | 1) => void;
  /** Escape: back up to the milestone header. */
  onLeave: () => void;
}

interface ActivityCardProps extends ActivityKeys {
  activity: DiscoveryActivity;
  depth: number;
  /** Drill into the process this step calls. */
  onOpenLinked?: (mapId: string) => void;
  focused: boolean;
  readOnly: boolean;
  onRename: (label: string) => void;
  onParticipantChange: (participant: string) => void;
  onFocus: () => void;
  onContextMenu: (event: React.MouseEvent) => void;
  onDragStart: (event: React.DragEvent) => void;
  onDrop: (event: React.DragEvent) => void;
}

/**
 * One activity, as an always-editable field rather than a label you must first
 * ask to edit.
 *
 * Capture happens at interview speed: typing has to go somewhere immediately,
 * so a card focused by Enter or Tab is already accepting text. That also
 * satisfies rename-by-click; double-click additionally selects the whole label,
 * which is what people actually mean by "rename this".
 */
function ActivityCard({
  activity,
  depth,
  onOpenLinked,
  focused,
  readOnly,
  onRename,
  onParticipantChange,
  onFocus,
  onAddSibling,
  onIndent,
  onOutdent,
  onRemove,
  onMoveFocus,
  onLeave,
  onContextMenu,
  onDragStart,
  onDrop,
}: ActivityCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // The label takes the caret when the card is focused from elsewhere. If the
  // caret is already in this card, someone clicked "Who does it?", and moving it
  // would type the role onto the end of the step's name.
  useEffect(() => {
    if (focused && !cardRef.current?.contains(document.activeElement)) {
      inputRef.current?.focus();
    }
  }, [focused]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (readOnly) return;

    switch (event.key) {
      case 'Enter':
        event.preventDefault();
        onAddSibling();
        break;
      case 'Tab':
        // The browser would move focus out of the board entirely, which is the
        // opposite of what Tab means here.
        event.preventDefault();
        if (event.shiftKey) onOutdent();
        else onIndent();
        break;
      case 'Delete':
      case 'Backspace':
        // Plain Delete edits the text. Only the modified form removes the card,
        // so backspacing over a label cannot delete the activity by accident.
        if (event.shiftKey) {
          event.preventDefault();
          onRemove();
        }
        break;
      case 'ArrowUp':
        event.preventDefault();
        onMoveFocus(-1);
        break;
      case 'ArrowDown':
        event.preventDefault();
        onMoveFocus(1);
        break;
      case 'Escape':
        event.preventDefault();
        onLeave();
        break;
      default:
        break;
    }
  };

  return (
    <div
      ref={cardRef}
      className="discovery-activity"
      style={{ marginLeft: depth * 16 }}
      draggable={!readOnly}
      onDragStart={onDragStart}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
      onContextMenu={onContextMenu}
      data-testid={`activity-${activity.local_id}`}
    >
      {/* What this step is, when it is not simply a step. Outline nesting is
          subprocess structure — pressing Tab says the work happens inside the
          step above — and a link says the detail is a process of its own. */}
      {activity.children.length > 0 && !activity.linked_map_id && (
        <span className="discovery-activity-badge" title="Has steps inside it">
          ⊞
        </span>
      )}
      {activity.linked_map_id && (
        <button
          type="button"
          className="discovery-activity-link"
          title="Open the process this calls"
          aria-label={`Open the process called by ${activity.label || 'untitled'}`}
          onClick={() => onOpenLinked?.(activity.linked_map_id!)}
        >
          ↗
        </button>
      )}
      <input
        ref={inputRef}
        className="discovery-activity-input"
        value={activity.label}
        readOnly={readOnly}
        aria-label={`Activity ${activity.label || 'untitled'}`}
        placeholder="Describe the step"
        onChange={(event) => onRename(event.target.value)}
        onFocus={onFocus}
        onKeyDown={handleKeyDown}
        onDoubleClick={(event) => event.currentTarget.select()}
      />
      {/* Who does it. Captured during the interview, because that is when it
          is known, and read by Create Diagram to derive the swimlanes. */}
      <input
        className="discovery-activity-participant"
        value={activity.participant ?? ''}
        readOnly={readOnly}
        list="outline-participants"
        aria-label={`Participant for ${activity.label || 'untitled'}`}
        placeholder="Who does it?"
        onChange={(event) => onParticipantChange(event.target.value)}
        onFocus={onFocus}
      />
    </div>
  );
}

export default ActivityCard;
