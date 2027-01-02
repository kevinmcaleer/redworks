/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

const list = vi.fn();
const create = vi.fn();
const update = vi.fn();
const remove = vi.fn();
const overview = vi.fn();
vi.mock('../services/api', () => ({
  mapsApi: {
    list: (...a: unknown[]) => list(...a),
    create: (...a: unknown[]) => create(...a),
    update: (...a: unknown[]) => update(...a),
    delete: (...a: unknown[]) => remove(...a),
    getCallers: () => Promise.resolve([]),
    overview: () => overview(),
  },
  // The auth harness imports this from the same module.
  roleAllows: (role: string | undefined, required: string) => {
    const rank: Record<string, number> = { viewer: 0, contributor: 1, editor: 2 };
    return role !== undefined && rank[role] >= rank[required];
  },
}));

const { default: Home } = await import('./Home');
const { WithAuth, makeUser } = await import('../test/authHarness');

function map(over: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    organization_id: 'o1',
    team_id: null,
    parent_map_id: null,
    created_by: 'u1',
    name: 'Customer Onboarding',
    description: null,
    version: 1,
    status: 'draft',
    created_at: '2026-08-01T10:00:00Z',
    updated_at: '2026-08-01T10:00:00Z',
    ...over,
  };
}

function renderHome(state: Partial<import('../hooks/authContext').AuthState> = {}) {
  return render(
    <MemoryRouter>
      <WithAuth state={state}>
        <Home />
      </WithAuth>
    </MemoryRouter>
  );
}

beforeEach(() => {
  overview.mockReset().mockResolvedValue([]);
  navigate.mockReset();
  list.mockReset().mockResolvedValue([]);
  create.mockReset();
  update.mockReset();
  remove.mockReset();
});

afterEach(cleanup);

