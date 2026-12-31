import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Spinner } from 'react-bootstrap';
import { useAuth } from '../hooks/useAuth';
import ServerUnreachable from './ServerUnreachable';

/**
 * Gate for routes that need a session.
 *
 * Waits for the first session check before deciding — redirecting while the
 * answer is still unknown would bounce a signed-in user to the login page on
 * every reload.
 */
function RequireAuth() {
  const { user, loading, unreachable, refreshUser } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div
        className="d-flex flex-column align-items-center justify-content-center py-5"
        role="status"
      >
        <Spinner animation="border" />
        <p className="text-muted mt-2 mb-0">Checking your session…</p>
      </div>
    );
  }

  if (!user && unreachable) {
    return <ServerUnreachable onRetry={refreshUser} />;
  }

  if (!user) {
    // `from` lets the login page send them back where they were headed.
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return <Outlet />;
}

export default RequireAuth;
