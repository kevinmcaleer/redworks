import { Alert, Container } from 'react-bootstrap';

/**
 * The Documentation view, which Roadmap 11 (#31) fills in.
 *
 * It exists now because the blueprint is three linked views and a switcher
 * with a missing third tab is a worse answer than one that says what is
 * coming. The properties, glossary terms and generated write-up that belong
 * here all depend on element documentation, which does not exist yet.
 */
function DocumentationView() {
  return (
    <Container className="py-5">
      <Alert variant="light" className="border mx-auto" style={{ maxWidth: 620 }}>
        <Alert.Heading className="h5">Documentation</Alert.Heading>
        <p className="mb-0 text-muted">
          The written record of this process — element properties, glossary
          terms and the generated document — arrives with Roadmap 11. Capture
          the process in the Discovery Map first; this view describes what you
          captured.
        </p>
      </Alert>
    </Container>
  );
}

export default DocumentationView;
