import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Container,
  Form,
  Modal,
  Row,
  Spinner,
  Table,
} from 'react-bootstrap';
import {
  ROLE_DESCRIPTIONS,
  organizationsApi,
  type Invitation,
  type Member,
  type OrganizationSummary,
  type Role,
} from '../services/api';
import { useAuth } from '../hooks/useAuth';
import GroupAdmin from '../components/admin/GroupAdmin';
import PropertyAdmin from '../components/admin/PropertyAdmin';

const ROLES: Role[] = ['editor', 'contributor', 'viewer'];

/** "an editor", "a viewer". The role names are fixed, so first letter is enough. */
function withArticle(role: string): string {
  return `${'aeiou'.includes(role[0]) ? 'an' : 'a'} ${role}`;
}

function statusVariant(status: Invitation['status']): string {
  if (status === 'pending') return 'primary';
  if (status === 'accepted') return 'success';
  return 'secondary';
}

function Admin() {
  const { user, refreshUser } = useAuth();

  const [organization, setOrganization] = useState<OrganizationSummary | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Role>('editor');
  const [inviting, setInviting] = useState(false);

  const [removing, setRemoving] = useState<Member | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [org, memberList, inviteList] = await Promise.all([
        organizationsApi.current(),
        organizationsApi.members(),
        organizationsApi.invitations(),
      ]);
      setOrganization(org);
      setMembers(memberList);
      setInvitations(inviteList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the organization');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs a change, then reloads so the table always shows the server's truth. */
  const apply = async (action: () => Promise<unknown>, success: string) => {
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(success);
      await load();
      // The caller may have changed their own role or admin flag.
      await refreshUser();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That change was refused');
    }
  };

  const handleInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!inviteEmail.trim()) return;

    setInviting(true);
    await apply(
      () => organizationsApi.invite(inviteEmail.trim(), inviteRole),
      `Invitation sent to ${inviteEmail.trim()}`
    );
    setInviteEmail('');
    setInviting(false);
  };

  if (loading) {
    return (
      <Container className="py-5 text-center" role="status">
        <Spinner animation="border" />
        <p className="text-muted mt-2 mb-0">Loading the organization…</p>
      </Container>
    );
  }

  return (
    <Container className="py-4">
      <Row className="mb-4">
        <Col>
          <h1>{organization?.name ?? 'Organization'}</h1>
          <p className="text-muted mb-0">
            Members, roles, invitations and details properties
          </p>
        </Col>
      </Row>

      {error && (
        <Alert variant="danger" dismissible onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {notice && (
        <Alert variant="success" dismissible onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}

      <Card className="mb-4">
        <Card.Header>Members</Card.Header>
        <Table responsive hover className="mb-0 align-middle">
          <thead>
            <tr>
              <th>Person</th>
              <th>Role</th>
              <th>Administrator</th>
              <th>Status</th>
              <th className="text-end">Actions</th>
            </tr>
          </thead>
          <tbody>
            {members.map((member) => {
              const isSelf = member.user_id === user?.id;
              return (
                <tr key={member.user_id}>
                  <td>
                    <div>{member.display_name || member.email}</div>
                    {member.display_name && (
                      <small className="text-muted">{member.email}</small>
                    )}
                    {isSelf && (
                      <Badge bg="light" text="dark" className="ms-2">
                        you
                      </Badge>
                    )}
                  </td>
                  <td style={{ minWidth: 190 }}>
                    <Form.Select
                      size="sm"
                      value={member.role}
                      aria-label={`Role for ${member.email}`}
                      onChange={(e) =>
                        void apply(
                          () =>
                            organizationsApi.updateMember(member.user_id, {
                              role: e.target.value as Role,
                            }),
                          `${member.email} is now ${withArticle(e.target.value)}`
                        )
                      }
                    >
                      {ROLES.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </Form.Select>
                    <Form.Text muted>{ROLE_DESCRIPTIONS[member.role]}</Form.Text>
                  </td>
                  <td>
                    <Form.Check
                      type="switch"
                      checked={member.is_admin}
                      aria-label={`Administrator for ${member.email}`}
                      onChange={(e) =>
                        void apply(
                          () =>
                            organizationsApi.updateMember(member.user_id, {
                              is_admin: e.target.checked,
                            }),
                          e.target.checked
                            ? `${member.email} can now administer the organization`
                            : `${member.email} is no longer an administrator`
                        )
                      }
                    />
                  </td>
                  <td>
                    {!member.is_active ? (
                      <Badge bg="danger">Deactivated</Badge>
                    ) : member.email_verified ? (
                      <Badge bg="success">Active</Badge>
                    ) : (
                      <Badge bg="warning text-dark">Unconfirmed</Badge>
                    )}
                  </td>
                  <td className="text-end">
                    <Button
                      variant={member.is_active ? 'outline-warning' : 'outline-success'}
                      size="sm"
                      className="me-2"
                      onClick={() =>
                        void apply(
                          () =>
                            organizationsApi.updateMember(member.user_id, {
                              is_active: !member.is_active,
                            }),
                          member.is_active
                            ? `${member.email} can no longer sign in`
                            : `${member.email} can sign in again`
                        )
                      }
                    >
                      {member.is_active ? 'Deactivate' : 'Reactivate'}
                    </Button>
                    <Button
                      variant="outline-danger"
                      size="sm"
                      onClick={() => setRemoving(member)}
                    >
                      Remove
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>

      <Card className="mb-4">
        <Card.Header>Invite someone</Card.Header>
        <Card.Body>
          <Form onSubmit={handleInvite}>
            <Row className="g-2 align-items-end">
              <Col md={5}>
                <Form.Group controlId="invite-email">
                  <Form.Label>Email</Form.Label>
                  <Form.Control
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="colleague@example.com"
                    required
                  />
                </Form.Group>
              </Col>
              <Col md={4}>
                <Form.Group controlId="invite-role">
                  <Form.Label>Role</Form.Label>
                  <Form.Select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as Role)}
                  >
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {role} — {ROLE_DESCRIPTIONS[role]}
                      </option>
                    ))}
                  </Form.Select>
                </Form.Group>
              </Col>
              <Col md={3}>
                <Button
                  type="submit"
                  variant="primary"
                  className="w-100"
                  disabled={inviting || !inviteEmail.trim()}
                >
                  {inviting ? 'Sending…' : 'Send invitation'}
                </Button>
              </Col>
            </Row>
          </Form>
        </Card.Body>
      </Card>

      <GroupAdmin />

      <PropertyAdmin />

      <Card>
        <Card.Header>Invitations</Card.Header>
        {invitations.length === 0 ? (
          <Card.Body className="text-muted">No invitations yet.</Card.Body>
        ) : (
          <Table responsive hover className="mb-0 align-middle">
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th className="text-end">Actions</th>
              </tr>
            </thead>
            <tbody>
              {invitations.map((invitation) => (
                <tr key={invitation.id}>
                  <td>{invitation.email}</td>
                  <td>{invitation.role}</td>
                  <td>
                    <Badge bg={statusVariant(invitation.status)}>
                      {invitation.status}
                    </Badge>
                  </td>
                  <td className="text-end">
                    {invitation.status === 'pending' && (
                      <Button
                        variant="outline-secondary"
                        size="sm"
                        onClick={() =>
                          void apply(
                            () => organizationsApi.revokeInvitation(invitation.id),
                            `Invitation to ${invitation.email} revoked`
                          )
                        }
                      >
                        Revoke
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Modal show={removing !== null} onHide={() => setRemoving(null)}>
        <Modal.Header closeButton>
          <Modal.Title>Remove member</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          Remove <strong>{removing?.email}</strong> from this organization? Their
          Redworks account stays, but they lose access to its process maps.
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setRemoving(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const target = removing;
              setRemoving(null);
              if (target) {
                void apply(
                  () => organizationsApi.removeMember(target.user_id),
                  `${target.email} removed`
                );
              }
            }}
          >
            Remove
          </Button>
        </Modal.Footer>
      </Modal>
    </Container>
  );
}

export default Admin;
