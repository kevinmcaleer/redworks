import { createContext } from 'react';
import type { CurrentUser } from '../services/api';

export interface AuthState {
  user: CurrentUser | null;
  /** True until the first session check finishes, so guards do not flash. */
  loading: boolean;
  /** The session check got no answer, so nobody knows who is signed in. */
  unreachable: boolean;
  isVerified: boolean;
  /** Whether the caller is at least as capable as the given role. */
  can: (required: 'editor' | 'contributor' | 'viewer') => boolean;
  isAdmin: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, displayName?: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

// Kept apart from the provider component: a module exporting both a context
// and a component breaks React Fast Refresh (eslint
// react-refresh/only-export-components).
export const AuthContext = createContext<AuthState | null>(null);
