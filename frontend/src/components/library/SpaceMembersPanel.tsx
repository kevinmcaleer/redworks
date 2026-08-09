import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Form, Offcanvas, Table } from 'react-bootstrap';
import {
  groupsApi,
  organizationsApi,
  spacesApi,
  type Group,
  type Member,
  type Space,
  type SpaceMemberEntry,
} from '../../services/api';

interface Row extends SpaceMemberEntry {
  label: string;
}

const PRIVILEGES: { key: keyof SpaceMemberEntry; label: string }[] = [
  { key: 'blueprint_processes', label: 'Blueprint Processes' },
  { key: 'compose_decisions', label: 'Compose Decisions' },
  { key: 'edit_space', label: 'Edit Space' },
  { key: 'manage_space', label: 'Manage Space' },
];

/**
 * A space's participants: who is in, and with which named privileges.
 *
 * Users, groups, and the builtin everyone-of-a-kind groups all grant the same
 * way; the difference is only how the subject is named.
 */
function SpaceMembersPanel({ space, onClose }: { space: Space; onClose: () => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [people, setPeople] = useState<Member[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [subject, setSubject] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(
    () =>
      Promise.all([
        spacesApi.members(space.id),
        organizationsApi.members(),
        groupsApi.list(),
      ])
        .then(([memberRows, orgMembers, groupList]) => {
          setRows(
            memberRows.map((row) => ({
              user_id: row.user_id,
              team_id: row.team_id,
              builtin_group: row.builtin_group,
              blueprint_processes: row.blueprint_processes,
              compose_decisions: row.compose_decisions,
              edit_space: row.edit_space,
              manage_space: row.manage_space,
              label: row.label,
            }))
          );
          setPeople(orgMembers);
          setGroups(groupList);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Participants could not load');
        }),
    [space.id]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (next: Row[]) => {
    setError(null);
    try {
      await spacesApi.setMembers(
        space.id,
        next.map(({ label: _label, ...entry }) => entry)
      );
      setRows(next);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That was refused');
    }
  };

  const add = () => {
    if (!subject) return;
    const [kind, id] = subject.split(':');
    const base = {
      blueprint_processes: true,
      compose_decisions: false,
      edit_space: false,
      manage_space: false,
    };
    let row: Row | null = null;
    if (kind === 'user') {
      const person = people.find((entry) => entry.user_id === id);
      if (person) {
        row = { ...base, user_id: id, label: person.display_name || person.email };
      }
    } else if (kind === 'group') {
      const group = groups.find((entry) => entry.id === id);
      if (group) row = { ...base, team_id: id, label: group.name };
    } else if (kind === 'builtin') {
      row = {
        ...base,
        builtin_group: id,
        label: id === 'all_editors' ? 'All editors' : 'All admins',
      };
    }
    if (row) {
      setSubject('');
      void save([...rows, row]);
    }
  };

  return (
    <Offcanvas show onHide={onClose} placement="end" style={{ width: 560 }}>
      <Offcanvas.Header closeButton>
        <Offcanvas.Title>
          Participants — {space.name}
          {saved && <span className="text-success small ms-2">Saved</span>}
        </Offcanvas.Title>
      </Offcanvas.Header>
      <Offcanvas.Body>
        {error && (
          <Alert variant="danger" dismissible onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        <p className="text-muted small">
          Rows inherited from parent spaces appear here too; edits replace this
          space's own rows. A space with no rows at all is open to the whole
          organisation.
        </p>

        <Table size="sm" className="align-middle">
          <thead>
            <tr>
              <th>Who</th>
              {PRIVILEGES.map((privilege) => (
                <th key={privilege.key} className="small">
                  {privilege.label}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                <td>{row.label}</td>
                {PRIVILEGES.map((privilege) => (
                  <td key={privilege.key}>
                    <Form.Check
                      aria-label={`${privilege.label} for ${row.label}`}
                      checked={Boolean(row[privilege.key])}
                      onChange={(event) =>
                        void save(
                          rows.map((entry, at) =>
                            at === index
                              ? { ...entry, [privilege.key]: event.target.checked }
                              : entry
                          )
                        )
                      }
                    />
                  </td>
                ))}
                <td>
                  <Button
                    variant="link"
                    size="sm"
                    className="text-danger"
                    aria-label={`Remove ${row.label}`}
                    onClick={() => void save(rows.filter((_, at) => at !== index))}
                  >
                    ×
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>

        <div className="d-flex gap-2">
          <Form.Select
            size="sm"
            aria-label="Add participant"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          >
            <option value="">Add a participant…</option>
            <optgroup label="Builtin groups">
              <option value="builtin:all_editors">All editors</option>
              <option value="builtin:all_admins">All admins</option>
            </optgroup>
            <optgroup label="Groups">
              {groups.map((group) => (
                <option key={group.id} value={`group:${group.id}`}>
                  {group.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="People">
              {people.map((person) => (
                <option key={person.user_id} value={`user:${person.user_id}`}>
                  {person.display_name || person.email}
                </option>
              ))}
            </optgroup>
          </Form.Select>
          <Button size="sm" onClick={add} disabled={!subject}>
            Add
          </Button>
        </div>
      </Offcanvas.Body>
    </Offcanvas>
  );
}

export default SpaceMembersPanel;
