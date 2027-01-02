/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AuthState } from '../hooks/authContext';

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

const resendVerification = vi.fn();
vi.mock('../services/api', () => ({
  authApi: { resendVerification: (...a: unknown[]) => resendVerification(...a) },
  organizationsApi: { mine: () => Promise.resolve([]) },
  // The navbar bell loads its own slice; empty is enough here.
  notificationsApi: {
    list: () => Promise.resolve({ notifications: [], unread: 0 }),
    markRead: () => Promise.resolve(undefined),
  },
}));

const { default: Layout } = await import('./Layout');
const { WithAuth, makeUser } = await import('../test/authHarness');

const signOut = vi.fn();

beforeEach(() => {
  navigate.mockReset();
  signOut.mockReset().mockResolvedValue(undefined);
  resendVerification.mockReset().mockResolvedValue({ message: 'sent' });
});

afterEach(cleanup);

function renderLayout(state: Partial<AuthState> = {}) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <WithAuth state={{ signOut, ...state }}>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route index element={<p>Page content</p>} />
          </Route>
        </Routes>
      </WithAuth>
    </MemoryRouter>
  );
}

describe('Layout', () => {
  it('leads with processes, and the lists of systems, roles and documents', () => {
    renderLayout();

    expect(screen.getByRole('link', { name: 'Processes' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Systems, roles and documents' })).toBeTruthy();
  });

  it('keeps the other pages in the account menu', () => {
    renderLayout();

    fireEvent.click(screen.getByRole('button', { name: 'Kev' }));

    for (const page of ['Library', 'Search', 'Activity', 'Glossary', 'People and settings']) {
      expect(screen.getByRole('link', { name: page })).toBeTruthy();
    }
  });

  it('shows the brand', () => {
    renderLayout();

    expect(screen.getByText('Redworks')).toBeTruthy();
  });

  it('renders the routed page through the outlet', () => {
    renderLayout();

    expect(screen.getByText('Page content')).toBeTruthy();
  });

  it('shows who is signed in', () => {
    renderLayout();

    expect(screen.getByText('Kev')).toBeTruthy();
  });

  it('falls back to the address when there is no name', () => {
    renderLayout({ user: makeUser({ display_name: null }) });

    expect(screen.getAllByText('kev@example.com').length).toBeGreaterThan(0);
  });

  it('signs out and returns to the login page', async () => {
    renderLayout();

    fireEvent.click(screen.getByText('Kev'));
    fireEvent.click(screen.getByText(/sign out/i));

    await waitFor(() => expect(signOut).toHaveBeenCalled());
    expect(navigate).toHaveBeenCalledWith('/login', { replace: true });
  });
});

describe('verification banner', () => {
  const unverified = { user: makeUser({ email_verified_at: null }) };

  it('is hidden for a verified account', () => {
    renderLayout();

    expect(screen.queryByText(/confirm your email address/i)).toBeNull();
  });

  it('explains the restriction to an unverified account', () => {
    renderLayout(unverified);

    expect(screen.getByText(/confirm your email address/i)).toBeTruthy();
    expect(screen.getByText(/but not make\s+changes/i)).toBeTruthy();
  });

  it('resends the link', async () => {
    renderLayout(unverified);

    fireEvent.click(screen.getByRole('button', { name: /resend link/i }));

    await waitFor(() => expect(resendVerification).toHaveBeenCalled());
    expect(await screen.findByText(/link sent/i)).toBeTruthy();
  });

  it('offers a retry when resending fails', async () => {
    resendVerification.mockRejectedValue(new Error('nope'));
    renderLayout(unverified);

    fireEvent.click(screen.getByRole('button', { name: /resend link/i }));

    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy();
  });
});
