/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

const forgotPassword = vi.fn();
const resetPassword = vi.fn();
const verifyEmail = vi.fn();
vi.mock('../services/api', () => ({
  authApi: {
    forgotPassword: (...a: unknown[]) => forgotPassword(...a),
    resetPassword: (...a: unknown[]) => resetPassword(...a),
    verifyEmail: (...a: unknown[]) => verifyEmail(...a),
  },
}));

const { default: Register } = await import('./Register');
const { default: ForgotPassword } = await import('./ForgotPassword');
const { default: ResetPassword } = await import('./ResetPassword');
const { default: VerifyEmail } = await import('./VerifyEmail');
const { WithAuth } = await import('../test/authHarness');

const signUp = vi.fn();
const refreshUser = vi.fn();

beforeEach(() => {
  navigate.mockReset();
  signUp.mockReset().mockResolvedValue(undefined);
  refreshUser.mockReset().mockResolvedValue(undefined);
  forgotPassword.mockReset().mockResolvedValue({ message: 'If that address has an account…' });
  resetPassword.mockReset().mockResolvedValue({ message: 'Password updated' });
  verifyEmail.mockReset().mockResolvedValue({ message: 'Email address confirmed' });
});

afterEach(cleanup);

function renderPage(element: React.ReactNode, route = '/') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <WithAuth state={{ user: null, signUp, refreshUser }}>{element}</WithAuth>
    </MemoryRouter>
  );
}

// ------------------------------------------------------------------ register

describe('Register', () => {
  function fill(password = 'a good password', confirm = 'a good password') {
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'new@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: password },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: confirm },
    });
  }

  it('creates the account and goes to the app', async () => {
    renderPage(<Register />);
    fill();

    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() =>
      expect(signUp).toHaveBeenCalledWith('new@example.com', 'a good password', undefined)
    );
    expect(navigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('passes an optional display name through', async () => {
    renderPage(<Register />);
    fill();
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: '  Kev  ' } });

    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() =>
      expect(signUp).toHaveBeenCalledWith('new@example.com', 'a good password', 'Kev')
    );
  });

  it('will not submit when the passwords differ', () => {
    renderPage(<Register />);
    fill('a good password', 'something else');

    expect(screen.getByText(/do not match/i)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /create account/i }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it('will not submit a password that is too short', () => {
    renderPage(<Register />);
    fill('short', 'short');

    expect(
      (screen.getByRole('button', { name: /create account/i }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it('reports a duplicate address from the server', async () => {
    signUp.mockRejectedValue(new Error('That email address is already registered'));
    renderPage(<Register />);
    fill();

    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText(/already registered/i)).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });
});

// ----------------------------------------------------------- forgot password

describe('ForgotPassword', () => {
  it('sends the request and reports back', async () => {
    renderPage(<ForgotPassword />);
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'kev@example.com' },
    });

    fireEvent.click(screen.getByRole('button', { name: /send reset link/i }));

    await waitFor(() => expect(forgotPassword).toHaveBeenCalledWith('kev@example.com'));
    expect(await screen.findByText(/if that address has an account/i)).toBeTruthy();
  });

  it('does not reveal whether the address exists', async () => {
    renderPage(<ForgotPassword />);
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'nobody@example.com' },
    });

    fireEvent.click(screen.getByRole('button', { name: /send reset link/i }));

    const message = await screen.findByText(/if that address has an account/i);
    expect(message.textContent).not.toMatch(/no account|not found|unknown/i);
  });

  it('reports a failure', async () => {
    forgotPassword.mockRejectedValue(new Error('Too many reset requests'));
    renderPage(<ForgotPassword />);
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'kev@example.com' },
    });

    fireEvent.click(screen.getByRole('button', { name: /send reset link/i }));

    expect(await screen.findByText(/too many reset requests/i)).toBeTruthy();
  });
});

// ------------------------------------------------------------ reset password

describe('ResetPassword', () => {
  it('refuses to render without a token', () => {
    renderPage(<ResetPassword />, '/reset-password');

    expect(screen.getByText(/link is incomplete/i)).toBeTruthy();
  });

  it('submits the new password with its token', async () => {
    renderPage(<ResetPassword />, '/reset-password?token=tok-123');
    fireEvent.change(screen.getByLabelText(/new password/i), {
      target: { value: 'a good password' },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'a good password' },
    });

    fireEvent.click(screen.getByRole('button', { name: /set new password/i }));

    await waitFor(() =>
      expect(resetPassword).toHaveBeenCalledWith('tok-123', 'a good password')
    );
    expect(await screen.findByText(/password updated/i)).toBeTruthy();
  });

  it('says other devices were signed out', async () => {
    renderPage(<ResetPassword />, '/reset-password?token=tok');
    fireEvent.change(screen.getByLabelText(/new password/i), {
      target: { value: 'a good password' },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'a good password' },
    });

    fireEvent.click(screen.getByRole('button', { name: /set new password/i }));

    expect(await screen.findByText(/signed out/i)).toBeTruthy();
  });

  it('reports an expired link', async () => {
    resetPassword.mockRejectedValue(new Error('That reset link is invalid or has expired'));
    renderPage(<ResetPassword />, '/reset-password?token=stale');
    fireEvent.change(screen.getByLabelText(/new password/i), {
      target: { value: 'a good password' },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'a good password' },
    });

    fireEvent.click(screen.getByRole('button', { name: /set new password/i }));

    expect(await screen.findByText(/invalid or has expired/i)).toBeTruthy();
  });
});

// ------------------------------------------------------------- verify email

describe('VerifyEmail', () => {
  it('redeems the token and confirms', async () => {
    renderPage(<VerifyEmail />, '/verify-email?token=tok-123');

    await waitFor(() => expect(verifyEmail).toHaveBeenCalledWith('tok-123'));
    expect(await screen.findByText(/email address confirmed/i)).toBeTruthy();
  });

  it('refreshes the signed-in user, whose verified flag just changed', async () => {
    renderPage(<VerifyEmail />, '/verify-email?token=tok-123');

    await waitFor(() => expect(refreshUser).toHaveBeenCalled());
  });

  it('spends the token only once', async () => {
    // The token is single-use, so a double render must not burn it twice.
    renderPage(<VerifyEmail />, '/verify-email?token=tok-123');

    await waitFor(() => expect(verifyEmail).toHaveBeenCalled());
    expect(verifyEmail).toHaveBeenCalledTimes(1);
  });

  it('reports a bad link', async () => {
    verifyEmail.mockRejectedValue(new Error('That confirmation link is invalid'));
    renderPage(<VerifyEmail />, '/verify-email?token=bad');

    expect(await screen.findByText(/link is invalid/i)).toBeTruthy();
  });

  it('handles a link with no token at all', () => {
    renderPage(<VerifyEmail />, '/verify-email');

    expect(screen.getByText(/incomplete/i)).toBeTruthy();
    expect(verifyEmail).not.toHaveBeenCalled();
  });
});
