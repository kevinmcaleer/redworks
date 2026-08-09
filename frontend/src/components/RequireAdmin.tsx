import { Alert, Container } from 'react-bootstrap';
import { Link, Outlet } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

/**
 * Gate for the administration pages.
 *
 * Shows an explanation rather than redirecting: someone following a link to a
 * page they cannot use is better told why than silently bounced somewhere
 * else. The server enforces this regardless — this only saves a wasted 403.
 */
function RequireAdmin() {
  const { isAdmin } = useAuth();

  if (!isAdmin) {
    return (
      <Container className="py-5">
        <Alert variant="warning" className="mx-auto" style={{ maxWidth: 560 }}>
          <Alert.Heading className="h5">Administrators only</Alert.Heading>
          <p className="mb-2">
            Managing members and invitations needs administrator access to this
            organization. Ask an administrator if you need it.
          </p>
          <Link to="/">Back to your process maps</Link>
        </Alert>
      </Container>
    );
  }

  return <Outlet />;
}

export default RequireAdmin;
