/** @vitest-environment jsdom */
/**
 * The process list's edges.
 *
 * ProcessList.test.tsx covers the ordinary paths. This file takes archiving, the
 * "not visible to viewers" warning, and the failure branches — a rename or
 * delete that is refused must say so rather than appearing to have worked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { acme } from '../../test/landscapes';
import { buildTree } from '../../utils/landscape';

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
    published_snapshot_id: 'snap-1',
    created_at: '2026-08-01T10:00:00Z',
    updated_at: '2026-08-01T10:00:00Z',
    ...over,
  };
}

function renderList() {
  return render(
    <MemoryRouter>
      <WithAuth state={{ user: makeUser({ role: 'editor' }) }}>
        <ProcessList
          areaId=""
          name="Acme Co"
          tree={buildTree(acme())}
          onChanged={() => undefined}
        />
      </WithAuth>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  overview.mockResolvedValue([]);
  list.mockResolvedValue([map()]);
  update.mockResolvedValue(map());
  remove.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('what a card says', () => {
  it('warns when nothing has been published for viewers to see', async () => {
    list.mockResolvedValue([map({ published_snapshot_id: null })]);

    renderList();

    expect(await screen.findByText('not visible to viewers')).toBeTruthy();
  });

  it('does not warn about an archived blueprint — nobody expects to see it', async () => {
    list.mockResolvedValue([
      map({ published_snapshot_id: null, status: 'archived' }),
    ]);

    renderList();

    await screen.findByText('Customer Onboarding');
    expect(screen.queryByText('not visible to viewers')).toBeNull();
  });

  it('badges an archived blueprint in its own colour', async () => {
    list.mockResolvedValue([map({ status: 'archived' })]);

    renderList();

    expect(await screen.findByText('archived')).toBeTruthy();
  });

  it('shows a description when there is one', async () => {
    list.mockResolvedValue([map({ description: 'How a customer joins' })]);

    renderList();

    expect(await screen.findByText('How a customer joins')).toBeTruthy();
  });

  it('falls back to a dash when the timestamp cannot be read', async () => {
    list.mockResolvedValue([map({ updated_at: 'not a date' })]);

    renderList();

    expect(await screen.findByText(/Updated —/)).toBeTruthy();
  });
});

describe('archiving', () => {
  it('archives a draft, then reloads the list', async () => {
    renderList();
    await screen.findByText('Customer Onboarding');
    list.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));

    await waitFor(() => expect(update).toHaveBeenCalledWith('m1', { status: 'archived' }));
    await waitFor(() => expect(list).toHaveBeenCalled());
  });

  it('offers to unarchive one that is already archived', async () => {
    list.mockResolvedValue([map({ status: 'archived' })]);
    renderList();

    fireEvent.click(await screen.findByRole('button', { name: 'Unarchive' }));

    await waitFor(() => expect(update).toHaveBeenCalledWith('m1', { status: 'draft' }));
  });

  it('reports a refusal', async () => {
    update.mockRejectedValue(new Error('Not yours'));
    renderList();
    await screen.findByText('Customer Onboarding');

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));

    expect(await screen.findByText('Not yours')).toBeTruthy();
  });

  it('falls back to a general message when the refusal is not an Error', async () => {
    update.mockRejectedValue('nope');
    renderList();
    await screen.findByText('Customer Onboarding');

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));

    expect(await screen.findByText('Could not change that')).toBeTruthy();
  });
});

describe('failures that are not Errors', () => {
  it('still explains a list that would not load', async () => {
    list.mockRejectedValue('nope');

    renderList();

    expect(await screen.findByText('Could not load your processes')).toBeTruthy();
  });

  it('still explains a rename that failed', async () => {
    update.mockRejectedValue('nope');
    renderList();
    await screen.findByText('Customer Onboarding');

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Could not rename the process')).toBeTruthy();
  });

  it('still explains a deletion that failed', async () => {
    remove.mockRejectedValue('nope');
    renderList();
    await screen.findByText('Customer Onboarding');

    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    // Confirm in the modal, not the card button.
    fireEvent.click(screen.getAllByRole('button', { name: /^delete$/i }).at(-1)!);

    expect(await screen.findByText('Could not delete the process')).toBeTruthy();
  });
});

describe('empty submissions', () => {
  it('will not rename a blueprint to nothing', async () => {
    renderList();
    await screen.findByText('Customer Onboarding');

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(update).not.toHaveBeenCalled());
  });
});
