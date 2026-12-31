import { useState } from 'react';
import { Button } from 'react-bootstrap';
import type { ProcessMap } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useFollow } from '../../hooks/useFollow';
import DecisionEditor from '../../pages/DecisionEditor';
import ExportMenu from '../exports/ExportMenu';
import HistoryPanel from '../versions/HistoryPanel';
import SnapshotsPanel from '../versions/SnapshotsPanel';

/**
 * A decision table: one surface rather than several views, with the same
 * follow, versions, history and export as a process.
 */
function DecisionShell({
  map,
  reloadKey,
  onChanged,
}: {
  map: ProcessMap;
  reloadKey: number;
  onChanged: () => void;
}) {
  const { user, can } = useAuth();
  const { following, toggleFollow } = useFollow(map.id);
  const [panel, setPanel] = useState<'versions' | 'history' | null>(null);

  return (
    <div className="blueprint">
      <div className="blueprint-header d-flex align-items-center gap-3 px-3 py-2 border-bottom">
        <strong>{map.name}</strong>
        <div className="ms-auto d-flex align-items-center gap-2">
          {following !== null && (
            <Button
              variant={following ? 'secondary' : 'outline-secondary'}
              size="sm"
              onClick={toggleFollow}
            >
              {following ? 'Following' : 'Follow'}
            </Button>
          )}
          <ExportMenu mapId={map.id} />
          {can('editor') && (
            <Button
              variant="outline-secondary"
              size="sm"
              onClick={() => setPanel('versions')}
            >
              Versions
            </Button>
          )}
          {user?.role !== 'viewer' && (
            <Button
              variant="outline-secondary"
              size="sm"
              onClick={() => setPanel('history')}
            >
              History
            </Button>
          )}
        </div>
      </div>
      <div className="blueprint-body" key={reloadKey}>
        <DecisionEditor mapId={map.id} />
      </div>
      {panel === 'versions' && (
        <SnapshotsPanel
          mapId={map.id}
          onClose={() => setPanel(null)}
          onChanged={onChanged}
        />
      )}
      {panel === 'history' && (
        <HistoryPanel mapId={map.id} onClose={() => setPanel(null)} />
      )}
    </div>
  );
}

export default DecisionShell;
