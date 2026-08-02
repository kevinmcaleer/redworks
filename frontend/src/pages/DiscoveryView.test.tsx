/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { WithAuth } from '../test/authHarness';

const getDiscovery = vi.fn();
const saveDiscovery = vi.fn();
// The factory is hoisted above the file, so the error class has to be defined
// inside it rather than referenced from the module scope.
vi.mock('../services/api', async () => {
  const actual = await vi.importActual<typeof import('../services/api')>(
    '../services/api'
  );
  return {
    ...actual,
    mapsApi: {
      getDiscovery: (...a: unknown[]) => getDiscovery(...a),
      saveDiscovery: (...a: unknown[]) => saveDiscovery(...a),
    },
  };
});
vi.mock('../styles/discovery.css', () => ({}));
vi.mock('../components/MermaidPane', () => ({
  default: ({ code }: { code: string }) => <pre data-testid="mermaid">{code}</pre>,
}));

const { ApiError } = await import('../services/api');
const { default: DiscoveryView } = await import('./DiscoveryView');

const LOADED = {
  map_id: 'map-1',
  version: 1,
  milestones: [
    {
      id: 'm-uuid',
      local_id: '',
      name: 'Capture',
      activities: [{ id: 'a-uuid', local_id: '', label: 'Take the order', children: [] }],
    },
  ],
  unassigned: [],
};

function renderView(role: 'editor' | 'viewer' = 'editor') {
  return render(
    <WithAuth state={{ user: { ...makeCurrentUser(), role } }}>
      <DiscoveryView mapId="map-1" />
    </WithAuth>
  );
}

function makeCurrentUser() {
  return {
    id: 'user-1',
    email: 'kev@example.com',
    display_name: 'Kev',
    avatar_url: null,
    is_active: true,
    email_verified_at: '2026-08-02T00:00:00Z',
    created_at: '2026-08-01T00:00:00Z',
    organization_id: 'org-1',
    organization_name: 'Test Organization',
    role: 'editor' as const,
    is_admin: false,
  };
}

beforeEach(() => {
  getDiscovery.mockReset().mockResolvedValue(LOADED);
  saveDiscovery.mockReset().mockResolvedValue({
    ...LOADED,
    version: 2,
    milestone_ids: {},
    activity_ids: {},
  });
});

afterEach(cleanup);

describe('the discovery view', () => {
  it('shows a spinner while the outline loads', () => {
    getDiscovery.mockReturnValue(new Promise(() => {}));

    renderView();

    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('renders the outline panel and the board over the same content', async () => {
    renderView();

    await waitFor(() => expect(screen.getAllByDisplayValue('Capture')).toHaveLength(2));
    expect(screen.getAllByDisplayValue('Take the order')).toHaveLength(2);
  });

  it('offers a retry when the outline will not load', async () => {
    getDiscovery.mockRejectedValueOnce(new Error('Process map not found'));

    renderView();

    expect(await screen.findByText('Process map not found')).toBeTruthy();
    getDiscovery.mockResolvedValue(LOADED);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() => expect(screen.getAllByDisplayValue('Capture')).toHaveLength(2));
  });

  it('renders the outline as Mermaid', async () => {
    renderView();

    await waitFor(() => expect(screen.getByTestId('mermaid')).toBeTruthy());
    const code = screen.getByTestId('mermaid').textContent ?? '';
    expect(code).toContain('subgraph m1["Capture"]');
    expect(code).toContain('a1["Take the order"]');
  });

  it('saves on demand', async () => {
    renderView();
    await waitFor(() => expect(screen.getAllByDisplayValue('Capture')).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(saveDiscovery).toHaveBeenCalled());
    expect(await screen.findByText(/^saved$/i)).toBeTruthy();
  });

  it('shows the conflict banner and offers a reload', async () => {
    saveDiscovery.mockRejectedValue(new ApiError(409, 'Stale outline'));
    renderView();
    await waitFor(() => expect(screen.getAllByDisplayValue('Capture')).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(await screen.findByText(/someone else saved this blueprint first/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /reload from server/i })).toBeTruthy();
  });

  it('reports a save that simply failed', async () => {
    saveDiscovery.mockRejectedValue(new Error('Network down'));
    renderView();
    await waitFor(() => expect(screen.getAllByDisplayValue('Capture')).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(await screen.findByText('Network down')).toBeTruthy();
  });

  it('offers a viewer no way to change anything', async () => {
    renderView('viewer');

    await waitFor(() => expect(screen.getAllByDisplayValue('Capture')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: /^save$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /\+ milestone/i })).toBeNull();
    expect(screen.getAllByDisplayValue('Take the order')[0]).toHaveProperty(
      'readOnly',
      true
    );
  });
});
