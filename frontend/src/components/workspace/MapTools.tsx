import { Button } from 'react-bootstrap';
import { plural } from '../../utils/capture';

interface MapToolsProps {
  systems: { name: string; count: number }[];
  highlight: string | null;
  onHighlight: (system: string) => void;
  /** Null in a published version, which does not say. */
  painCount: number | null;
  painsOpen: boolean;
  onTogglePains: () => void;
  /** Whether the maps label steps with their pain points. */
  painLabels: boolean;
  onTogglePainLabels: () => void;
  /** Null unless this is a future state with something to compare it to. */
  changeCount: number | null;
  changesOpen: boolean;
  onToggleChanges: () => void;
}

/** The row above either map: pick out a system, or see what hurts. */
function MapTools({
  systems,
  highlight,
  onHighlight,
  painCount,
  painsOpen,
  onTogglePains,
  painLabels,
  onTogglePainLabels,
  changeCount,
  changesOpen,
  onToggleChanges,
}: MapToolsProps) {
  return (
    <div className="ws-tools">
      {systems.length > 0 && <span className="text-muted small">Highlight</span>}
      {systems.map(({ name, count }) => (
        <button
          key={name}
          type="button"
          className="ws-chip"
          aria-pressed={name === highlight}
          onClick={() => onHighlight(name)}
        >
          {name} <span className="text-muted">{count}</span>
        </button>
      ))}
      <span className="ms-auto" />
      {changeCount !== null && (
        <button
          type="button"
          className="ws-chip"
          aria-pressed={changesOpen}
          onClick={onToggleChanges}
        >
          {changeCount ? plural(changeCount, 'change') : 'No changes yet'}
        </button>
      )}
      {!!painCount && (
        <Button variant="link" size="sm" onClick={onTogglePainLabels}>
          {painLabels ? 'Hide pain labels' : 'Show pain labels'}
        </Button>
      )}
      {painCount !== null && (
        <button
          type="button"
          className={`ws-chip${painCount ? ' is-pain' : ''}`}
          aria-pressed={painsOpen}
          onClick={onTogglePains}
        >
          {painCount ? plural(painCount, 'pain point') : 'No open pain points'}
        </button>
      )}
    </div>
  );
}

export default MapTools;
