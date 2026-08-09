/** @vitest-environment jsdom */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RequireAdmin from './RequireAdmin';
import { WithAuth, makeUser } from '../test/authHarness';
import type { AuthState } from '../hooks/authContext';

afterEach(cleanup);

function renderGuard(state: Partial<AuthState>) {
  return render(
    <MemoryRouter initialEntries={['/admin']}>
      <WithAuth state={state}>
        <Routes>
          <Route element={<RequireAdmin />}>
            <Route path="/admin" element={<p>Admin content</p>} />
          </Route>
        </Routes>
      </WithAuth>
    </MemoryRouter>
  );
}

describe('RequireAdmin', () => {
  it('renders the page for an administrator', () => {
    renderGuard({ user: makeUser({ is_admin: true }) });

    expect(screen.getByText('Admin content')).toBeTruthy();
  });

  it('explains rather than redirecting for a non-administrator', () => {
    // Someone following a link to a page they cannot use is better told why
    // than silently bounced somewhere else.
    renderGuard({ user: makeUser({ is_admin: false }) });

    expect(screen.getByText(/administrators only/i)).toBeTruthy();
    expect(screen.queryByText('Admin content')).toBeNull();
  });

  it('offers a way back', () => {
    renderGuard({ user: makeUser({ is_admin: false }) });

    expect(
      screen.getByRole('link', { name: /back to your process maps/i })
    ).toBeTruthy();
  });

  it('refuses an editor who is not an administrator', () => {
    renderGuard({ user: makeUser({ role: 'editor', is_admin: false }) });

    expect(screen.queryByText('Admin content')).toBeNull();
  });
});
