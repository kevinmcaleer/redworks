import { useState } from 'react';
import { Alert, Button, Card, Col, Container, Form, Row } from 'react-bootstrap';
import AuthBrand from '../components/AuthBrand';
import { Link } from 'react-router-dom';
import { authApi } from '../services/api';

function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      // The server answers the same way whether or not the address exists, so
      // this page must not imply otherwise.
      const result = await authApi.forgotPassword(email);
      setSent(result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the email');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Container className="auth-page py-5">
      <Row className="justify-content-center">
        <Col md={6} lg={4}>
          <Card>
            <Card.Body>
              <AuthBrand />
              <h2 className="h4 text-center mb-4">Reset your password</h2>

              {error && <Alert variant="danger">{error}</Alert>}

              {sent ? (
                <>
                  <Alert variant="success">{sent}</Alert>
                  <div className="text-center">
                    <Link to="/login">Back to sign in</Link>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-muted small">
                    Enter your address and we will send a link to choose a new
                    password.
                  </p>
                  <Form onSubmit={handleSubmit}>
                    <Form.Group className="mb-3" controlId="forgot-email">
                      <Form.Label>Email</Form.Label>
                      <Form.Control
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        autoComplete="username"
                        required
                      />
                    </Form.Group>
                    <Button
                      type="submit"
                      variant="primary"
                      className="w-100"
                      disabled={submitting || !email}
                    >
                      {submitting ? 'Sending…' : 'Send reset link'}
                    </Button>
                  </Form>
                  <p className="text-center mt-3 mb-0">
                    <Link to="/login">Back to sign in</Link>
                  </p>
                </>
              )}
            </Card.Body>
          </Card>
        </Col>
      </Row>
    </Container>
  );
}

export default ForgotPassword;
