import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ApiError,
  authApi,
  roleAllows,
  setUnauthenticatedHandler,
  type CurrentUser,
} from '../services/api';
import { AuthContext, type AuthState } from './authContext';

/** No network, or a proxy answering for a server that is down or restarting. */
function gotNoAnswer(err: unknown): boolean {
  return !(err instanceof ApiError) || [502, 503, 504].includes(err.status);
}

/**
 * Holds the signed-in user.
 *
 * There is no token to keep: the session lives in httpOnly cookies the browser
 * sends on its own (issue #16). So "am I signed in?" is answered by asking the
 * server once on load, not by reading storage.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [unreachable, setUnreachable] = useState(false);

  const loadUser = useCallback(async () => {
    try {
      setUser(await authApi.me());
      setUnreachable(false);
    } catch (err) {
      // A 401 here is the normal signed-out case, not a failure.
      if (!(err instanceof ApiError && err.isUnauthenticated)) {
        console.error('Could not load the current user', err);
      }
      setUnreachable(gotNoAnswer(err));
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUser();
  }, [loadUser]);

  useEffect(() => {
    // Any 401 from elsewhere in the app means the session ended; drop the user
    // so the guard redirects instead of leaving a stale name on screen.
    setUnauthenticatedHandler(() => setUser(null));
    return () => setUnauthenticatedHandler(null);
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const result = await authApi.login(email, password);
    setUser(result.user);
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, displayName?: string) => {
      const result = await authApi.register(email, password, displayName);
      setUser(result.user);
    },
    []
  );

  const signOut = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      // Even if the call fails the local session is over.
      setUser(null);
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      unreachable,
      isVerified: user?.email_verified_at != null,
      isAdmin: user?.is_admin === true,
      can: (required) => roleAllows(user?.role ?? undefined, required),
      signIn,
      signUp,
      signOut,
      refreshUser: loadUser,
    }),
    [user, loading, unreachable, signIn, signUp, signOut, loadUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
