import { vi } from 'vitest';
import type { ReactNode } from 'react';
import { AuthContext, type AuthState } from '../hooks/authContext';
import { roleAllows, type CurrentUser } from '../services/api';

export function makeUser(over: Partial<CurrentUser> = {}): CurrentUser {
  return {
    id: 'user-1',
    email: 'kev@example.com',
    display_name: 'Kev',
    avatar_url: null,
    is_active: true,
    email_verified_at: '2026-08-02T00:00:00Z',
    created_at: '2026-08-01T00:00:00Z',
    organization_id: 'org-1',
    organization_name: 'Test Organization',
    role: 'editor',
    is_admin: true,
    ...over,
  };
}

export function makeAuthState(over: Partial<AuthState> = {}): AuthState {
  const user = 'user' in over ? over.user! : makeUser();
  return {
    user,
    loading: false,
    unreachable: false,
    isVerified: user?.email_verified_at != null,
    isAdmin: user?.is_admin === true,
    can: (required) => roleAllows(user?.role ?? undefined, required),
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
    refreshUser: vi.fn(),
    ...over,
  };
}

/**
 * Supplies auth state directly rather than through AuthProvider, so a page
 * test does not have to mock the session endpoint just to render.
 */
export function WithAuth({
  children,
  state,
}: {
  children: ReactNode;
  state?: Partial<AuthState>;
}) {
  return (
    <AuthContext.Provider value={makeAuthState(state)}>{children}</AuthContext.Provider>
  );
}
