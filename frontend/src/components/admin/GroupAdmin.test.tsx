/** @vitest-environment jsdom */
/**
 * User groups.
 *
 * The point of a group is that membership decides access everywhere at once,
 * so the behaviour worth pinning down is that every change reloads the list —
 * a stale member count here is a wrong answer about who can reach a space.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import type { Group, GroupMember, Member } from '../../services/api';

const list = vi.fn();
const create = vi.fn();
const update = vi.fn();
const remove = vi.fn();
const groupMembers = vi.fn();
const addMember = vi.fn();
const removeMember = vi.fn();
const orgMembers = vi.fn();

vi.mock('../../services/api', () => ({
  groupsApi: {
    list: (...a: unknown[]) => list(...a),
    create: (...a: unknown[]) => create(...a),
    update: (...a: unknown[]) => update(...a),
    remove: (...a: unknown[]) => remove(...a),
    members: (...a: unknown[]) => groupMembers(...a),
    addMember: (...a: unknown[]) => addMember(...a),
    removeMember: (...a: unknown[]) => removeMember(...a),
  },
  organizationsApi: { members: (...a: unknown[]) => orgMembers(...a) },
}));

import GroupAdmin from './GroupAdmin';

const groups: Group[] = [
  { id: 'g1', name: 'Finance', description: 'Money people', member_count: 2 },
  { id: 'g2', name: 'Solo', description: null, member_count: 1 },
];

const members: GroupMember[] = [
  { user_id: 'u1', email: 'ada@example.com', display_name: 'Ada' },
];

const people: Member[] = [
  {
    user_id: 'u1',
    email: 'ada@example.com',
    display_name: 'Ada',
    role: 'editor',
    is_admin: false,
    is_active: true,
    email_verified: true,
    joined_at: '',
  },
  {
    user_id: 'u2',
    email: 'grace@example.com',
    display_name: null,
    role: 'viewer',
    is_admin: false,
    is_active: true,
    email_verified: true,
    joined_at: '',
  },
];

async function renderAdmin() {
  render(<GroupAdmin />);
  await screen.findByText('Finance');
}

async function openMembers() {
  await renderAdmin();
  fireEvent.click(screen.getAllByRole('button', { name: 'Members' })[0]);
  return screen.findByRole('dialog');
}

beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue(groups);
  create.mockResolvedValue({});
  update.mockResolvedValue({});
  remove.mockResolvedValue(undefined);
  groupMembers.mockResolvedValue(members);
  orgMembers.mockResolvedValue(people);
  addMember.mockResolvedValue(undefined);
  removeMember.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('the list', () => {
  it('names each group and its description', async () => {
    await renderAdmin();

    expect(screen.getByText('Finance')).toBeTruthy();
    expect(screen.getByText('Money people')).toBeTruthy();
  });

  it('counts members, in the singular where that reads properly', async () => {
    await renderAdmin();

    expect(screen.getByText('2 members')).toBeTruthy();
    expect(screen.getByText('1 member')).toBeTruthy();
  });

  it('says so when there are no groups yet', async () => {
    list.mockResolvedValue([]);

    render(<GroupAdmin />);

    expect(await screen.findByText('No groups yet.')).toBeTruthy();
  });

  it('reports a failure to load', async () => {
    list.mockRejectedValue(new Error('Refused'));

    render(<GroupAdmin />);

    expect(await screen.findByText('Refused')).toBeTruthy();
  });

  it('falls back to a general message when the failure is not an Error', async () => {
    list.mockRejectedValue('nope');

    render(<GroupAdmin />);

    expect(await screen.findByText('Groups could not load')).toBeTruthy();
  });
});

describe('creating a group', () => {
  it('cannot submit an empty name', async () => {
    await renderAdmin();

    expect(screen.getByRole('button', { name: 'Add group' }).hasAttribute('disabled')).toBe(true);
  });

  it('creates it and reloads, so the count is never stale', async () => {
    await renderAdmin();
    list.mockClear();

    fireEvent.change(screen.getByLabelText('New group name'), {
      target: { value: '  Legal  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));

    await waitFor(() => expect(create).toHaveBeenCalledWith('Legal'));
    await waitFor(() => expect(list).toHaveBeenCalled());
  });

  it('clears the box afterwards', async () => {
    await renderAdmin();

    fireEvent.change(screen.getByLabelText('New group name'), { target: { value: 'Legal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));

    await waitFor(() =>
      expect((screen.getByLabelText('New group name') as HTMLInputElement).value).toBe('')
    );
  });

  it('reports a refusal and lets it be dismissed', async () => {
    create.mockRejectedValue(new Error('Name taken'));
    await renderAdmin();

    fireEvent.change(screen.getByLabelText('New group name'), { target: { value: 'Legal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));

    expect(await screen.findByText('Name taken')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Close alert'));
    await waitFor(() => expect(screen.queryByText('Name taken')).toBeNull());
  });

  it('falls back to a general message when the refusal is not an Error', async () => {
    create.mockRejectedValue('nope');
    await renderAdmin();

    fireEvent.change(screen.getByLabelText('New group name'), { target: { value: 'Legal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));

    expect(await screen.findByText('That was refused')).toBeTruthy();
  });
});

describe('editing a group', () => {
  async function openEditor() {
    await renderAdmin();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    return screen.findByRole('dialog');
  }

  it('opens with what the group is called now', async () => {
    const dialog = await openEditor();

    expect((within(dialog).getByLabelText('Group name') as HTMLInputElement).value).toBe(
      'Finance'
    );
    expect(
      (within(dialog).getByLabelText('Group description') as HTMLTextAreaElement).value
    ).toBe('Money people');
  });

  it('starts with an empty description when the group has none', async () => {
    await renderAdmin();

    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]);

    const dialog = await screen.findByRole('dialog');
    expect(
      (within(dialog).getByLabelText('Group description') as HTMLTextAreaElement).value
    ).toBe('');
  });

  it('renames it, and reloads so the list is not stale', async () => {
    const dialog = await openEditor();
    list.mockClear();

    fireEvent.change(within(dialog).getByLabelText('Group name'), {
      target: { value: '  Finance & Legal  ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('g1', 'Finance & Legal', 'Money people')
    );
    await waitFor(() => expect(list).toHaveBeenCalled());
  });

  it('sets a description on a group that had none', async () => {
    await renderAdmin();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]);
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText('Group description'), {
      target: { value: 'Everyone on call' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('g2', 'Solo', 'Everyone on call')
    );
  });

  it('will not save a group with no name', async () => {
    const dialog = await openEditor();

    fireEvent.change(within(dialog).getByLabelText('Group name'), {
      target: { value: '   ' },
    });

    expect(
      within(dialog).getByRole('button', { name: 'Save' }).hasAttribute('disabled')
    ).toBe(true);
  });

  it('closes on Cancel without saving', async () => {
    const dialog = await openEditor();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(update).not.toHaveBeenCalled();
  });

  it('reports a refusal', async () => {
    update.mockRejectedValue(new Error('Name taken'));
    const dialog = await openEditor();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Name taken')).toBeTruthy();
  });
});

describe('deleting a group', () => {
  it('removes it and reloads', async () => {
    await renderAdmin();
    list.mockClear();

    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);

    await waitFor(() => expect(remove).toHaveBeenCalledWith('g1'));
    await waitFor(() => expect(list).toHaveBeenCalled());
  });
});

describe('the members dialog', () => {
  it('names the group it is for', async () => {
    const dialog = await openMembers();

    expect(within(dialog).getByText('Finance')).toBeTruthy();
  });

  it('lists members by display name', async () => {
    const dialog = await openMembers();

    expect(await within(dialog).findByText('Ada')).toBeTruthy();
  });

  it('says so when nobody is in the group', async () => {
    groupMembers.mockResolvedValue([]);
    const dialog = await openMembers();

    expect(await within(dialog).findByText('Nobody yet.')).toBeTruthy();
  });

  it('reports a failure to load members', async () => {
    groupMembers.mockRejectedValue(new Error('No access'));
    const dialog = await openMembers();

    expect(await within(dialog).findByText('No access')).toBeTruthy();
  });

  it('falls back to a general message when that failure is not an Error', async () => {
    groupMembers.mockRejectedValue('nope');
    const dialog = await openMembers();

    expect(await within(dialog).findByText('Members could not load')).toBeTruthy();
  });

  it('offers only people who are not already in the group', async () => {
    const dialog = await openMembers();
    await within(dialog).findByText('Ada');

    const options = within(dialog)
      .getAllByRole('option')
      .map((option) => option.textContent);
    // Ada is already in; Grace, who has no display name, shows as her email.
    expect(options).toEqual(['Add someone…', 'grace@example.com']);
  });

  it('cannot add before someone is picked', async () => {
    const dialog = await openMembers();

    expect(
      within(dialog).getByRole('button', { name: 'Add' }).hasAttribute('disabled')
    ).toBe(true);
  });

  it('adds someone, then refreshes both the dialog and the count behind it', async () => {
    const dialog = await openMembers();
    await within(dialog).findByText('Ada');
    list.mockClear();
    groupMembers.mockClear();

    fireEvent.change(within(dialog).getByLabelText('Add member'), {
      target: { value: 'u2' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(addMember).toHaveBeenCalledWith('g1', 'u2'));
    await waitFor(() => expect(groupMembers).toHaveBeenCalled());
    await waitFor(() => expect(list).toHaveBeenCalled());
  });

  it('removes someone, and refreshes the same way', async () => {
    const dialog = await openMembers();
    await within(dialog).findByText('Ada');
    list.mockClear();

    fireEvent.click(
      within(dialog).getByLabelText('Remove ada@example.com from Finance')
    );

    await waitFor(() => expect(removeMember).toHaveBeenCalledWith('g1', 'u1'));
    await waitFor(() => expect(list).toHaveBeenCalled());
  });

  it('closes', async () => {
    const dialog = await openMembers();

    fireEvent.click(within(dialog).getByLabelText('Close'));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
