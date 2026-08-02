import { useContext } from 'react';
import { AuthContext, type AuthState } from './authContext';

/** Read the auth state. Throws outside the provider rather than returning null. */
export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return context;
}
