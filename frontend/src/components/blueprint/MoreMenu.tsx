import { Dropdown } from 'react-bootstrap';
import type { MapView } from '../../services/api';

export type ShellPanel = 'versions' | 'history' | 'legend' | 'playbacks' | 'mermaid';

interface MoreMenuProps {
  canEdit: boolean;
  isViewer: boolean;
  analyzing: boolean;
  following: boolean | null;
  onView: (view: MapView) => void;
  onPanel: (panel: ShellPanel) => void;
  onAnalyze: () => void;
  onFollow: () => void;
  onDelete: () => void;
}

/** Everything that is useful now and then, kept off the screen until it is. */
function MoreMenu({
  canEdit,
  isViewer,
  analyzing,
  following,
  onView,
  onPanel,
  onAnalyze,
  onFollow,
  onDelete,
}: MoreMenuProps) {
  return (
    <Dropdown align="end">
      <Dropdown.Toggle variant="outline-secondary" size="sm">
        More
      </Dropdown.Toggle>
      <Dropdown.Menu>
        <Dropdown.Item onClick={() => onView('diagram')}>Detailed diagram</Dropdown.Item>
        <Dropdown.Item onClick={() => onView('documentation')}>Documentation</Dropdown.Item>
        <Dropdown.Item onClick={onAnalyze}>
          {analyzing ? 'Stop analysing' : 'Analyse time and cost'}
        </Dropdown.Item>
        <Dropdown.Item onClick={() => onPanel('playbacks')}>Playbacks</Dropdown.Item>
        <Dropdown.Item onClick={() => onPanel('legend')}>Colour legend</Dropdown.Item>
        <Dropdown.Item onClick={() => onPanel('mermaid')}>Mermaid source</Dropdown.Item>
        <Dropdown.Divider />
        {canEdit && (
          <Dropdown.Item onClick={() => onPanel('versions')}>Versions</Dropdown.Item>
        )}
        {!isViewer && (
          <Dropdown.Item onClick={() => onPanel('history')}>History</Dropdown.Item>
        )}
        {following !== null && (
          <Dropdown.Item onClick={onFollow}>
            {following ? 'Stop following changes' : 'Follow changes'}
          </Dropdown.Item>
        )}
        {canEdit && (
          <>
            <Dropdown.Divider />
            <Dropdown.Item className="text-danger" onClick={onDelete}>
              Delete process
            </Dropdown.Item>
          </>
        )}
      </Dropdown.Menu>
    </Dropdown>
  );
}

export default MoreMenu;
