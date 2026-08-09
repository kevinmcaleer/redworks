import { Alert, Container } from 'react-bootstrap';
import { Link } from 'react-router-dom';

/**
 * Shown for any address the router does not recognise.
 *
 * Without it an unmatched path renders nothing at all — a blank white page.
 * That matters most for the links people arrive on from email: a truncated
 * verification or invitation link should say something rather than look like
 * the site is broken.
 */
function NotFound() {
  return (
    <Container className="py-5">
      <Alert variant="warning" className="mx-auto" style={{ maxWidth: 560 }}>
        <Alert.Heading className="h5">Page not found</Alert.Heading>
        <p className="mb-2">
          There is nothing at this address. If you followed a link from an
          email, it may have been broken across lines — try copying the whole
          address into the bar.
        </p>
        <Link to="/">Back to your process maps</Link>
      </Alert>
    </Container>
  );
}

export default NotFound;
