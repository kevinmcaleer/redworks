import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Form, Modal, Table } from 'react-bootstrap';
import {
  groupsApi,
  organizationsApi,
  type Group,
  type GroupMember,
  type Member,
} from '../../services/api';

/**
 * User groups: access granted to a role in the organisation chart rather than
 * a list of names that goes stale. Grant "Finance" on a space and every
 * member has it; remove someone from Finance and it is revoked everywhere.
 */
function GroupAdmin() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<Group | null>(null);
  const [editing, setEditing] = useState<Group | null>(null);

  const load = useCallback(
    () =>
      groupsApi
        .list()
        .then(setGroups)
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Groups could not load');
        }),
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  const apply = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That was refused');
    }
  };

  return (
    <Card className="mb-4">
      <Card.Header>User groups</Card.Header>
      <Card.Body className="pb-0">
        <p className="text-muted small mb-2">
          Grant spaces to a group and membership decides access: adding someone
          grants everything the group has, removing them revokes it everywhere.
        </p>
        {error && (
          <Alert variant="danger" dismissible onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
      </Card.Body>

      <Table hover className="mb-0 align-middle">
        <tbody>
          {groups.map((group) => (
            <tr key={group.id}>
              <td>
                <strong>{group.name}</strong>
                {group.description && (
                  <div className="small text-muted">{group.description}</div>
                )}
              </td>
              <td>
                <Badge bg="light" text="dark">
                  {group.member_count} {group.member_count === 1 ? 'member' : 'members'}
                </Badge>
              </td>
              <td className="text-end">
                <Button
                  variant="outline-secondary"
                  size="sm"
                  className="me-2"
                  onClick={() => setEditing(group)}
                >
                  Edit
                </Button>
                <Button
                  variant="outline-secondary"
                  size="sm"
                  className="me-2"
                  onClick={() => setOpen(group)}
                >
                  Members
                </Button>
                <Button
                  variant="outline-danger"
                  size="sm"
                  onClick={() => void apply(() => groupsApi.remove(group.id))}
                >
                  Delete
                </Button>
              </td>
            </tr>
          ))}
          {groups.length === 0 && (
            <tr>
              <td className="text-muted">No groups yet.</td>
            </tr>
          )}
        </tbody>
      </Table>

      <Card.Body className="border-top">
        <Form
          className="d-flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            const wanted = name.trim();
            setName('');
            void apply(() => groupsApi.create(wanted));
          }}
        >
          <Form.Control
            size="sm"
            placeholder="New group, e.g. Finance"
            aria-label="New group name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={!name.trim()}>
            Add group
          </Button>
        </Form>
      </Card.Body>

      {editing && (
        <GroupEditModal
          group={editing}
          onClose={() => setEditing(null)}
          onSave={async (values) => {
            setEditing(null);
            await apply(() =>
              groupsApi.update(editing.id, values.name, values.description)
            );
          }}
        />
      )}
      {open && <GroupMembersModal group={open} onClose={() => setOpen(null)} onChanged={load} />}
    </Card>
  );
}

/**
 * Rename a group, or say what it is for.
 *
 * The description is only editable here. It is worth having: "Finance" tells
 * whoever grants a space nothing about who is in it, and a group is granted
 * once and lived with for a long time afterwards.
 */
function GroupEditModal({
  group,
  onClose,
  onSave,
}: {
  group: Group;
  onClose: () => void;
  onSave: (values: { name: string; description: string }) => void;
}) {
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? '');

  return (
    <Modal show onHide={onClose}>
      <Form
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          onSave({ name: name.trim(), description: description.trim() });
        }}
      >
        <Modal.Header closeButton>
          <Modal.Title>Edit group</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Form.Group className="mb-3">
            <Form.Label>Name</Form.Label>
            <Form.Control
              autoFocus
              aria-label="Group name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Form.Group>
          <Form.Group>
            <Form.Label>Description</Form.Label>
            <Form.Control
              as="textarea"
              rows={2}
              placeholder="Who is in it, and what they are trusted with"
              aria-label="Group description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Form.Group>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="outline-secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!name.trim()}>
            Save
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}

function GroupMembersModal({
  group,
  onClose,
  onChanged,
}: {
  group: Group;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [people, setPeople] = useState<Member[]>([]);
  const [picked, setPicked] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      Promise.all([groupsApi.members(group.id), organizationsApi.members()])
        .then(([memberList, orgMembers]) => {
          setMembers(memberList);
          setPeople(orgMembers);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Members could not load');
        }),
    [group.id]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const inGroup = new Set(members.map((member) => member.user_id));

  return (
    <Modal show onHide={onClose}>
      <Modal.Header closeButton>
        <Modal.Title>{group.name}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger">{error}</Alert>}
        <ul className="list-unstyled">
          {members.map((member) => (
            <li key={member.user_id} className="d-flex align-items-center py-1">
              {member.display_name || member.email}
              <Button
                variant="link"
                size="sm"
                className="text-danger ms-auto"
                aria-label={`Remove ${member.email} from ${group.name}`}
                onClick={() =>
                  void groupsApi
                    .removeMember(group.id, member.user_id)
                    .then(load)
                    .then(onChanged)
                }
              >
                Remove
              </Button>
            </li>
          ))}
          {members.length === 0 && <li className="text-muted small">Nobody yet.</li>}
        </ul>
        <div className="d-flex gap-2">
          <Form.Select
            size="sm"
            aria-label="Add member"
            value={picked}
            onChange={(event) => setPicked(event.target.value)}
          >
            <option value="">Add someone…</option>
            {people
              .filter((person) => !inGroup.has(person.user_id))
              .map((person) => (
                <option key={person.user_id} value={person.user_id}>
                  {person.display_name || person.email}
                </option>
              ))}
          </Form.Select>
          <Button
            size="sm"
            disabled={!picked}
            onClick={() => {
              const wanted = picked;
              setPicked('');
              void groupsApi.addMember(group.id, wanted).then(load).then(onChanged);
            }}
          >
            Add
          </Button>
        </div>
      </Modal.Body>
    </Modal>
  );
}

export default GroupAdmin;
