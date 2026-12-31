import { useState } from 'react';
import { Dropdown } from 'react-bootstrap';
import ExportMenu from '../exports/ExportMenu';

const NOTICE_MS = 2000;

interface ShareMenuProps {
  mapId: string;
  canPublish: boolean;
  /** Absent for a viewer, who only ever sees the published version. */
  onTogglePublished?: () => void;
  viewingPublished: boolean;
  onPublish: () => void;
}

/** Getting the process in front of somebody else. */
function ShareMenu({
  mapId,
  canPublish,
  onTogglePublished,
  viewingPublished,
  onPublish,
}: ShareMenuProps) {
  const [title, setTitle] = useState('Share');

  const copyLink = async () => {
    try {
      // Unavailable on insecure origins, so this genuinely can fail.
      await navigator.clipboard.writeText(window.location.href);
      setTitle('Link copied');
    } catch {
      setTitle('Copy failed');
    }
    setTimeout(() => setTitle('Share'), NOTICE_MS);
  };

  return (
    <ExportMenu mapId={mapId} title={title} variant="primary">
      {canPublish && (
        <Dropdown.Item onClick={onPublish}>Publish a version</Dropdown.Item>
      )}
      {onTogglePublished && (
        <Dropdown.Item onClick={onTogglePublished}>
          {viewingPublished ? 'Back to editing' : 'See the published version'}
        </Dropdown.Item>
      )}
      <Dropdown.Item onClick={() => void copyLink()}>Copy link</Dropdown.Item>
    </ExportMenu>
  );
}

export default ShareMenu;
