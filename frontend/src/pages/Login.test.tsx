/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

const { default: Login } = await import('./Login');

beforeEach(() => navigate.mockReset());
afterEach(cleanup);

function renderLogin() {
  return render(
    <MemoryRouter>
      <Login />
    </MemoryRouter>
  );
}

/**
 * Login is a placeholder until Roadmap 03 (#23) implements real auth. These
 * tests pin its current behaviour so the rewrite has something to break.
 */
describe('Login (placeholder until #23)', () => {
  it('renders the sign-in form', () => {
    renderLogin();

    expect(screen.getByLabelText(/email/i)).toBeTruthy();
    expect(screen.getByLabelText(/password/i)).toBeTruthy();
  });

  it('offers both OAuth providers', () => {
    renderLogin();

    expect(screen.getByRole('button', { name: /google/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /microsoft/i })).toBeTruthy();
  });

  it('accepts typed credentials', () => {
    renderLogin();
    const email = screen.getByLabelText(/email/i) as HTMLInputElement;

    fireEvent.change(email, { target: { value: 'kev@example.com' } });

    expect(email.value).toBe('kev@example.com');
  });

  it('navigates home on submit — it does not authenticate yet', () => {
    const { container } = renderLogin();

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'kev@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'pw' } });
    // Submitting the form directly: jsdom does not run constraint validation,
    // so clicking the button is not a reliable way to reach onSubmit.
    fireEvent.submit(container.querySelector('form')!);

    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('OAuth buttons are inert placeholders', () => {
    renderLogin();

    fireEvent.click(screen.getByRole('button', { name: /google/i }));

    expect(navigate).not.toHaveBeenCalled();
  });
});
