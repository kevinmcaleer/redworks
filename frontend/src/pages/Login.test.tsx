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

const { default: Login } = await import('./Login');
const { WithAuth } = await import('../test/authHarness');

const signIn = vi.fn();

beforeEach(() => {
  navigate.mockReset();
  signIn.mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

function renderLogin(route = '/login', state: Partial<AuthState> = {}) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <WithAuth state={{ user: null, signIn, ...state }}>
        <Login />
      </WithAuth>
    </MemoryRouter>
  );
}

function fillCredentials(email = 'kev@example.com', password = 'secret') {
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: email } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: password } });
}

describe('Login', () => {
  it('renders the sign-in form', () => {
    renderLogin();

    expect(screen.getByLabelText(/email/i)).toBeTruthy();
    expect(screen.getByLabelText(/password/i)).toBeTruthy();
  });

  it('signs in and goes to the app', async () => {
    renderLogin();
    fillCredentials();

    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() =>
      expect(signIn).toHaveBeenCalledWith('kev@example.com', 'secret')
    );
    expect(navigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('returns the user to the page they were trying to reach', async () => {
    render(
      <MemoryRouter
        initialEntries={[{ pathname: '/login', state: { from: '/maps/abc' } }]}
      >
        <WithAuth state={{ user: null, signIn }}>
          <Login />
        </WithAuth>
      </MemoryRouter>
    );
    fillCredentials();

    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('/maps/abc', { replace: true })
    );
  });

  it('shows why a sign-in failed and stays put', async () => {
    signIn.mockRejectedValue(new Error('Incorrect email or password'));
    renderLogin();
    fillCredentials();

    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText(/incorrect email or password/i)).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('surfaces a lockout message from the server', async () => {
    signIn.mockRejectedValue(new Error('Too many failed attempts. Try again in 15 minute(s).'));
    renderLogin();
    fillCredentials();

    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText(/too many failed attempts/i)).toBeTruthy();
  });

  it('shows an OAuth failure passed back in the query string', () => {
    renderLogin('/login?error=Sign-in%20with%20that%20provider%20failed');

    expect(screen.getByText(/sign-in with that provider failed/i)).toBeTruthy();
  });

  it('sends the browser to the provider for Google', () => {
    renderLogin();
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, set href(value: string) { assign(value); } },
      writable: true,
    });

    fireEvent.click(screen.getByRole('button', { name: /google/i }));

    expect(assign).toHaveBeenCalledWith(expect.stringMatching(/\/auth\/oauth\/google$/));
  });

  it('links to registration and password recovery', () => {
    renderLogin();

    expect(screen.getByRole('link', { name: /create an account/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /forgotten your password/i })).toBeTruthy();
  });

  it('disables the button while signing in', async () => {
    let release: () => void = () => {};
    signIn.mockReturnValue(new Promise<void>((resolve) => (release = resolve)));
    renderLogin();
    fillCredentials();

    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByRole('button', { name: /signing in/i })).toBeTruthy();
    release();
  });
});
