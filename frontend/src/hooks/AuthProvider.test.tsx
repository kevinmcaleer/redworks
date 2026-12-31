/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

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
const login = vi.fn();
const register = vi.fn();
const logout = vi.fn();
const setUnauthenticatedHandler = vi.fn();

vi.mock('../services/api', () => ({
  ApiError: FakeApiError,
  authApi: {
    me: (...a: unknown[]) => me(...a),
    login: (...a: unknown[]) => login(...a),
    register: (...a: unknown[]) => register(...a),
    logout: (...a: unknown[]) => logout(...a),
  },
  setUnauthenticatedHandler: (...a: unknown[]) => setUnauthenticatedHandler(...a),
}));

const { AuthProvider } = await import('./AuthProvider');
const { useAuth } = await import('./useAuth');

const USER = {
  id: 'u1',
  email: 'kev@example.com',
  display_name: 'Kev',
  avatar_url: null,
  is_active: true,
  email_verified_at: '2026-08-02T00:00:00Z',
  created_at: '2026-08-01T00:00:00Z',
};

const UNVERIFIED = { ...USER, email_verified_at: null };

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}

beforeEach(() => {
  me.mockReset().mockResolvedValue(USER);
  login.mockReset().mockResolvedValue({ user: USER, csrf_token: 'c', email_verified: true });
  register.mockReset().mockResolvedValue({
    user: UNVERIFIED,
    csrf_token: 'c',
    email_verified: false,
  });
  logout.mockReset().mockResolvedValue({ message: 'Signed out' });
  setUnauthenticatedHandler.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

async function renderAuth() {
  const view = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

describe('AuthProvider', () => {
  it('asks the server who is signed in — the cookie is not readable', async () => {
    const { result } = await renderAuth();

    expect(me).toHaveBeenCalled();
    expect(result.current.user?.email).toBe('kev@example.com');
    expect(result.current.isVerified).toBe(true);
  });

  it('treats a 401 as signed out, not as an error', async () => {
    me.mockRejectedValue(new FakeApiError(401, 'Not authenticated'));

    const { result } = await renderAuth();

    expect(result.current.user).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([
    ['no network', new TypeError('Failed to fetch'), true],
    ['a restarting server', new FakeApiError(502, 'Bad gateway'), true],
    ['a signed-out answer', new FakeApiError(401, 'Not authenticated'), false],
  ])('knows whether the server answered: %s', async (_name, failure, unreachable) => {
    me.mockRejectedValue(failure);
    const { result } = await renderAuth();
    expect(result.current.unreachable).toBe(unreachable);

    me.mockResolvedValue(USER);
    await act(() => result.current.refreshUser());
    expect(result.current.unreachable).toBe(false);
  });

  it('logs an unexpected failure', async () => {
    me.mockRejectedValue(new FakeApiError(500, 'Boom'));

    const { result } = await renderAuth();

    expect(result.current.user).toBeNull();
    expect(console.error).toHaveBeenCalled();
  });

  it('signs in', async () => {
    me.mockRejectedValue(new FakeApiError(401, 'Not authenticated'));
    const { result } = await renderAuth();

    await act(async () => {
      await result.current.signIn('kev@example.com', 'secret');
    });

    expect(login).toHaveBeenCalledWith('kev@example.com', 'secret');
    expect(result.current.user?.email).toBe('kev@example.com');
  });

  it('signs up, and the new account starts unverified', async () => {
    me.mockRejectedValue(new FakeApiError(401, 'Not authenticated'));
    const { result } = await renderAuth();

    await act(async () => {
      await result.current.signUp('new@example.com', 'secret', 'New');
    });

    expect(register).toHaveBeenCalledWith('new@example.com', 'secret', 'New');
    expect(result.current.isVerified).toBe(false);
  });

  it('signs out', async () => {
    const { result } = await renderAuth();

    await act(async () => {
      await result.current.signOut();
    });

    expect(logout).toHaveBeenCalled();
    expect(result.current.user).toBeNull();
  });

  it('drops the user even if the sign-out call fails', async () => {
    logout.mockRejectedValue(new Error('offline'));
    const { result } = await renderAuth();

    await act(async () => {
      await expect(result.current.signOut()).rejects.toThrow('offline');
    });

    expect(result.current.user).toBeNull();
  });

  it('re-reads the user on request', async () => {
    const { result } = await renderAuth();
    me.mockResolvedValue({ ...USER, display_name: 'Renamed' });

    await act(async () => {
      await result.current.refreshUser();
    });

    expect(result.current.user?.display_name).toBe('Renamed');
  });

  it('registers a handler so a 401 anywhere clears the session', async () => {
    await renderAuth();

    expect(setUnauthenticatedHandler).toHaveBeenCalled();
    const handler = setUnauthenticatedHandler.mock.calls[0][0];
    expect(typeof handler).toBe('function');
  });

  it('unregisters the handler when it unmounts', async () => {
    const view = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(view.result.current.loading).toBe(false));

    view.unmount();

    expect(setUnauthenticatedHandler).toHaveBeenLastCalledWith(null);
  });
});

describe('useAuth outside a provider', () => {
  it('throws rather than handing back null', () => {
    expect(() => renderHook(() => useAuth())).toThrow(/AuthProvider/);
  });
});
