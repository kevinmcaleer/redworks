/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const listSpaces = vi.fn();
const listMaps = vi.fn();
const bulk = vi.fn();
const createSpace = vi.fn();
const setMapTags = vi.fn();

vi.mock('../services/api', () => ({
  spacesApi: {
    list: (...a: unknown[]) => listSpaces(...a),
    create: (...a: unknown[]) => createSpace(...a),
    update: vi.fn(),
    move: vi.fn(),
    copy: vi.fn(),
    archive: vi.fn(),
    restore: vi.fn(),
    remove: vi.fn(),
    members: () => Promise.resolve([]),
    setMembers: vi.fn(),
    setTags: vi.fn(),
  },
  mapsApi: {
    list: (...a: unknown[]) => listMaps(...a),
    create: vi.fn(),
  },
  mapFilingApi: {
    bulk: (...a: unknown[]) => bulk(...a),
    move: vi.fn(),
    copy: vi.fn(),
    setTags: (...a: unknown[]) => setMapTags(...a),
  },
  tagsApi: { suggest: () => Promise.resolve([]) },
  followsApi: { list: () => Promise.resolve([]) },
  groupsApi: { list: () => Promise.resolve([]) },
  organizationsApi: { members: () => Promise.resolve([]) },
  roleAllows: (role: string, required: string) =>
    role === 'editor' || (role === 'contributor' && required !== 'editor'),
}));

const { default: Library } = await import('./Library');
const { WithAuth, makeUser } = await import('../test/authHarness');

function space(over: Record<string, unknown> = {}) {
  return {
    id: 's1',
    parent_space_id: null,
    name: 'Finance',
    description: 'Money processes',
    inherit_permissions: true,
    archived: false,
    blueprint_count: 1,
    tags: [],
    can_blueprint: true,
    can_edit_space: true,
    can_manage: true,
    ...over,
  };
}

function blueprint(over: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    name: 'Budget process',
    status: 'draft',
    space_id: 's1',
    tags: ['core'],
    published_snapshot_id: null,
    updated_at: '2026-08-01T00:00:00Z',
    ...over,
  };
}

function renderLibrary(role = 'editor') {
  return render(
    <MemoryRouter>
      <WithAuth state={{ user: makeUser({ role }) }}>
        <Library />
      </WithAuth>
    </MemoryRouter>
  );
}

beforeEach(() => {
  listSpaces.mockReset().mockResolvedValue([
    space(),
    space({ id: 's2', parent_space_id: 's1', name: 'Payroll wing', blueprint_count: 0 }),
  ]);
  listMaps.mockReset().mockResolvedValue([
    blueprint(),
    blueprint({ id: 'm2', name: 'Unfiled process', space_id: null, tags: [] }),
  ]);
  bulk.mockReset().mockResolvedValue({ done: 1, refused: [] });
  createSpace.mockReset().mockResolvedValue(space({ id: 's3' }));
  setMapTags.mockReset().mockResolvedValue(['core']);
});

afterEach(cleanup);

describe('the Library', () => {
  it('shows the space tree with child spaces nested', async () => {
    renderLibrary();

    const tree = within(await screen.findByRole('navigation', { name: 'Spaces' }));
    expect(tree.getByText('Finance')).toBeTruthy();
    expect(tree.getByText('Payroll wing')).toBeTruthy();
    expect(tree.getByText('Unfiled')).toBeTruthy();
  });

  it('opens a space onto its blueprints', async () => {
    renderLibrary();
    const tree = within(await screen.findByRole('navigation', { name: 'Spaces' }));
    fireEvent.click(tree.getByText('Finance'));

    const shelf = within(document.querySelector('.library-main') as HTMLElement);
    expect(await shelf.findByText('Budget process')).toBeTruthy();
    expect(shelf.getByText('Money processes')).toBeTruthy();
    expect(shelf.queryByText('Unfiled process')).toBeNull();
  });

  it('lists recent blueprints as shortcuts', async () => {
    renderLibrary();

    const recent = (await screen.findByText('Recent')).closest('div') as HTMLElement;
    expect(within(recent).getByText('Budget process')).toBeTruthy();
  });

  it('multi-select offers the Blueworks bulk set', async () => {
    renderLibrary();
    const tree = within(await screen.findByRole('navigation', { name: 'Spaces' }));
    fireEvent.click(tree.getByText('Finance'));
    fireEvent.click(await screen.findByLabelText('Select Budget process'));

    expect(screen.getByText('1 selected')).toBeTruthy();
    for (const action of ['Move', 'Copy', 'Archive', 'Publish current version']) {
      expect(screen.getByRole('button', { name: action })).toBeTruthy();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Publish current version' }));
    await waitFor(() => {
      expect(bulk).toHaveBeenCalledWith('publish_current', ['m1'], null);
    });
  });

  it('creates a space in the selected place', async () => {
    renderLibrary();
    const tree = within(await screen.findByRole('navigation', { name: 'Spaces' }));
    fireEvent.click(tree.getByText('Finance'));
    fireEvent.click(screen.getByRole('button', { name: 'New space' }));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Audit' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    await waitFor(() => {
      expect(createSpace).toHaveBeenCalledWith('Audit', 's1');
    });
  });

  it('clicking a tag filters the shelf', async () => {
    listMaps.mockResolvedValue([
      blueprint(),
      blueprint({ id: 'm3', name: 'Untagged process', tags: [] }),
    ]);
    renderLibrary();
    const tree = within(await screen.findByRole('navigation', { name: 'Spaces' }));
    fireEvent.click(tree.getByText('Finance'));
    const shelf = within(document.querySelector('.library-main') as HTMLElement);
    await shelf.findByText('Untagged process');

    fireEvent.click(shelf.getByText('core'));

    expect(shelf.getByText('Budget process')).toBeTruthy();
    expect(shelf.queryByText('Untagged process')).toBeNull();
  });

  it('a viewer gets no space or blueprint creation', async () => {
    renderLibrary('viewer');
    await screen.findByRole('navigation', { name: 'Spaces' });

    expect(screen.queryByRole('button', { name: 'New space' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New blueprint' })).toBeNull();
  });
});
