/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

// The views have their own tests; here only the shell and the switcher matter.
vi.mock('./DiscoveryView', () => ({ default: () => <div>Discovery view</div> }));
vi.mock('./MapEditor', () => ({ default: () => <div>Diagram view</div> }));
vi.mock('./DocumentationView', () => ({ default: () => <div>Documentation view</div> }));
vi.mock('../components/published/PublishedOutline', () => ({
  default: () => <div>Published outline</div>,
}));
vi.mock('../components/published/PublishedDiagram', () => ({
  default: () => <div>Published diagram</div>,
}));
vi.mock('../components/versions/SnapshotsPanel', () => ({
  default: () => <div>Versions panel</div>,
}));
vi.mock('../components/versions/HistoryPanel', () => ({
  default: () => <div>History panel</div>,
}));

const get = vi.fn();
const list = vi.fn();
const getCallers = vi.fn();
vi.mock('../services/api', () => ({
  mapsApi: {
    get: (...args: unknown[]) => get(...args),
    list: (...args: unknown[]) => list(...args),
    getCallers: (...args: unknown[]) => getCallers(...args),
  },
  followsApi: {
    list: () => Promise.resolve([]),
    follow: () => Promise.resolve(undefined),
    unfollow: () => Promise.resolve(undefined),
  },
  playbacksApi: {
    list: () => Promise.resolve([]),
  },
  roleAllows: (role: string, required: string) =>
    role === 'editor' || (role === 'contributor' && required !== 'editor'),
}));

const { default: Blueprint } = await import('./Blueprint');
const { WithAuth, makeUser } = await import('../test/authHarness');

function renderAt(path: string, role = 'editor') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WithAuth state={{ user: makeUser({ role }) }}>
        <Routes>
          <Route path="/maps/:mapId" element={<Blueprint />} />
          <Route path="/maps/:mapId/:view" element={<Blueprint />} />
        </Routes>
      </WithAuth>
    </MemoryRouter>
  );
}

beforeEach(() => {
  get.mockReset().mockResolvedValue({
    id: 'map-1',
    name: 'Customer Onboarding',
    published_snapshot_id: 'snap-1',
  });
  list.mockReset().mockResolvedValue([
    { id: 'map-1', name: 'Customer Onboarding' },
    { id: 'parent', name: 'Order to Cash' },
    { id: 'grandparent', name: 'Trading' },
  ]);
  getCallers.mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe('the blueprint shell', () => {
  it('names the process', async () => {
    renderAt('/maps/map-1');

    expect(await screen.findByText('Customer Onboarding')).toBeTruthy();
  });

  it('opens the Discovery Map when the address names no view', async () => {
    /** Capture comes before drawing, so that is where a blueprint starts. */
    renderAt('/maps/map-1');

    expect(await screen.findByText('Discovery view')).toBeTruthy();
  });

  it.each([
    ['discovery', 'Discovery view'],
    ['diagram', 'Diagram view'],
    ['documentation', 'Documentation view'],
  ])('shows the %s view when the address names it', async (view, expected) => {
    renderAt(`/maps/map-1/${view}`);

    expect(await screen.findByText(expected)).toBeTruthy();
  });

  it('falls back to the Discovery Map for a view nobody has heard of', async () => {
    renderAt('/maps/map-1/wibble');

    expect(await screen.findByText('Discovery view')).toBeTruthy();
  });

  it('switches views without leaving the blueprint', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    fireEvent.click(screen.getByRole('tab', { name: /process diagram/i }));

    expect(await screen.findByText('Diagram view')).toBeTruthy();
    expect(screen.getByText('Customer Onboarding')).toBeTruthy();
  });

  it('offers all three views', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    expect(screen.getByRole('tab', { name: /discovery map/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /process diagram/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /documentation/i })).toBeTruthy();
  });

  it('reports a blueprint it cannot load', async () => {
    get.mockRejectedValue(new Error('Process map not found'));

    renderAt('/maps/missing');

    expect(await screen.findByText('Process map not found')).toBeTruthy();
  });

  it('loads the blueprint once, not once per view switch', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    fireEvent.click(screen.getByRole('tab', { name: /documentation/i }));
    await screen.findByText('Documentation view');

    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  });
});

describe('edit and view modes', () => {
  it('an editor starts in Edit mode with the toggle offered', async () => {
    renderAt('/maps/map-1');

    expect(await screen.findByText('Discovery view')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View' })).toBeTruthy();
  });

  it('View mode shows the published version of every view', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    fireEvent.click(screen.getByRole('button', { name: 'View' }));

    expect(await screen.findByText('Published outline')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /process diagram/i }));
    expect(await screen.findByText('Published diagram')).toBeTruthy();
  });

  it('a viewer has no toggle and only the published version', async () => {
    renderAt('/maps/map-1', 'viewer');

    expect(await screen.findByText('Published outline')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Versions' })).toBeNull();
  });

  it('says what View mode means when nothing is published yet', async () => {
    get.mockResolvedValue({
      id: 'map-1',
      name: 'Customer Onboarding',
      published_snapshot_id: null,
    });
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    fireEvent.click(screen.getByRole('button', { name: 'View' }));

    expect(await screen.findByText(/nothing is published yet/i)).toBeTruthy();
  });

  it('opens the Versions panel for an editor', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    fireEvent.click(screen.getByRole('button', { name: 'Versions' }));

    expect(await screen.findByText('Versions panel')).toBeTruthy();
  });

  it('opens the History panel', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    fireEvent.click(screen.getByRole('button', { name: 'History' }));

    expect(await screen.findByText('History panel')).toBeTruthy();
  });
});