describe('Home', () => {
  it('shows a spinner while loading', () => {
    list.mockReturnValue(new Promise(() => {}));

    renderHome();

    expect(screen.getByText(/loading processes/i)).toBeTruthy();
  });

  it('lists maps returned by the API', async () => {
    list.mockResolvedValue([map(), map({ id: 'm2', name: 'Order Fulfilment' })]);

    renderHome();

    expect(await screen.findByText('Customer Onboarding')).toBeTruthy();
    expect(screen.getByText('Order Fulfilment')).toBeTruthy();
  });

  it('says which process a future state is for', async () => {
    list.mockResolvedValue([
      map(),
      map({ id: 'm2', name: 'Better onboarding', current_state_id: 'm1' }),
    ]);

    renderHome();

    expect(await screen.findByText('Future state of Customer Onboarding')).toBeTruthy();
  });

  it('contains no hardcoded demo data', async () => {
    list.mockResolvedValue([]);

    renderHome();

    await screen.findByText(/no processes yet/i);
    expect(screen.queryByText('Support Ticket Flow')).toBeNull();
    expect(list).toHaveBeenCalled();
  });

  it('shows an error with a retry that refetches', async () => {
    list.mockRejectedValueOnce(new Error('Network down'));

    renderHome();

    expect(await screen.findByText(/network down/i)).toBeTruthy();

    list.mockResolvedValue([map()]);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    expect(await screen.findByText('Customer Onboarding')).toBeTruthy();
  });

  it('starts a process straight away, ready to be named', async () => {
    create.mockResolvedValue(map({ id: 'new-1' }));
    renderHome();
    await screen.findByText(/no processes yet/i);

    fireEvent.click(screen.getByRole('button', { name: 'New process' }));

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('/maps/new-1', { state: { isNew: true } })
    );
    expect(create).toHaveBeenCalledWith({
      name: 'Untitled process',
      number_if_taken: true,
    });
  });

  it('reports a failed creation without navigating', async () => {
    create.mockRejectedValue(new Error('Confirm your email address first'));
    renderHome();
    await screen.findByText(/no processes yet/i);

    fireEvent.click(screen.getByRole('button', { name: 'New process' }));

    expect(await screen.findByText(/confirm your email address first/i)).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('links to each process', async () => {
    list.mockResolvedValue([map()]);

    renderHome();

    const link = await screen.findByRole('link', { name: 'Customer Onboarding' });
    expect(link.getAttribute('href')).toBe('/maps/m1');
  });

  it('says how big each process is, what it uses and what hurts', async () => {
    list.mockResolvedValue([map(), map({ id: 'm2', name: 'Payroll' })]);
    overview.mockResolvedValue([
      { map_id: 'm1', steps: 7, pain_points: 3, severe: 1, systems: ['SAP APO', 'Excel'] },
      { map_id: 'm2', steps: 0, pain_points: 0, severe: 0, systems: [] },
    ]);

    renderHome();

    expect(await screen.findByText('SAP APO, Excel')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
    expect(screen.getByText('3 open, 1 severe')).toBeTruthy();
    expect(screen.getByText('None open')).toBeTruthy();
  });

  it('finds a process by its name or by a system it uses', async () => {
    list.mockResolvedValue([map(), map({ id: 'm2', name: 'Payroll' })]);
    overview.mockResolvedValue([
      { map_id: 'm1', steps: 1, pain_points: 0, severe: 0, systems: ['SAP APO'] },
    ]);
    renderHome();
    await screen.findByText('SAP APO');
    const search = screen.getByRole('searchbox');

    fireEvent.change(search, { target: { value: 'apo' } });
    expect(screen.queryByText('Payroll')).toBeNull();
    expect(screen.getByText('Customer Onboarding')).toBeTruthy();

    fireEvent.change(search, { target: { value: 'pay' } });
    expect(screen.getByText('Payroll')).toBeTruthy();

    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText(/nothing matches/i)).toBeTruthy();
  });

  it('renames a map in place', async () => {
    list.mockResolvedValue([map()]);
    update.mockResolvedValue(map({ name: 'Renamed' }));

    renderHome();
    fireEvent.click(await screen.findByRole('button', { name: /rename/i }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(update).toHaveBeenCalledWith('m1', { name: 'Renamed' }));
    expect(await screen.findByText('Renamed')).toBeTruthy();
  });

  it('deletes a map after confirmation', async () => {
    list.mockResolvedValue([map()]);
    remove.mockResolvedValue(undefined);

    renderHome();
    fireEvent.click(await screen.findByRole('button', { name: /delete/i }));
    // Confirm in the modal, not the card button.
    const confirm = screen.getAllByRole('button', { name: /^delete$/i }).at(-1)!;
    fireEvent.click(confirm);

    await waitFor(() => expect(remove).toHaveBeenCalledWith('m1'));
    await waitFor(() => expect(screen.queryByText('Customer Onboarding')).toBeNull());
  });

  it('keeps the map listed when deletion fails', async () => {
    list.mockResolvedValue([map()]);
    remove.mockRejectedValue(new Error('Still referenced'));

    renderHome();
    fireEvent.click(await screen.findByRole('button', { name: /delete/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /^delete$/i }).at(-1)!);

    expect(await screen.findByText(/still referenced/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Customer Onboarding', hidden: true })).toBeTruthy();
  });

  it('badges a published map differently from a draft', async () => {
    list.mockResolvedValue([map({ status: 'published' })]);

    renderHome();

    expect(await screen.findByText('published')).toBeTruthy();
  });
});

describe('what a viewer is offered', () => {
  it('hides actions a viewer cannot take', async () => {
    // Offering Rename or Delete to someone who would only get a 403 is worse
    // than not offering them.
    list.mockResolvedValue([map()]);

    renderHome({ user: { ...makeUser(), role: 'viewer', is_admin: false } });

    expect(await screen.findByRole('link', { name: 'Customer Onboarding' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /rename/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New process' })).toBeNull();
  });

  it('still offers everything to an editor', async () => {
    list.mockResolvedValue([map()]);

    renderHome();

    expect(await screen.findByRole('button', { name: /rename/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New process' })).toBeTruthy();
  });
});
