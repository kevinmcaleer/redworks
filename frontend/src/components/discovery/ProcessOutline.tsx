import { Button } from 'react-bootstrap';
import {
  moveActivity,
  moveMilestone,
  groupOf,
  renameActivity,
  renameMilestone,
  type Outline,
} from '../../utils/outline';
import type { DiscoveryActivity } from '../../services/api';

/** Notify only when something actually moved — see `moveOne`. */
function applyIfChanged(
  outline: Outline,
  next: Outline,
  onChange: (next: Outline) => void
): void {
  if (next !== outline) onChange(next);
}

interface ProcessOutlineProps {
  outline: Outline;
  onChange: (next: Outline) => void;
  focusId: string | null;
  onFocus: (localId: string) => void;
  readOnly?: boolean;
}

/**
 * The process outline: the same content as the board, as a list of contents.
 *
 * It edits the same `outline` object the board does rather than holding a copy,
 * so "synced" is not a thing that has to be maintained — there is one model and
 * two renderings of it, and a rename here *is* a rename there.
 */
function ProcessOutline({
  outline,
  onChange,
  focusId,
  onFocus,
  readOnly = false,
}: ProcessOutlineProps) {
  const rows = (activities: DiscoveryActivity[], depth: number): React.ReactNode[] =>
    activities.flatMap((activity) => [
      <li
        key={activity.local_id}
        className={`outline-row${focusId === activity.local_id ? ' outline-row-current' : ''}`}
        style={{ paddingLeft: 12 + depth * 14 }}
      >
        <input
          className="outline-input"
          value={activity.label}
          readOnly={readOnly}
          aria-label={`Outline entry ${activity.label || 'untitled'}`}
          placeholder="Untitled step"
          onChange={(event) =>
            onChange(renameActivity(outline, activity.local_id, event.target.value))
          }
          onFocus={() => onFocus(activity.local_id)}
        />
        {!readOnly && (
          <span className="outline-move">
            <Button
              variant="link"
              size="sm"
              aria-label={`Move ${activity.label || 'untitled'} up`}
              onClick={() =>
                applyIfChanged(outline, moveOne(outline, activity.local_id, -1), onChange)
              }
            >
              ↑
            </Button>
            <Button
              variant="link"
              size="sm"
              aria-label={`Move ${activity.label || 'untitled'} down`}
              onClick={() =>
                applyIfChanged(outline, moveOne(outline, activity.local_id, 1), onChange)
              }
            >
              ↓
            </Button>
          </span>
        )}
      </li>,
      ...rows(activity.children, depth + 1),
    ]);

  return (
    <nav className="process-outline" aria-label="Process outline">
      <h2 className="process-outline-title">Outline</h2>
      <ol className="process-outline-list">
        {outline.milestones.map((milestone, index) => (
          <li key={milestone.local_id} className="outline-milestone">
            <div className="outline-row outline-row-milestone">
              <input
                className="outline-input fw-bold"
                value={milestone.name}
                readOnly={readOnly}
                aria-label={`Outline stage ${milestone.name || 'untitled'}`}
                placeholder="Untitled stage"
                onChange={(event) =>
                  onChange(renameMilestone(outline, milestone.local_id, event.target.value))
                }
                onFocus={() => onFocus(`milestone:${milestone.local_id}`)}
              />
              {!readOnly && (
                <span className="outline-move">
                  <Button
                    variant="link"
                    size="sm"
                    aria-label={`Move stage ${milestone.name || 'untitled'} up`}
                    onClick={() =>
                      applyIfChanged(
                        outline,
                        moveMilestone(outline, milestone.local_id, index - 1),
                        onChange
                      )
                    }
                  >
                    ↑
                  </Button>
                  <Button
                    variant="link"
                    size="sm"
                    aria-label={`Move stage ${milestone.name || 'untitled'} down`}
                    onClick={() =>
                      applyIfChanged(
                        outline,
                        moveMilestone(outline, milestone.local_id, index + 1),
                        onChange
                      )
                    }
                  >
                    ↓
                  </Button>
                </span>
              )}
            </div>
            <ol className="outline-children">{rows(milestone.activities, 0)}</ol>
          </li>
        ))}

        {outline.unassigned.length > 0 && (
          <li className="outline-milestone">
            <div className="outline-row outline-row-milestone text-muted">Unassigned</div>
            <ol className="outline-children">{rows(outline.unassigned, 0)}</ol>
          </li>
        )}
      </ol>

      {outline.milestones.length === 0 && outline.unassigned.length === 0 && (
        <p className="text-muted small px-3">Nothing captured yet.</p>
      )}
    </nav>
  );
}

/**
 * Move an activity one place among its siblings.
 *
 * Expressed as a swap with the neighbour, and always in terms of `moveActivity`
 * so that reordering here and reordering by drag are the same operation rather
 * than two implementations that could disagree.
 *
 * Moving up is "put the one above me below me" rather than "put me above it".
 * Those are the same swap, but only the first can be said with an anchor that
 * names an existing sibling — there is nothing above the first item to anchor
 * to, and `moveActivity` reads a null anchor as "at the end".
 */
function moveOne(outline: Outline, localId: string, direction: -1 | 1): Outline {
  const group = groupOf(outline, localId);
  if (!group) return outline;

  const siblings = siblingsOf(outline, group, localId);
  const index = siblings.findIndex((a) => a.local_id === localId);
  const target = index + direction;
  if (target < 0 || target >= siblings.length) return outline;

  return direction === -1
    ? moveActivity(outline, siblings[index - 1].local_id, group, localId)
    : moveActivity(outline, localId, group, siblings[index + 1].local_id);
}

function siblingsOf(outline: Outline, group: string, localId: string): DiscoveryActivity[] {
  const roots =
    group === '__unassigned__'
      ? outline.unassigned
      : (outline.milestones.find((m) => m.local_id === group)?.activities ?? []);

  const search = (activities: DiscoveryActivity[]): DiscoveryActivity[] | null => {
    if (activities.some((a) => a.local_id === localId)) return activities;
    for (const activity of activities) {
      const found = search(activity.children);
      if (found) return found;
    }
    return null;
  };
  return search(roots) ?? [];
}

export default ProcessOutline;
