/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';

// The pages have their own tests; here only the routing table matters.
vi.mock('./pages/Landscape', () => ({
  default: ({ view }: { view?: string }) => <div>Landscape {view ?? 'page'}</div>,
}));
vi.mock('./pages/Blueprint', () => ({ default: () => <div>Blueprint</div> }));
vi.mock('./pages/Login', () => ({ default: () => <div>Login page</div> }));
vi.mock('./pages/Register', () => ({ default: () => <div>Register page</div> }));
vi.mock('./pages/ForgotPassword', () => ({ default: () => <div>Forgot page</div> }));
vi.mock('./pages/ResetPassword', () => ({ default: () => <div>Reset page</div> }));
vi.mock('./pages/VerifyEmail', () => ({ default: () => <div>Verify page</div> }));
vi.mock('./components/Layout', async () => {
  const { Outlet } = await import('react-router-dom');
  return { default: () => <Outlet /> };
});
vi.mock('bootstrap/dist/css/bootstrap.min.css', () => ({}));

class FakeApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
  get isUnauthenticated() {
    return this.status === 401;
  }
}

const me = vi.fn();
vi.mock('./services/api', () => ({
  ApiError: FakeApiError,
  authApi: { me: (...a: unknown[]) => me(...a) },
  setUnauthenticatedHandler: vi.fn(),
}));

const { default: App } = await import('./App');

const USER = {
  id: 'u1',
  email: 'kev@example.com',
  display_name: 'Kev',
  avatar_url: null,
  is_active: true,
  email_verified_at: '2026-08-02T00:00:00Z',
  created_at: '2026-08-01T00:00:00Z',
};

beforeEach(() => {
  me.mockReset().mockResolvedValue(USER);
});

afterEach(cleanup);

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App />);
}

describe('App routing when signed in', () => {
  it('renders the map of the organisation at the root', async () => {
    renderAt('/');

    expect(await screen.findByText('Landscape page')).toBeTruthy();
  });

  it('renders the map of one area', async () => {
    renderAt('/areas/a1');

    expect(await screen.findByText('Landscape page')).toBeTruthy();
  });

  it.each(['/list', '/areas/a1/list'])('renders the list of processes at %s', async (path) => {
    renderAt(path);

    expect(await screen.findByText('Landscape list')).toBeTruthy();
  });

  it('opens a blueprint for a map id', async () => {
    renderAt('/maps/abc-123');

    expect(await screen.findByText('Blueprint')).toBeTruthy();
  });

  it.each(['discovery', 'diagram', 'documentation'])(
    'routes the %s view of a blueprint',
    async (view) => {
      renderAt(`/maps/abc-123/${view}`);

      expect(await screen.findByText('Blueprint')).toBeTruthy();
    }
  );
});

describe('App routing when signed out', () => {
  beforeEach(() => {
    me.mockRejectedValue(new FakeApiError(401, 'Not authenticated'));
  });

  it('sends a protected route to login', async () => {
    renderAt('/');

    expect(await screen.findByText('Login page')).toBeTruthy();
  });

  it('still reaches a blueprint only after signing in', async () => {
    renderAt('/maps/abc-123');

    expect(await screen.findByText('Login page')).toBeTruthy();
    expect(screen.queryByText('Blueprint')).toBeNull();
  });

  it.each([
    ['/register', 'Register page'],
    ['/forgot-password', 'Forgot page'],
    ['/reset-password', 'Reset page'],
    // Opened from an email, so it must work while signed out.
    ['/verify-email', 'Verify page'],
  ])('serves %s without a session', async (path, expected) => {
    renderAt(path);

    expect(await screen.findByText(expected)).toBeTruthy();
  });
});

describe('unknown addresses', () => {
  it('explains rather than rendering a blank page', async () => {
    renderAt('/organization');

    expect(await screen.findByText('Page not found')).toBeTruthy();
  });

  it('does not demand a session first, since the address is wrong either way', async () => {
    me.mockRejectedValue(new FakeApiError(401, 'Not authenticated'));

    renderAt('/nonsense');

    expect(await screen.findByText('Page not found')).toBeTruthy();
    expect(screen.queryByText('Login page')).toBeNull();
  });
});

describe('session check', () => {
  it('asks the server once on load, since the cookie is not readable', async () => {
    renderAt('/');

    await waitFor(() => expect(me).toHaveBeenCalled());
  });
});
