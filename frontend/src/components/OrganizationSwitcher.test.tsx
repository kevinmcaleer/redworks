/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AuthState } from '../hooks/authContext';

const mine = vi.fn();
const create = vi.fn();
const switchTo = vi.fn();
vi.mock('../services/api', () => ({
  organizationsApi: {
    mine: () => mine(),
    create: (...a: unknown[]) => create(...a),
    switchTo: (...a: unknown[]) => switchTo(...a),
  },
}));
const loadPage = vi.fn();
vi.mock('../utils/pageLoad', () => ({ loadPage: (path: string) => loadPage(path) }));

const { default: OrganizationSwitcher } = await import('./OrganizationSwitcher');
const { WithAuth, makeUser } = await import('../test/authHarness');

async function open(state: Partial<AuthState> = {}) {
  render(
    <MemoryRouter>
      <WithAuth state={state}>
        <OrganizationSwitcher />
      </WithAuth>
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Test Organization' }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mine.mockResolvedValue([
    { id: 'org-1', name: 'Test Organization', is_current: true },
    { id: 'org-2', name: 'Acme Foods', is_current: false },
  ]);
  switchTo.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('switching organisation', () => {
  it('switches, then loads everything afresh', async () => {
    await open();

    fireEvent.click(await screen.findByRole('button', { name: 'Acme Foods' }));

    await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/'));
    expect(switchTo).toHaveBeenCalledWith('org-2');
  });

  it('does nothing for the one already open', async () => {
    await open();
    await screen.findByRole('button', { name: 'Acme Foods' });

    fireEvent.click(screen.getAllByRole('button', { name: 'Test Organization' })[1]);

    expect(switchTo).not.toHaveBeenCalled();
  });

  it('offers adding people to admins only', async () => {
    await open({ user: makeUser({ is_admin: false }) });
    expect(screen.queryByText('Add people')).toBeNull();
    cleanup();

    await open();
    expect(screen.getByText('Add people')).toBeTruthy();
  });

  it('still names the organisation when the list will not load', async () => {
    mine.mockRejectedValue(new Error('offline'));

    await open();

    expect(screen.getByText('New organisation')).toBeTruthy();
  });

  it('shows nothing to somebody in no organisation', () => {
    const { container } = render(
      <WithAuth state={{ user: makeUser({ organization_name: null }) }}>
        <OrganizationSwitcher />
      </WithAuth>
    );

    expect(container.textContent).toBe('');
  });
});

describe('starting an organisation', () => {
  it('creates it and opens it', async () => {
    create.mockResolvedValue({ id: 'org-3' });
    await open();
    fireEvent.click(screen.getByText('New organisation'));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Brightwater ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/'));
    expect(create).toHaveBeenCalledWith('Brightwater');
  });

  it('says why it could not', async () => {
    create.mockRejectedValue(new Error('Name taken'));
    await open();
    fireEvent.click(screen.getByText('New organisation'));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('Name taken')).toBeTruthy();
    expect(loadPage).not.toHaveBeenCalled();
  });
});
