/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AuthState } from '../hooks/authContext';

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

const previewInvitation = vi.fn();
const acceptInvitation = vi.fn();
vi.mock('../services/api', () => ({
  organizationsApi: {
    previewInvitation: (...a: unknown[]) => previewInvitation(...a),
    acceptInvitation: (...a: unknown[]) => acceptInvitation(...a),
  },
  roleAllows: () => true,
}));

const { default: AcceptInvite } = await import('./AcceptInvite');
const { WithAuth, makeUser } = await import('../test/authHarness');

const PREVIEW = {
  organization_name: 'Redworks',
  email: 'invited@example.com',
  role: 'viewer',
  valid: true,
};

const refreshUser = vi.fn();

beforeEach(() => {
  navigate.mockReset();
  previewInvitation.mockReset().mockResolvedValue(PREVIEW);
  acceptInvitation.mockReset().mockResolvedValue({ message: 'You have joined Redworks' });
  refreshUser.mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

function renderPage(route: string, state: Partial<AuthState> = {}) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <WithAuth state={{ refreshUser, ...state }}>
        <AcceptInvite />
      </WithAuth>
    </MemoryRouter>
  );
}

describe('AcceptInvite', () => {
  it('refuses a link with no token, without calling the API', () => {
    renderPage('/accept-invite');

    expect(screen.getByText(/invalid, already used, or has expired/i)).toBeTruthy();
    expect(previewInvitation).not.toHaveBeenCalled();
  });

  it('reports an invitation the server says is not valid', async () => {
    previewInvitation.mockResolvedValue({ ...PREVIEW, valid: false });

    renderPage('/accept-invite?token=stale');

    expect(
      await screen.findByText(/invalid, already used, or has expired/i)
    ).toBeTruthy();
  });

  it('names the organization and role on offer', async () => {
    renderPage('/accept-invite?token=t', {
      user: makeUser({ email: 'invited@example.com' }),
    });

    // "Redworks" also appears on the Join button, so match the sentence.
    expect(
      await screen.findByText(/you have been invited to join/i)
    ).toBeTruthy();
    expect(screen.getByText('Redworks', { selector: 'strong' })).toBeTruthy();
    expect(screen.getByText('viewer')).toBeTruthy();
  });

  it('asks a signed-out visitor to sign in as the invited address', async () => {
    renderPage('/accept-invite?token=t', { user: null });

    expect(await screen.findByText(/invited@example.com/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /sign in/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /create an account/i })).toBeTruthy();
  });

  it('sends a signed-out visitor back here after signing in', async () => {
    renderPage('/accept-invite?token=abc', { user: null });
    fireEvent.click(await screen.findByRole('button', { name: /sign in/i }));

    expect(navigate).toHaveBeenCalledWith('/login', {
      state: { from: '/accept-invite?token=abc' },
    });
  });

  it('accepts when the signed-in address matches', async () => {
    renderPage('/accept-invite?token=t', {
      user: makeUser({ email: 'invited@example.com' }),
    });

    fireEvent.click(await screen.findByRole('button', { name: /join redworks/i }));

    await waitFor(() => expect(acceptInvitation).toHaveBeenCalledWith('t'));
    expect(await screen.findByText(/you have joined redworks/i)).toBeTruthy();
  });

  it('refreshes the user, whose organization has just changed', async () => {
    renderPage('/accept-invite?token=t', {
      user: makeUser({ email: 'invited@example.com' }),
    });

    fireEvent.click(await screen.findByRole('button', { name: /join redworks/i }));

    await waitFor(() => expect(refreshUser).toHaveBeenCalled());
  });

  it('will not let a different account accept', async () => {
    // The invitation is bound to its address; a forwarded link must not work.
    renderPage('/accept-invite?token=t', {
      user: makeUser({ email: 'someone-else@example.com' }),
    });

    expect(await screen.findByText(/but you are/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /join redworks/i })).toBeNull();
  });

  it('reports a refusal from the server', async () => {
    acceptInvitation.mockRejectedValue(new Error('That invitation is invalid'));

    renderPage('/accept-invite?token=t', {
      user: makeUser({ email: 'invited@example.com' }),
    });
    fireEvent.click(await screen.findByRole('button', { name: /join redworks/i }));

    expect(await screen.findByText(/that invitation is invalid/i)).toBeTruthy();
  });

  it('shows a spinner while checking', () => {
    previewInvitation.mockReturnValue(new Promise(() => {}));

    renderPage('/accept-invite?token=t');

    expect(screen.getByRole('status')).toBeTruthy();
  });
});

describe('AcceptInvite navigation and failures', () => {
  it('treats a failed preview as an invalid invitation', async () => {
    previewInvitation.mockRejectedValue(new Error('Network down'));

    renderPage('/accept-invite?token=t');

    expect(
      await screen.findByText(/invalid, already used, or has expired/i)
    ).toBeTruthy();
  });

  it('goes to the process maps after joining', async () => {
    renderPage('/accept-invite?token=t', {
      user: makeUser({ email: 'invited@example.com' }),
    });
    fireEvent.click(await screen.findByRole('button', { name: /join redworks/i }));

    fireEvent.click(
      await screen.findByRole('button', { name: /go to your process maps/i })
    );

    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('offers registration to someone with no account', async () => {
    renderPage('/accept-invite?token=t', { user: null });

    fireEvent.click(
      await screen.findByRole('button', { name: /create an account/i })
    );

    expect(navigate).toHaveBeenCalledWith('/register');
  });

  it('waits while the session is still being checked', () => {
    renderPage('/accept-invite?token=t', { user: null, loading: true });

    expect(screen.getByRole('status')).toBeTruthy();
  });
});
