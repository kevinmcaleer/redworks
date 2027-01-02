import { Nav } from 'react-bootstrap';
import type { MapView } from '../../services/api';

const ALWAYS: { key: MapView; label: string }[] = [
  { key: 'discovery', label: 'Discovery map' },
  { key: 'map', label: 'Process map' },
  { key: 'procedure', label: 'Procedure' },
  { key: 'documents', label: 'Documents' },
];

/** The views reached from the More menu, shown as a tab only while open. */
const EXTRAS: Partial<Record<MapView, string>> = {
  diagram: 'Detailed diagram',
  documentation: 'Documentation',
};

/**
 * Explicitly a tablist: these switch what is shown rather than navigating
 * away, and a screen reader should say so.
 */
function ViewTabs({
  active,
  onChange,
}: {
  active: MapView;
  onChange: (view: MapView) => void;
}) {
  const extra = EXTRAS[active];
  const views = extra ? [...ALWAYS, { key: active, label: extra }] : ALWAYS;
  return (
    <Nav
      variant="tabs"
      role="tablist"
      activeKey={active}
      className="border-bottom-0 flex-nowrap"
      aria-label="Views of this process"
    >
      {views.map((view) => (
        <Nav.Item key={view.key}>
          <Nav.Link eventKey={view.key} onClick={() => onChange(view.key)}>
            {view.label}
          </Nav.Link>
        </Nav.Item>
      ))}
    </Nav>
  );
}

export default ViewTabs;
