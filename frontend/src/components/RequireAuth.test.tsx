/** @vitest-environment jsdom */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RequireAuth from './RequireAuth';
import { WithAuth, makeUser } from '../test/authHarness';
import type { AuthState } from '../hooks/authContext';

afterEach(cleanup);

function renderGuard(state: Partial<AuthState>, path = '/maps/abc') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WithAuth state={state}>
        <Routes>
          <Route path="/login" element={<p>Login page</p>} />
          <Route element={<RequireAuth />}>
            <Route path="/maps/:mapId" element={<p>Protected content</p>} />
          </Route>
        </Routes>
      </WithAuth>
    </MemoryRouter>
  );
}

describe('RequireAuth', () => {
  it('renders the route for a signed-in user', () => {
    renderGuard({ user: makeUser() });

    expect(screen.getByText('Protected content')).toBeTruthy();
  });

  it('redirects to login when signed out', () => {
    renderGuard({ user: null });

    expect(screen.getByText('Login page')).toBeTruthy();
    expect(screen.queryByText('Protected content')).toBeNull();
  });

  it('waits rather than redirecting while the session is still unknown', () => {
    // Redirecting here would bounce a signed-in user to login on every reload.
    renderGuard({ user: null, loading: true });

    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByText('Login page')).toBeNull();
  });

  it('lets an unverified user through — the write gate is server-side', () => {
    renderGuard({ user: makeUser({ email_verified_at: null }) });

    expect(screen.getByText('Protected content')).toBeTruthy();
  });
});
