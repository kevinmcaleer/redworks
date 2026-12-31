import { plural } from '../../utils/capture';

interface MapToolsProps {
  systems: { name: string; count: number }[];
  highlight: string | null;
  onHighlight: (system: string) => void;
  /** Null in a published version, which does not say. */
  painCount: number | null;
  painsOpen: boolean;
  onTogglePains: () => void;
}

/** The row above either map: pick out a system, or see what hurts. */
function MapTools({
  systems,
  highlight,
  onHighlight,
  painCount,
  painsOpen,
  onTogglePains,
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
      {painCount !== null && (
        <button
          type="button"
          className={`ws-chip ms-auto${painCount ? ' is-pain' : ''}`}
          aria-pressed={painsOpen}
          onClick={onTogglePains}
        >
          {painCount ? plural(painCount, 'pain point') : 'No pain points yet'}
        </button>
      )}
    </div>
  );
}

export default MapTools;
