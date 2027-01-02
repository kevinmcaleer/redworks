/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { acme } from '../../test/landscapes';
import { buildTree } from '../../utils/landscape';

const onChanged = vi.fn();
const list = vi.fn();
const update = vi.fn();
const remove = vi.fn();
const overview = vi.fn();
vi.mock('../../services/api', () => ({
  mapsApi: {
    list: (...a: unknown[]) => list(...a),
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

const { default: ProcessList } = await import('./ProcessList');
const { WithAuth, makeUser } = await import('../../test/authHarness');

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

function renderList(
  state: Partial<import('../../hooks/authContext').AuthState> = {},
  areaId = '',
) {
  return render(
    <MemoryRouter>
      <WithAuth state={state}>
        <ProcessList
          areaId={areaId}
          name="Acme Co"
          tree={buildTree(acme())}
          onChanged={onChanged}
        />
      </WithAuth>
    </MemoryRouter>
  );
}

beforeEach(() => {
  overview.mockReset().mockResolvedValue([]);
  onChanged.mockReset();
  list.mockReset().mockResolvedValue([]);
  update.mockReset();
  remove.mockReset();
});

afterEach(cleanup);

describe('ProcessList', () => {
  it('shows a spinner while loading', () => {
    list.mockReturnValue(new Promise(() => {}));

    renderList();

    expect(screen.getByText(/loading processes/i)).toBeTruthy();
  });

  it('lists maps returned by the API', async () => {
    list.mockResolvedValue([map(), map({ id: 'm2', name: 'Order Fulfilment' })]);

    renderList();

    expect(await screen.findByText('Customer Onboarding')).toBeTruthy();
    expect(screen.getByText('Order Fulfilment')).toBeTruthy();
  });

  it('says which process a future state is for', async () => {
    list.mockResolvedValue([
      map(),
      map({ id: 'm2', name: 'Better onboarding', current_state_id: 'm1' }),
    ]);

    renderList();

    expect(await screen.findByText('Future state of Customer Onboarding')).toBeTruthy();
  });

  it('contains no hardcoded demo data', async () => {
    list.mockResolvedValue([]);

    renderList();

    await screen.findByText(/no processes yet/i);
    expect(screen.queryByText('Support Ticket Flow')).toBeNull();
    expect(list).toHaveBeenCalled();
  });

  it('shows an error with a retry that refetches', async () => {
    list.mockRejectedValueOnce(new Error('Network down'));

    renderList();

    expect(await screen.findByText(/network down/i)).toBeTruthy();

    list.mockResolvedValue([map()]);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    expect(await screen.findByText('Customer Onboarding')).toBeTruthy();
  });

  it('lists only what is inside the area, future states and archived ones too', async () => {
    list.mockResolvedValue([
      map({ id: 'pay', name: 'Payment run' }),
      map({ id: 'po', name: 'Purchase to order' }),
      map({ id: 'f1', name: 'Faster payment run', current_state_id: 'pay' }),
      map({ id: 'old', name: 'Old expenses', status: 'archived', space_id: 'fin' }),
    ]);

    renderList({}, 'fin');

    expect(await screen.findByRole('link', { name: 'Payment run' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Faster payment run' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Old expenses' })).toBeTruthy();
    expect(screen.queryByText('Purchase to order')).toBeNull();
  });

  it('links to each process', async () => {
    list.mockResolvedValue([map()]);

    renderList();

    const link = await screen.findByRole('link', { name: 'Customer Onboarding' });
    expect(link.getAttribute('href')).toBe('/maps/m1');
  });

  it('says how big each process is, what it uses and what hurts', async () => {
    list.mockResolvedValue([map(), map({ id: 'm2', name: 'Payroll' })]);
    overview.mockResolvedValue([
      { map_id: 'm1', steps: 7, pain_points: 3, severe: 1, systems: ['SAP APO', 'Excel'] },
      { map_id: 'm2', steps: 0, pain_points: 0, severe: 0, systems: [] },
    ]);

    renderList();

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
    renderList();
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

    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /rename/i }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(update).toHaveBeenCalledWith('m1', { name: 'Renamed' }));
    expect(await screen.findByText('Renamed')).toBeTruthy();
    expect(onChanged).toHaveBeenCalled();
  });

  it('deletes a map after confirmation', async () => {
    list.mockResolvedValue([map()]);
    remove.mockResolvedValue(undefined);

    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /delete/i }));
    // Confirm in the modal, not the card button.
    const confirm = screen.getAllByRole('button', { name: /^delete$/i }).at(-1)!;
    fireEvent.click(confirm);

    await waitFor(() => expect(remove).toHaveBeenCalledWith('m1'));
    await waitFor(() => expect(screen.queryByText('Customer Onboarding')).toBeNull());
    expect(onChanged).toHaveBeenCalled();
  });

  it('keeps the map listed when deletion fails', async () => {
    list.mockResolvedValue([map()]);
    remove.mockRejectedValue(new Error('Still referenced'));

    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /delete/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /^delete$/i }).at(-1)!);

    expect(await screen.findByText(/still referenced/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Customer Onboarding', hidden: true })).toBeTruthy();
  });

  it('badges a published map differently from a draft', async () => {
    list.mockResolvedValue([map({ status: 'published' })]);

    renderList();

    expect(await screen.findByText('published')).toBeTruthy();
  });
});

describe('what a viewer is offered', () => {
  it('hides actions a viewer cannot take', async () => {
    // Offering Rename or Delete to someone who would only get a 403 is worse
    // than not offering them.
    list.mockResolvedValue([map()]);

    renderList({ user: { ...makeUser(), role: 'viewer', is_admin: false } });

    expect(await screen.findByRole('link', { name: 'Customer Onboarding' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /rename/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
  });

  it('still offers everything to an editor', async () => {
    list.mockResolvedValue([map()]);

    renderList();

    expect(await screen.findByRole('button', { name: /rename/i })).toBeTruthy();
  });
});
