import { useEffect } from 'react';
import { Button } from 'react-bootstrap';

/** `online` can fire before the network works, and never for a server restart. */
const RETRY_EVERY_MS = 5000;

/**
 * Shown when Redworks opens but its server cannot be reached. Without it a
 * signed-in person opening the app offline would be asked to sign in, which
 * they could not do.
 */
function ServerUnreachable({ onRetry }: { onRetry: () => void }) {
  useEffect(() => {
    window.addEventListener('online', onRetry);
    const timer = setInterval(onRetry, RETRY_EVERY_MS);
    return () => {
      window.removeEventListener('online', onRetry);
      clearInterval(timer);
    };
  }, [onRetry]);

  return (
    <main className="d-flex flex-column align-items-center justify-content-center text-center p-5">
      <h1 className="h4">Can’t reach Redworks</h1>
      <p className="text-muted">
        Your processes are stored on the server, so you need a connection to open
        them.
      </p>
      <Button onClick={onRetry}>Try again</Button>
    </main>
  );
}

export default ServerUnreachable;
