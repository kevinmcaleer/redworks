import { useEffect, useRef, useState } from 'react';
import { Alert, Card, Col, Container, Row, Spinner } from 'react-bootstrap';
import AuthBrand from '../components/AuthBrand';
import { Link, useSearchParams } from 'react-router-dom';
import { authApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';

type State = 'working' | 'done' | 'failed';

function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const { refreshUser } = useAuth();

  const [state, setState] = useState<State>(token ? 'working' : 'failed');
  const [message, setMessage] = useState<string>(
    token ? '' : 'That confirmation link is incomplete.'
  );
  // The token is single-use, so React's development double-render must not
  // spend it twice and report the second attempt as a failure.
  const attempted = useRef(false);

  useEffect(() => {
    if (!token || attempted.current) return;
    attempted.current = true;

    void authApi
      .verifyEmail(token)
      .then(async (result) => {
        setMessage(result.message);
        setState('done');
        // The signed-in user's verified flag has just changed.
        await refreshUser();
      })
      .catch((err) => {
        setMessage(
          err instanceof Error ? err.message : 'Could not confirm that address'
        );
        setState('failed');
      });
  }, [token, refreshUser]);

  return (
    <Container className="auth-page py-5">
      <Row className="justify-content-center">
        <Col md={6} lg={5}>
          <Card>
            <Card.Body className="text-center">
              <AuthBrand />
              <h2 className="h4 mb-4">Confirming your address</h2>

              {state === 'working' && (
                <div role="status">
                  <Spinner animation="border" />
                  <p className="text-muted mt-2 mb-0">One moment…</p>
                </div>
              )}

              {state === 'done' && (
                <>
                  <Alert variant="success">{message}</Alert>
                  <Link to="/">Go to your process maps</Link>
                </>
              )}

              {state === 'failed' && (
                <>
                  <Alert variant="danger">{message}</Alert>
                  <Link to="/">Back to Redworks</Link>
                </>
              )}
            </Card.Body>
          </Card>
        </Col>
      </Row>
    </Container>
  );
}

export default VerifyEmail;
