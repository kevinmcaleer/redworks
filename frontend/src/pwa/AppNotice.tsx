import { useState } from 'react';
import { Alert, Button } from 'react-bootstrap';
import { applyUpdate, useUpdateReady } from './updates';
import { useOnline } from './useOnline';
import '../styles/pwa.css';

/**
 * What an app window has to say for itself, having no browser around it: that
 * the network has gone, or that a newer version is ready.
 *
 * Offline comes first. Reloading then would throw away edits that could not be
 * saved.
 */
function AppNotice() {
  const online = useOnline();
  const updateReady = useUpdateReady();
  const [reloading, setReloading] = useState(false);

  if (!online) {
    return (
      <Alert variant="warning" className="app-notice" role="status">
        <strong>You’re offline.</strong> Changes can’t be saved. Keep this window
        open, and save again once you’re back online.
      </Alert>
    );
  }

  if (!updateReady) return null;

  const reload = () => {
    setReloading(true);
    void applyUpdate();
  };

  return (
    <Alert variant="info" className="app-notice" role="status">
      <span>A new version of Redworks is ready.</span>
      <Button size="sm" onClick={reload} disabled={reloading}>
        {reloading ? 'Reloading…' : 'Reload'}
      </Button>
    </Alert>
  );
}

export default AppNotice;
