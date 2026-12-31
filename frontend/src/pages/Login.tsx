import { useState } from 'react';
import { Alert, Button, Card, Col, Container, Form, Row } from 'react-bootstrap';
import AuthBrand from '../components/AuthBrand';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';

function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { signIn } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // An OAuth round trip reports failure by sending the browser back here.
  const [error, setError] = useState<string | null>(searchParams.get('error'));

  const destination = (location.state as { from?: string } | null)?.from ?? '/';

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await signIn(email, password);
      navigate(destination, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in');
      setSubmitting(false);
    }
  };

  const startOAuth = (provider: 'google' | 'microsoft') => {
    // A full navigation, not fetch: the provider renders its own consent page.
    window.location.href = authApi.oauthUrl(provider);
  };

  return (
    <Container className="auth-page py-5">
      <Row className="justify-content-center">
        <Col md={6} lg={4}>
          <Card>
            <Card.Body>
              <AuthBrand />
              <h1 className="h4 text-center mb-4">Welcome back</h1>

              {error && (
                <Alert variant="danger" dismissible onClose={() => setError(null)}>
                  {error}
                </Alert>
              )}

              <Form onSubmit={handleSubmit}>
                <Form.Group className="mb-3" controlId="email">
                  <Form.Label>Email</Form.Label>
                  <Form.Control
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                    required
                  />
                </Form.Group>
                <Form.Group className="mb-3" controlId="password">
                  <Form.Label>Password</Form.Label>
                  <Form.Control
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </Form.Group>
                <Button
                  variant="primary"
                  type="submit"
                  className="w-100 mb-3"
                  disabled={submitting}
                >
                  {submitting ? 'Signing in…' : 'Sign In'}
                </Button>
              </Form>

              <div className="text-center mb-3">
                <Link to="/forgot-password">Forgotten your password?</Link>
              </div>

              <hr />

              <div className="d-grid gap-2">
                <Button variant="outline-dark" onClick={() => startOAuth('google')}>
                  Sign in with Google
                </Button>
                <Button variant="outline-dark" onClick={() => startOAuth('microsoft')}>
                  Sign in with Microsoft
                </Button>
              </div>

              <p className="text-center mt-3 mb-0">
                <Link to="/register">Create an account</Link>
              </p>
            </Card.Body>
          </Card>
        </Col>
      </Row>
    </Container>
  );
}

export default Login;
