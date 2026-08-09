/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const current = vi.fn();
const members = vi.fn();
const invitations = vi.fn();
const updateMember = vi.fn();
const removeMember = vi.fn();
const invite = vi.fn();
const revokeInvitation = vi.fn();

vi.mock('../services/api', () => ({
  organizationsApi: {
    current: (...a: unknown[]) => current(...a),
    members: (...a: unknown[]) => members(...a),
    invitations: (...a: unknown[]) => invitations(...a),
    updateMember: (...a: unknown[]) => updateMember(...a),
    removeMember: (...a: unknown[]) => removeMember(...a),
    invite: (...a: unknown[]) => invite(...a),
    revokeInvitation: (...a: unknown[]) => revokeInvitation(...a),
  },
  // The page hosts PropertyAdmin and GroupAdmin, which load their own slices;
  // empty sets are enough for these tests, which are about members and
  // invitations.
  propertiesApi: {
    all: () => Promise.resolve([]),
  },
  groupsApi: {
    list: () => Promise.resolve([]),
  },
  ROLE_DESCRIPTIONS: {
    editor: 'Can create and change process maps',
    contributor: 'Can comment and edit element details, but not the diagram',
    viewer: 'Can read, but not change anything',
  },
  roleAllows: () => true,
}));

const { default: Admin } = await import('./Admin');
const { WithAuth, makeUser } = await import('../test/authHarness');

const ORG = { id: 'org-1', name: 'Redworks', slug: 'redworks', created_at: '' };

function member(over: Record<string, unknown> = {}) {
  return {
    user_id: 'u2',
    email: 'colleague@example.com',
    display_name: 'Colleague',
    role: 'editor',
    is_admin: false,
    is_active: true,
    email_verified: true,
    joined_at: '2026-08-01T00:00:00Z',
    ...over,
  };
}

function invitation(over: Record<string, unknown> = {}) {
  return {
    id: 'inv-1',
    email: 'invited@example.com',
    role: 'viewer',
    is_admin: false,
    status: 'pending',
    invited_by: 'user-1',
    expires_at: '2026-08-09T00:00:00Z',
    created_at: '2026-08-02T00:00:00Z',
    ...over,
  };
}

const refreshUser = vi.fn();

