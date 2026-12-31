import { useState } from 'react';
import { Alert, Button, Card, Col, Container, Form, Row } from 'react-bootstrap';
import AuthBrand from '../components/AuthBrand';
import { Link, useSearchParams } from 'react-router-dom';
import { authApi } from '../services/api';

const MIN_PASSWORD_LENGTH = 8;

function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mismatch = confirm.length > 0 && password !== confirm;
  const canSubmit = password.length >= MIN_PASSWORD_LENGTH && !mismatch;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setError(null);
    try {
      await authApi.resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset the password');
      setSubmitting(false);
    }
  };

  if (!token) {
    return (
      <Container className="auth-page py-5">
        <Alert variant="danger" className="mx-auto" style={{ maxWidth: 480 }}>
          That reset link is incomplete. <Link to="/forgot-password">Request a new one</Link>.
        </Alert>
      </Container>
    );
  }

  return (
    <Container className="auth-page py-5">
      <Row className="justify-content-center">
        <Col md={6} lg={4}>
          <Card>
            <Card.Body>
              <AuthBrand />
              <h2 className="h4 text-center mb-4">Choose a new password</h2>

              {error && <Alert variant="danger">{error}</Alert>}

              {done ? (
                <>
                  <Alert variant="success">
                    Password updated. Any other devices have been signed out.
                  </Alert>
                  <div className="text-center">
                    <Link to="/login">Sign in</Link>
                  </div>
                </>
              ) : (
                <Form onSubmit={handleSubmit}>
                  <Form.Group className="mb-3" controlId="reset-password">
                    <Form.Label>New password</Form.Label>
                    <Form.Control
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                      required
                    />
                    <Form.Text muted>
                      At least {MIN_PASSWORD_LENGTH} characters.
                    </Form.Text>
                  </Form.Group>

                  <Form.Group className="mb-3" controlId="reset-confirm">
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
                    type="submit"
                    variant="primary"
                    className="w-100"
                    disabled={submitting || !canSubmit}
                  >
                    {submitting ? 'Saving…' : 'Set new password'}
                  </Button>
                </Form>
              )}
            </Card.Body>
          </Card>
        </Col>
      </Row>
    </Container>
  );
}

export default ResetPassword;
