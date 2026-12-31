import { useEffect, useState } from 'react';
import { Alert, Button, Card, Col, Container, Row, Spinner } from 'react-bootstrap';
import AuthBrand from '../components/AuthBrand';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { organizationsApi, type InvitationPreview } from '../services/api';
import { useAuth } from '../hooks/useAuth';

type State = 'loading' | 'ready' | 'invalid' | 'accepted';

function AcceptInvite() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const navigate = useNavigate();
  const { user, loading: authLoading, refreshUser } = useAuth();

  // A missing token is knowable before rendering, so it is initial state
  // rather than something an effect discovers and sets.
  const [state, setState] = useState<State>(token ? 'loading' : 'invalid');
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    if (!token) return;

    // Written as a promise chain rather than an awaited call so every setState
    // provably happens in a callback, not synchronously in the effect body.
    void organizationsApi
      .previewInvitation(token)
      .then((result) => {
        setPreview(result);
        setState(result.valid ? 'ready' : 'invalid');
      })
      .catch(() => setState('invalid'));
  }, [token]);

  const accept = async () => {
    setAccepting(true);
    setError(null);
    try {
      await organizationsApi.acceptInvitation(token);
      // The user's organization and role have just changed.
      await refreshUser();
      setState('accepted');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept the invitation');
      setAccepting(false);
    }
  };

  const body = () => {
    if (state === 'loading' || authLoading) {
      return (
        <div role="status">
          <Spinner animation="border" />
          <p className="text-muted mt-2 mb-0">Checking the invitation…</p>
        </div>
      );
    }

    if (state === 'invalid') {
      return (
        <>
          <Alert variant="danger">
            That invitation is invalid, already used, or has expired. Ask whoever
            invited you to send a new one.
          </Alert>
          <Link to="/">Back to Redworks</Link>
        </>
      );
    }

    if (state === 'accepted') {
      return (
        <>
          <Alert variant="success">
            You have joined {preview?.organization_name}.
          </Alert>
          <Button variant="primary" onClick={() => navigate('/')}>
            Go to your process maps
          </Button>
        </>
      );
    }

    // Valid, but nobody is signed in yet. The invitation is bound to its
    // address, so say which one before sending them away to sign in.
    if (!user) {
      return (
        <>
          <p>
            You have been invited to join <strong>{preview?.organization_name}</strong> as
            a <strong>{preview?.role}</strong>.
          </p>
          <Alert variant="info">
            Sign in as <strong>{preview?.email}</strong> to accept, or create an
            account with that address.
          </Alert>
          <div className="d-grid gap-2">
            <Button
              variant="primary"
              onClick={() =>
                navigate('/login', { state: { from: `/accept-invite?token=${token}` } })
              }
            >
              Sign in
            </Button>
            <Button variant="outline-secondary" onClick={() => navigate('/register')}>
              Create an account
            </Button>
          </div>
        </>
      );
    }

    const addressMatches = user.email === preview?.email;

    return (
      <>
        <p>
          You have been invited to join <strong>{preview?.organization_name}</strong> as
          a <strong>{preview?.role}</strong>.
        </p>

        {error && <Alert variant="danger">{error}</Alert>}

        {addressMatches ? (
          <Button
            variant="primary"
            className="w-100"
            onClick={() => void accept()}
            disabled={accepting}
          >
            {accepting ? 'Joining…' : `Join ${preview?.organization_name}`}
          </Button>
        ) : (
          <Alert variant="warning" className="mb-0">
            This invitation was sent to <strong>{preview?.email}</strong>, but you are
            signed in as <strong>{user.email}</strong>. Sign in with the invited
            address to accept it.
          </Alert>
        )}
      </>
    );
  };

  return (
    <Container className="auth-page py-5">
      <Row className="justify-content-center">
        <Col md={7} lg={5}>
          <Card>
            <Card.Body className="text-center">
              <AuthBrand />
              <h2 className="h4 mb-4">Invitation</h2>
              {body()}
            </Card.Body>
          </Card>
        </Col>
      </Row>
    </Container>
  );
}

export default AcceptInvite;