beforeEach(() => {
  current.mockReset().mockResolvedValue(ORG);
  members.mockReset().mockResolvedValue([member()]);
  invitations.mockReset().mockResolvedValue([]);
  updateMember.mockReset().mockResolvedValue(member());
  removeMember.mockReset().mockResolvedValue(undefined);
  invite.mockReset().mockResolvedValue(invitation());
  revokeInvitation.mockReset().mockResolvedValue(undefined);
  refreshUser.mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

function renderAdmin() {
  return render(
    <MemoryRouter>
      <WithAuth state={{ user: makeUser({ id: 'u1' }), refreshUser }}>
        <Admin />
      </WithAuth>
    </MemoryRouter>
  );
}

describe('Admin page', () => {
  it('shows the organization name', async () => {
    renderAdmin();

    expect(await screen.findByRole('heading', { name: 'Redworks' })).toBeTruthy();
  });

  it('lists members with their role and status', async () => {
    renderAdmin();

    expect(await screen.findByText('Colleague')).toBeTruthy();
    expect(screen.getByText('colleague@example.com')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
  });

  it('marks which row is you', async () => {
    members.mockResolvedValue([member({ user_id: 'u1', email: 'kev@example.com' })]);

    renderAdmin();

    expect(await screen.findByText('you')).toBeTruthy();
  });

  it('flags an unconfirmed account', async () => {
    members.mockResolvedValue([member({ email_verified: false })]);

    renderAdmin();

    expect(await screen.findByText('Unconfirmed')).toBeTruthy();
  });

  it('changes a role', async () => {
    renderAdmin();
    const select = await screen.findByLabelText(/role for colleague/i);

    fireEvent.change(select, { target: { value: 'viewer' } });

    await waitFor(() =>
      expect(updateMember).toHaveBeenCalledWith('u2', { role: 'viewer' })
    );
  });

  it('agrees the article with the role name', async () => {
    renderAdmin();

    fireEvent.change(await screen.findByLabelText(/role for colleague/i), {
      target: { value: 'editor' },
    });

    expect(await screen.findByText(/is now an editor/i)).toBeTruthy();
  });

  it('reloads after a change, so the table shows the server’s truth', async () => {
    renderAdmin();
    await screen.findByText('Colleague');
    members.mockClear();

    fireEvent.change(await screen.findByLabelText(/role for colleague/i), {
      target: { value: 'viewer' },
    });

    await waitFor(() => expect(members).toHaveBeenCalled());
  });

  it('refreshes the signed-in user, whose own role may have changed', async () => {
    renderAdmin();

    fireEvent.change(await screen.findByLabelText(/role for colleague/i), {
      target: { value: 'viewer' },
    });

    await waitFor(() => expect(refreshUser).toHaveBeenCalled());
  });

  it('grants and revokes administrator', async () => {
    renderAdmin();

    fireEvent.click(await screen.findByLabelText(/administrator for colleague/i));

    await waitFor(() =>
      expect(updateMember).toHaveBeenCalledWith('u2', { is_admin: true })
    );
  });

  it('deactivates a member', async () => {
    renderAdmin();

    fireEvent.click(await screen.findByRole('button', { name: /deactivate/i }));

    await waitFor(() =>
      expect(updateMember).toHaveBeenCalledWith('u2', { is_active: false })
    );
  });

  it('offers to reactivate someone already deactivated', async () => {
    members.mockResolvedValue([member({ is_active: false })]);

    renderAdmin();

    expect(await screen.findByRole('button', { name: /reactivate/i })).toBeTruthy();
    expect(screen.getByText('Deactivated')).toBeTruthy();
  });

  it('surfaces a refusal from the server', async () => {
    updateMember.mockRejectedValue(
      new Error('This is the only administrator. Promote someone else first.')
    );

    renderAdmin();
    fireEvent.click(await screen.findByLabelText(/administrator for colleague/i));

    expect(await screen.findByText(/only administrator/i)).toBeTruthy();
  });

  it('confirms before removing a member', async () => {
    renderAdmin();

    fireEvent.click(await screen.findByRole('button', { name: /remove/i }));

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/their\s+redworks account stays/i)).toBeTruthy();

    fireEvent.click(dialog.getByRole('button', { name: /^remove$/i }));
    await waitFor(() => expect(removeMember).toHaveBeenCalledWith('u2'));
  });

  it('sends an invitation', async () => {
    renderAdmin();
    await screen.findByText('Colleague');

    fireEvent.change(screen.getByLabelText(/^email$/i), {
      target: { value: 'new@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^role$/i), { target: { value: 'viewer' } });
    fireEvent.click(screen.getByRole('button', { name: /send invitation/i }));

    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith('new@example.com', 'viewer')
    );
    expect(await screen.findByText(/invitation sent to new@example.com/i)).toBeTruthy();
  });

  it('reports a refused invitation', async () => {
    invite.mockRejectedValue(
      new Error('That person is already a member of this organization')
    );

    renderAdmin();
    await screen.findByText('Colleague');
    fireEvent.change(screen.getByLabelText(/^email$/i), {
      target: { value: 'already@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /send invitation/i }));

    expect(await screen.findByText(/already a member/i)).toBeTruthy();
  });

  it('says so when there are no invitations', async () => {
    renderAdmin();

    expect(await screen.findByText(/no invitations yet/i)).toBeTruthy();
  });

  it('lists invitations and revokes a pending one', async () => {
    invitations.mockResolvedValue([invitation()]);

    renderAdmin();
    expect(await screen.findByText('invited@example.com')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /revoke/i }));

    await waitFor(() => expect(revokeInvitation).toHaveBeenCalledWith('inv-1'));
  });

  it('offers no revoke for an invitation already accepted', async () => {
    invitations.mockResolvedValue([invitation({ status: 'accepted' })]);

    renderAdmin();
    await screen.findByText('invited@example.com');

    expect(screen.queryByRole('button', { name: /revoke/i })).toBeNull();
  });

  it('reports a failure to load', async () => {
    members.mockRejectedValue(new Error('Network down'));

    renderAdmin();

    expect(await screen.findByText(/network down/i)).toBeTruthy();
  });
});

describe('Admin page dismissals', () => {
  it('cancels a removal without calling the API', async () => {
    renderAdmin();
    fireEvent.click(await screen.findByRole('button', { name: /remove/i }));

    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /cancel/i })
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(removeMember).not.toHaveBeenCalled();
  });

  it('dismisses a notice', async () => {
    renderAdmin();
    fireEvent.change(await screen.findByLabelText(/role for colleague/i), {
      target: { value: 'viewer' },
    });
    const notice = await screen.findByText(/is now a viewer/i);

    fireEvent.click(within(notice.closest('.alert')!).getByRole('button'));

    await waitFor(() => expect(screen.queryByText(/is now a viewer/i)).toBeNull());
  });

  it('dismisses an error', async () => {
    updateMember.mockRejectedValue(new Error('Refused'));
    renderAdmin();
    fireEvent.click(await screen.findByLabelText(/administrator for colleague/i));
    const error = await screen.findByText('Refused');

    fireEvent.click(within(error.closest('.alert')!).getByRole('button'));

    await waitFor(() => expect(screen.queryByText('Refused')).toBeNull());
  });

  it('shows a spinner while loading', () => {
    members.mockReturnValue(new Promise(() => {}));

    renderAdmin();

    expect(screen.getByRole('status')).toBeTruthy();
  });
});
