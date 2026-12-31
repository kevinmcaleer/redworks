import { useEffect, useState } from 'react';
import { Alert, Button, Form, Modal, NavDropdown } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { organizationsApi, type OrganizationChoice } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { loadPage } from '../utils/pageLoad';

/**
 * Which organisation you are working in, and the others you belong to.
 *
 * Changing it loads the app afresh: every process, system and role on screen
 * belongs to the one being left, and so does the live connection.
 */
function OrganizationSwitcher() {
  const { user, isAdmin, isVerified } = useAuth();
  const [choices, setChoices] = useState<OrganizationChoice[]>([]);
  const [naming, setNaming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    organizationsApi
      .mine()
      .then((found) => {
        if (!cancelled) setChoices(found);
      })
      // Without the list the current organisation still works.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!user?.organization_name) return null;

  const switchTo = async (choice: OrganizationChoice) => {
    if (choice.is_current) return;
    await organizationsApi.switchTo(choice.id);
    loadPage('/');
  };

  return (
    <>
      <NavDropdown
        className="organization-switcher"
        id="organization-dropdown"
        title={user.organization_name}
      >
        {choices.map((choice) => (
          <NavDropdown.Item
            key={choice.id}
            active={choice.is_current}
            onClick={() => void switchTo(choice)}
          >
            {choice.name}
          </NavDropdown.Item>
        ))}
        {choices.length > 0 && <NavDropdown.Divider />}
        {isAdmin && (
          <NavDropdown.Item as={Link} to="/admin">
            Add people
          </NavDropdown.Item>
        )}
        {isVerified && (
          <NavDropdown.Item onClick={() => setNaming(true)}>
            New organisation
          </NavDropdown.Item>
        )}
      </NavDropdown>
      {naming && <NewOrganization onClose={() => setNaming(false)} />}
    </>
  );
}

function NewOrganization({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await organizationsApi.create(name.trim());
      loadPage('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the organisation');
    }
  };

  return (
    <Modal show onHide={onClose}>
      <Form onSubmit={(event) => void create(event)}>
        <Modal.Header closeButton>
          <Modal.Title>New organisation</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {error && <Alert variant="danger">{error}</Alert>}
          <Form.Group controlId="organization-name">
            <Form.Label>Name</Form.Label>
            <Form.Control
              autoFocus
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
            <Form.Text>
              It starts empty, with its own processes, systems, roles and people.
            </Form.Text>
          </Form.Group>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!name.trim()}>
            Create
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}

export default OrganizationSwitcher;
