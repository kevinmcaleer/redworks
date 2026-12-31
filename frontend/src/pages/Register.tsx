import { useState } from 'react';
import { Alert, Button, Card, Col, Container, Form, Row } from 'react-bootstrap';
import AuthBrand from '../components/AuthBrand';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

const MIN_PASSWORD_LENGTH = 8;

function Register() {
  const navigate = useNavigate();
  const { signUp } = useAuth();

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Checked here as well as on the server so the feedback is immediate.
  const mismatch = confirm.length > 0 && password !== confirm;
  const tooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH;
  const canSubmit =
    email.length > 0 && password.length >= MIN_PASSWORD_LENGTH && !mismatch;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setError(null);
    try {
      await signUp(email, password, displayName.trim() || undefined);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the account');
      setSubmitting(false);
    }
  };

  return (
    <Container className="auth-page py-5">
      <Row className="justify-content-center">
        <Col md={6} lg={5}>
          <Card>
            <Card.Body>
              <AuthBrand />
              <h2 className="text-center mb-4">Create an account</h2>

              {error && (
                <Alert variant="danger" dismissible onClose={() => setError(null)}>
                  {error}
                </Alert>
              )}

              <Form onSubmit={handleSubmit}>
                <Form.Group className="mb-3" controlId="register-email">
                  <Form.Label>Email</Form.Label>
                  <Form.Control
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                    required
                  />
                </Form.Group>

                <Form.Group className="mb-3" controlId="register-name">
                  <Form.Label>
                    Name <span className="text-muted">(optional)</span>
                  </Form.Label>
                  <Form.Control
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    autoComplete="name"
                  />
                </Form.Group>

                <Form.Group className="mb-3" controlId="register-password">
                  <Form.Label>Password</Form.Label>
                  <Form.Control
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    isInvalid={tooShort}
                    required
                  />
                  <Form.Control.Feedback type="invalid">
                    Use at least {MIN_PASSWORD_LENGTH} characters
                  </Form.Control.Feedback>
                </Form.Group>

                <Form.Group className="mb-3" controlId="register-confirm">
                  <Form.Label>Confirm password</Form.Label>
                  <Form.Control
                    type="password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    autoComplete="new-password"
                    isInvalid={mismatch}
                    required
                  />
                  <Form.Control.Feedback type="invalid">
                    Those passwords do not match
                  </Form.Control.Feedback>
                </Form.Group>

                <Button
                  variant="primary"
                  type="submit"
                  className="w-100"
                  disabled={submitting || !canSubmit}
                >
                  {submitting ? 'Creating…' : 'Create account'}
                </Button>
              </Form>

              <p className="text-center mt-3 mb-0">
                Already have an account? <Link to="/login">Sign in</Link>
              </p>
            </Card.Body>
          </Card>
        </Col>
      </Row>
    </Container>
  );
}

export default Register;
