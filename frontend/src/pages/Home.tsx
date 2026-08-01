import { Container, Row, Col, Card, Button } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';

function Home() {
  const navigate = useNavigate();

  const demoMaps = [
    { id: '1', name: 'Customer Onboarding', status: 'draft', updated: '2 hours ago' },
    { id: '2', name: 'Order Fulfillment', status: 'published', updated: '1 day ago' },
    { id: '3', name: 'Support Ticket Flow', status: 'draft', updated: '3 days ago' },
  ];

  return (
    <Container className="py-4">
      <Row className="mb-4">
        <Col>
          <h1>Process Maps</h1>
          <p className="text-muted">Create and manage your business process maps</p>
        </Col>
        <Col xs="auto">
          <Button variant="primary" onClick={() => navigate('/maps/new')}>
            New Map
          </Button>
        </Col>
      </Row>

      <Row>
        {demoMaps.map((map) => (
          <Col md={4} key={map.id} className="mb-4">
            <Card>
              <Card.Body>
                <Card.Title>{map.name}</Card.Title>
                <Card.Text>
                  <span className={`badge bg-${map.status === 'published' ? 'success' : 'secondary'}`}>
                    {map.status}
                  </span>
                  <small className="text-muted ms-2">Updated {map.updated}</small>
                </Card.Text>
                <Button
                  variant="outline-primary"
                  size="sm"
                  onClick={() => navigate(`/maps/${map.id}`)}
                >
                  Open
                </Button>
              </Card.Body>
            </Card>
          </Col>
        ))}
      </Row>
    </Container>
  );
}

export default Home;