/**
 * A linked process is called rather than contained, so "up" means whichever
 * parent you came down from. The trail is carried in the address because the
 * child cannot know that on its own.
 */
describe('the trail through linked processes', () => {
  it('shows no trail for a blueprint opened directly', async () => {
    renderAt('/maps/map-1/diagram');

    await screen.findByText('Diagram view');
    expect(screen.queryByLabelText('Process hierarchy')).toBeNull();
  });

  it('names each blueprint you came through, and where you are', async () => {
    renderAt('/maps/map-1/diagram?trail=grandparent,parent');

    const trail = await screen.findByLabelText('Process hierarchy');
    expect(await within(trail).findByText('Trading')).toBeTruthy();
    expect(within(trail).getByText('Order to Cash')).toBeTruthy();
    expect(within(trail).getByText('Customer Onboarding')).toBeTruthy();
  });

  it('goes back up to a parent with only the trail above it', async () => {
    renderAt('/maps/map-1/diagram?trail=grandparent,parent');

    const trail = await screen.findByLabelText('Process hierarchy');
    fireEvent.click(await within(trail).findByText('Order to Cash'));

    // The shell loads whichever blueprint the address now names.
    await waitFor(() => expect(get).toHaveBeenCalledWith('parent'));
  });

  it('still navigates when the names cannot be loaded', async () => {
    /** The ids are what make the trail work; the names only make it readable. */
    list.mockRejectedValue(new Error('offline'));
    renderAt('/maps/map-1/diagram?trail=parent');

    const trail = await screen.findByLabelText('Process hierarchy');
    expect(within(trail).getByText('Blueprint')).toBeTruthy();
  });

  it('keeps the trail when switching between the views', async () => {
    renderAt('/maps/map-1/discovery?trail=parent');

    fireEvent.click(await screen.findByText('Process Diagram'));

    expect(await screen.findByText('Diagram view')).toBeTruthy();
    expect(await screen.findByLabelText('Process hierarchy')).toBeTruthy();
  });
});

/**
 * Opened directly — from search, the Library, or a bookmark — there is no
 * trail to retrace. Saying what calls it is the only thing that tells a
 * reader this is a step of something rather than a stray blueprint.
 */
describe('what calls this blueprint', () => {
  const caller = {
    map_id: 'parent',
    map_name: 'Order to Cash',
    node_id: 'n1',
    node_label: 'Onboard the customer',
  };

  it('names the step it is called from', async () => {
    getCallers.mockResolvedValue([caller]);

    renderAt('/maps/map-1/diagram');

    const line = await screen.findByLabelText('Called from');
    expect(within(line).getByText('Order to Cash — Onboard the customer')).toBeTruthy();
  });

  it('offers every caller, because a linked process may have several', async () => {
    getCallers.mockResolvedValue([
      caller,
      { ...caller, map_id: 'other', map_name: 'Renewals', node_id: 'n2' },
    ]);

    renderAt('/maps/map-1/diagram');

    const line = await screen.findByLabelText('Called from');
    expect(within(line).getByText(/Order to Cash/)).toBeTruthy();
    expect(within(line).getByText(/Renewals/)).toBeTruthy();
  });

  it('falls back to the blueprint name when the step has no label', async () => {
    getCallers.mockResolvedValue([{ ...caller, node_label: null }]);

    renderAt('/maps/map-1/diagram');

    const line = await screen.findByLabelText('Called from');
    expect(within(line).getByText('Order to Cash')).toBeTruthy();
  });

  it('goes up to the caller, keeping the view you were on', async () => {
    getCallers.mockResolvedValue([caller]);
    renderAt('/maps/map-1/diagram');

    const line = await screen.findByLabelText('Called from');
    fireEvent.click(within(line).getByText('Order to Cash — Onboard the customer'));

    await waitFor(() => expect(get).toHaveBeenCalledWith('parent'));
    expect(await screen.findByText('Diagram view')).toBeTruthy();
  });

  it('says nothing when nothing calls it', async () => {
    renderAt('/maps/map-1/diagram');

    await screen.findByText('Diagram view');
    expect(screen.queryByLabelText('Called from')).toBeNull();
  });

  it('does not ask when the trail already says how you got here', async () => {
    getCallers.mockResolvedValue([caller]);

    renderAt('/maps/map-1/diagram?trail=parent');

    await screen.findByLabelText('Process hierarchy');
    expect(screen.queryByLabelText('Called from')).toBeNull();
    expect(getCallers).not.toHaveBeenCalled();
  });

  it('still opens the blueprint when the lookup fails', async () => {
    // A hint, not the page.
    getCallers.mockRejectedValue(new Error('offline'));

    renderAt('/maps/map-1/diagram');

    expect(await screen.findByText('Diagram view')).toBeTruthy();
    expect(screen.queryByLabelText('Called from')).toBeNull();
  });
});
