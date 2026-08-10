/** @vitest-environment jsdom */
/**
 * A space's participants.
 *
 * Every change writes the whole row set back in one PUT, so what these tests
 * check is the payload: that granting a privilege, removing a row or adding a
 * subject each send the complete, correct list rather than a delta.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import type { Group, Member, Space, SpaceMember } from '../../services/api';

const members = vi.fn();
const setMembers = vi.fn();
const orgMembers = vi.fn();
const groupList = vi.fn();

vi.mock('../../services/api', () => ({
  spacesApi: {
    members: (...a: unknown[]) => members(...a),
    setMembers: (...a: unknown[]) => setMembers(...a),
  },
  organizationsApi: { members: (...a: unknown[]) => orgMembers(...a) },
  groupsApi: { list: (...a: unknown[]) => groupList(...a) },
}));

// Offcanvas asks the window about breakpoints; jsdom has no matchMedia.
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as typeof window.matchMedia;

import SpaceMembersPanel from './SpaceMembersPanel';

const space = { id: 's1', name: 'Finance' } as Space;

const existingRow: SpaceMember = {
  id: 'row1',
  label: 'Ada Lovelace',
  user_id: 'u1',
  team_id: null,
  builtin_group: null,
  blueprint_processes: true,
  compose_decisions: false,
  edit_space: false,
  manage_space: false,
};

const people: Member[] = [
  {
    user_id: 'u2',
    email: 'grace@example.com',
    display_name: 'Grace Hopper',
    role: 'editor',
    is_admin: false,
    is_active: true,
    email_verified: true,
    joined_at: '',
  },
  {
    user_id: 'u3',
    email: 'noname@example.com',
    display_name: null,
    role: 'viewer',
    is_admin: false,
    is_active: true,
    email_verified: true,
    joined_at: '',
  },
];

const groups: Group[] = [
  { id: 'g1', name: 'Ops', description: null, member_count: 3 },
];

const onClose = vi.fn();

async function renderPanel() {
  render(<SpaceMembersPanel space={space} onClose={onClose} />);
  await screen.findByText('Ada Lovelace');
}

/** Choose a subject from the picker and press Add. */
function addSubject(value: string) {
  fireEvent.change(screen.getByLabelText('Add participant'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
}

/**
 * Look inside the rows only. Every subject also appears as an option in the
 * picker, so an unscoped query would match twice.
 */
function inRows() {
  return within(screen.getByRole('table'));
}

beforeEach(() => {
  vi.clearAllMocks();
  members.mockResolvedValue([existingRow]);
  orgMembers.mockResolvedValue(people);
  groupList.mockResolvedValue(groups);
  setMembers.mockResolvedValue([]);
});

afterEach(cleanup);

describe('loading', () => {
  it('lists the rows the space already has', async () => {
    await renderPanel();

    expect(screen.getByText('Ada Lovelace')).toBeTruthy();
  });

  it('reports a failure to load', async () => {
    members.mockRejectedValue(new Error('Refused'));

    render(<SpaceMembersPanel space={space} onClose={onClose} />);

    expect(await screen.findByText('Refused')).toBeTruthy();
  });

  it('falls back to a general message when the failure is not an Error', async () => {
    members.mockRejectedValue('nope');

    render(<SpaceMembersPanel space={space} onClose={onClose} />);

    expect(await screen.findByText('Participants could not load')).toBeTruthy();
  });

  it('explains that an empty space is open to everyone', async () => {
    await renderPanel();

    expect(screen.getByText(/open to the whole/)).toBeTruthy();
  });
});

describe('granting privileges', () => {
  it('sends the whole row set, with the toggled privilege changed', async () => {
    await renderPanel();

    fireEvent.click(screen.getByLabelText('Edit Space for Ada Lovelace'));

    await waitFor(() => expect(setMembers).toHaveBeenCalled());
    const [spaceId, sent] = setMembers.mock.calls[0];
    expect(spaceId).toBe('s1');
    // The display label is the panel's own; it must not travel to the server.
    expect(sent).toEqual([
      {
        user_id: 'u1',
        team_id: null,
        builtin_group: null,
        blueprint_processes: true,
        compose_decisions: false,
        edit_space: true,
        manage_space: false,
      },
    ]);
  });

  it('can take a privilege away again', async () => {
    await renderPanel();

    fireEvent.click(screen.getByLabelText('Blueprint Processes for Ada Lovelace'));

    await waitFor(() => expect(setMembers).toHaveBeenCalled());
    expect(setMembers.mock.calls[0][1][0].blueprint_processes).toBe(false);
  });

  it('confirms briefly that it saved', async () => {
    await renderPanel();

    fireEvent.click(screen.getByLabelText('Edit Space for Ada Lovelace'));

    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('reports a refused change', async () => {
    setMembers.mockRejectedValue(new Error('Not allowed'));
    await renderPanel();

    fireEvent.click(screen.getByLabelText('Edit Space for Ada Lovelace'));

    expect(await screen.findByText('Not allowed')).toBeTruthy();
  });

  it('falls back to a general message when the refusal is not an Error', async () => {
    setMembers.mockRejectedValue('nope');
    await renderPanel();

    fireEvent.click(screen.getByLabelText('Edit Space for Ada Lovelace'));

    expect(await screen.findByText('That was refused')).toBeTruthy();
  });

  it('lets the error be dismissed', async () => {
    setMembers.mockRejectedValue(new Error('Not allowed'));
    await renderPanel();
    fireEvent.click(screen.getByLabelText('Edit Space for Ada Lovelace'));
    await screen.findByText('Not allowed');

    fireEvent.click(screen.getByLabelText('Close alert'));

    await waitFor(() => expect(screen.queryByText('Not allowed')).toBeNull());
  });
});

describe('removing a row', () => {
  it('sends the set without it', async () => {
    await renderPanel();

    fireEvent.click(screen.getByLabelText('Remove Ada Lovelace'));

    await waitFor(() => expect(setMembers).toHaveBeenCalledWith('s1', []));
  });
});

describe('adding a participant', () => {
  it('cannot add before a subject is chosen', async () => {
    await renderPanel();

    expect(screen.getByRole('button', { name: 'Add' }).hasAttribute('disabled')).toBe(true);
  });

  it('adds a person, naming them by display name', async () => {
    await renderPanel();

    addSubject('user:u2');

    await waitFor(() => expect(setMembers).toHaveBeenCalled());
    const sent = setMembers.mock.calls[0][1];
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ user_id: 'u2', blueprint_processes: true });
  });

  it('names a person by email when they have no display name', async () => {
    await renderPanel();

    addSubject('user:u3');

    await waitFor(() => expect(inRows().getByText('noname@example.com')).toBeTruthy());
  });

  it('adds a group', async () => {
    await renderPanel();

    addSubject('group:g1');

    await waitFor(() => expect(setMembers).toHaveBeenCalled());
    expect(setMembers.mock.calls[0][1][1]).toMatchObject({ team_id: 'g1' });
  });

  it('adds the builtin editors group', async () => {
    await renderPanel();

    addSubject('builtin:all_editors');

    await waitFor(() => expect(setMembers).toHaveBeenCalled());
    expect(setMembers.mock.calls[0][1][1]).toMatchObject({ builtin_group: 'all_editors' });
    expect(inRows().getByText('All editors')).toBeTruthy();
  });

  it('adds the builtin admins group', async () => {
    await renderPanel();

    addSubject('builtin:all_admins');

    await waitFor(() => expect(inRows().getByText('All admins')).toBeTruthy());
  });

  it('does nothing when the chosen person is no longer in the organisation', async () => {
    await renderPanel();

    // The list can go stale between load and click; adding a ghost row would
    // be worse than doing nothing.
    fireEvent.change(screen.getByLabelText('Add participant'), {
      target: { value: 'user:u2' },
    });
    orgMembers.mockResolvedValue([]);
    fireEvent.change(screen.getByLabelText('Add participant'), {
      target: { value: 'group:missing' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(setMembers).not.toHaveBeenCalled();
  });

  it('clears the picker after adding', async () => {
    await renderPanel();

    addSubject('group:g1');

    await waitFor(() =>
      expect((screen.getByLabelText('Add participant') as HTMLSelectElement).value).toBe('')
    );
  });
});
