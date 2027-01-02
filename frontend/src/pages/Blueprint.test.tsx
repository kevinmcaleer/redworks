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
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { acme } from '../test/landscapes';

// The views have their own tests; here only the shell and the switcher matter.
vi.mock('./Workspace', () => ({
  default: (props: {
    view: string;
    published: boolean;
    readOnly: boolean;
    tabs: React.ReactNode;
    onOpenLinked: (id: string) => void;
  }) => (
    <div>
      {props.tabs}
      <p>{props.view === 'map' ? 'Map view' : 'Discovery view'}</p>
      <p>{props.published ? 'published' : 'working'}</p>
      <p>{props.readOnly ? 'read only' : 'editable'}</p>
      <input aria-label="First box" />
      <button onClick={() => props.onOpenLinked('child')}>Open linked</button>
    </div>
  ),
}));
vi.mock('./MapEditor', () => ({ default: () => <div>Diagram view</div> }));
vi.mock('./DocumentationView', () => ({ default: () => <div>Documentation view</div> }));
vi.mock('../components/published/PublishedDiagram', () => ({
  default: () => <div>Published diagram</div>,
}));
vi.mock('../components/versions/SnapshotsPanel', () => ({
  default: () => <div>Versions panel</div>,
}));
vi.mock('../components/MermaidPane', () => ({
  default: ({ code }: { code: string }) => <pre>{code}</pre>,
}));
vi.mock('./DecisionEditor', () => ({ default: () => <div>Decision table</div> }));
vi.mock('../components/versions/HistoryPanel', () => ({
  default: () => <div>History panel</div>,
}));

const get = vi.fn();
const list = vi.fn();
const getCallers = vi.fn();
const getLandscape = vi.fn();
const update = vi.fn();
const remove = vi.fn();
const getCanvas = vi.fn();
const createDiagram = vi.fn();
const getMermaid = vi.fn();
const follow = vi.fn();
vi.mock('../services/api', () => ({
  mapsApi: {
    get: (...args: unknown[]) => get(...args),
    list: (...args: unknown[]) => list(...args),
    getCallers: (...args: unknown[]) => getCallers(...args),
    update: (...args: unknown[]) => update(...args),
    delete: (...args: unknown[]) => remove(...args),
    getCanvas: (...args: unknown[]) => getCanvas(...args),
    createDiagram: (...args: unknown[]) => createDiagram(...args),
    getMermaid: (...args: unknown[]) => getMermaid(...args),
  },
  landscapeApi: { get: (...args: unknown[]) => getLandscape(...args) },
  followsApi: {
    list: () => Promise.resolve([]),
    follow: (...args: unknown[]) => follow(...args),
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

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

/** Pick something from the More or Share menu. */
function choose(menu: string, item: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name: menu }));
  fireEvent.click(screen.getByRole('button', { name: item }));
}

function renderAt(path: string, role = 'editor') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WithAuth state={{ user: makeUser({ role }) }}>
        <Routes>
          <Route path="/maps/:mapId" element={<Blueprint />} />
          <Route path="/maps/:mapId/:view" element={<Blueprint />} />
          <Route path="*" element={<Where />} />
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
    diagram_generated_at: '2026-12-01T00:00:00Z',
  });
  list.mockReset().mockResolvedValue([
    { id: 'map-1', name: 'Customer Onboarding' },
    { id: 'parent', name: 'Order to Cash' },
    { id: 'grandparent', name: 'Trading' },
  ]);
  getCallers.mockReset().mockResolvedValue([]);
  getLandscape.mockReset().mockRejectedValue(new Error('no landscape'));
  update.mockReset();
  remove.mockReset().mockResolvedValue(undefined);
  getCanvas.mockReset().mockResolvedValue({ nodes: [], edges: [] });
  createDiagram.mockReset().mockResolvedValue({});
  getMermaid.mockReset().mockResolvedValue({ mermaid: 'flowchart LR' });
  follow.mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('the blueprint shell', () => {
  it('names the process', async () => {
    renderAt('/maps/map-1');

    expect(await screen.findByDisplayValue('Customer Onboarding')).toBeTruthy();
  });

  it('opens the Discovery Map when the address names no view', async () => {
    /** Capture comes before drawing, so that is where a blueprint starts. */
    renderAt('/maps/map-1');

    expect(await screen.findByText('Discovery view')).toBeTruthy();
  });

  it.each([
    ['discovery', 'Discovery view'],
    ['map', 'Map view'],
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

    fireEvent.click(screen.getByRole('tab', { name: 'Process map' }));

    expect(await screen.findByText('Map view')).toBeTruthy();
    expect(screen.getByDisplayValue('Customer Onboarding')).toBeTruthy();
  });

  it('leads with the two maps and the procedure, and shows another view as a tab while it is open', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Discovery map',
      'Process map',
      'Procedure',
      'Documents',
    ]);

    choose('More', 'Documentation');

    expect(await screen.findByText('Documentation view')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Documentation' })).toBeTruthy();
  });

  it('reports a blueprint it cannot load', async () => {
    get.mockRejectedValue(new Error('Process map not found'));

    renderAt('/maps/missing');

    expect(await screen.findByText('Process map not found')).toBeTruthy();
  });

  it('loads the blueprint once, not once per view switch', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    choose('More', 'Documentation');
    await screen.findByText('Documentation view');

    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  });
});

describe('the name', () => {
  it('is changed where it is read', async () => {
    update.mockResolvedValue({ id: 'map-1', name: 'Demand planning' });
    renderAt('/maps/map-1');
    const name = await screen.findByLabelText('Process name');

    fireEvent.change(name, { target: { value: ' Demand planning ' } });
    fireEvent.blur(name);

    await waitFor(() => expect(update).toHaveBeenCalledWith('map-1', { name: 'Demand planning' }));
    await waitFor(() => expect(screen.getByDisplayValue('Demand planning')).toBeTruthy());
  });

  it('goes back when it is cleared, escaped or refused', async () => {
    update.mockRejectedValue(new Error('no'));
    renderAt('/maps/map-1');
    const name = await screen.findByLabelText<HTMLInputElement>('Process name');

    fireEvent.change(name, { target: { value: ' ' } });
    fireEvent.blur(name);
    expect(name.value).toBe('Customer Onboarding');

    fireEvent.change(name, { target: { value: 'Other' } });
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(name.value).toBe('Customer Onboarding');
    expect(update).not.toHaveBeenCalled();

    fireEvent.change(name, { target: { value: 'Other' } });
    fireEvent.blur(name);
    await waitFor(() => expect(name.value).toBe('Customer Onboarding'));
  });

  it('hands the caret to the first box on Enter', async () => {
    renderAt('/maps/map-1');

    fireEvent.keyDown(await screen.findByLabelText('Process name'), { key: 'Enter' });

    expect(document.activeElement).toBe(screen.getByLabelText('First box'));
  });
});

describe('the working and the published version', () => {
  it('an editor starts on the working version', async () => {
    renderAt('/maps/map-1');

    expect(await screen.findByText('working')).toBeTruthy();
    expect(screen.getByText('editable')).toBeTruthy();
  });

  it('can look at the published version, and come back', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    choose('Share', 'See the published version');
    expect(await screen.findByText('published')).toBeTruthy();
    expect(screen.getByText('read only')).toBeTruthy();
    choose('More', 'Detailed diagram');
    expect(await screen.findByText('Published diagram')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Back to editing' }).at(-1)!);
    expect(await screen.findByText('Diagram view')).toBeTruthy();
  });

  it('a viewer only has the published version', async () => {
    renderAt('/maps/map-1', 'viewer');

    expect(await screen.findByText('published')).toBeTruthy();
    expect(screen.queryByLabelText('Process name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.queryByRole('button', { name: 'Versions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'History' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(screen.queryByRole('button', { name: 'Publish a version' })).toBeNull();
  });

  it('says so when nothing is published yet', async () => {
    get.mockResolvedValue({
      id: 'map-1',
      name: 'Customer Onboarding',
      published_snapshot_id: null,
    });
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    choose('Share', 'See the published version');

    expect(await screen.findByText(/nothing is published yet/i)).toBeTruthy();
    expect(screen.queryByText('Discovery view')).toBeNull();
  });
});

describe('the More and Share menus', () => {
  it.each([
    ['Share', 'Publish a version', 'Versions panel'],
    ['More', 'Versions', 'Versions panel'],
    ['More', 'History', 'History panel'],
    ['More', 'Mermaid source', 'flowchart LR'],
  ])('%s has %s', async (menu, item, expected) => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    choose(menu, item);

    expect(await screen.findByText(expected)).toBeTruthy();
  });

  it('says why the Mermaid source would not load', async () => {
    getMermaid.mockRejectedValue(new Error('Source offline'));
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    choose('More', 'Mermaid source');

    expect(await screen.findByText('Source offline')).toBeTruthy();
  });

  it('follows changes', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    choose('More', 'Follow changes');

    expect(follow).toHaveBeenCalledWith('map', 'map-1', 'map-1');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('button', { name: 'Stop following changes' })).toBeTruthy();
  });

  it('copies the link, and says whether it worked', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue('no');
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    choose('Share', 'Copy link');
    fireEvent.click(await screen.findByRole('button', { name: 'Link copied' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));

    expect(await screen.findByRole('button', { name: 'Copy failed' })).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe('opening the detailed diagram', () => {
  const undrawn = {
    id: 'map-1',
    name: 'Customer Onboarding',
    published_snapshot_id: null,
    diagram_generated_at: null,
  };

  it('draws it from the steps the first time', async () => {
    get.mockResolvedValue(undrawn);
    getCanvas.mockResolvedValue({ nodes: [{ id: 'n1' }], edges: [] });

    renderAt('/maps/map-1/diagram');

    expect(await screen.findByText('Diagram view')).toBeTruthy();
    expect(createDiagram).toHaveBeenCalledWith('map-1');
  });

  it('leaves a diagram laid out by hand alone', async () => {
    get.mockResolvedValue(undrawn);
    getCanvas.mockResolvedValue({ nodes: [{ id: 'n1' }], edges: [{ id: 'e1' }] });

    renderAt('/maps/map-1/diagram');

    expect(await screen.findByText('Diagram view')).toBeTruthy();
    expect(createDiagram).not.toHaveBeenCalled();
  });

  it('says why it could not be drawn', async () => {
    get.mockResolvedValue(undrawn);
    getCanvas.mockRejectedValue(new Error('Canvas offline'));

    renderAt('/maps/map-1/diagram');

    expect(await screen.findByText('Canvas offline')).toBeTruthy();
  });
});

describe('a decision table', () => {
  it('is one surface, with versions and history', async () => {
    get.mockResolvedValue({ id: 'map-1', name: 'Credit check', artifact_type: 'decision' });
    renderAt('/maps/map-1');

    expect(await screen.findByText('Decision table')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'Follow' }));
    expect(screen.getByRole('button', { name: 'Following' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Versions' }));
    expect(screen.getByText('Versions panel')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(screen.getByText('History panel')).toBeTruthy();
  });
});

/**
 * A linked process is called rather than contained, so "up" means whichever
 * parent you came down from. The trail is carried in the address because the
 * child cannot know that on its own.
 */
describe('the trail through linked processes', () => {
  it('leads only to the list for a process opened directly', async () => {
    renderAt('/maps/map-1/diagram');

    const trail = await screen.findByLabelText('Process hierarchy');
    expect(within(trail).getByRole('link', { name: 'Processes' })).toBeTruthy();
    expect(within(trail).queryByRole('button')).toBeNull();
  });

  it('names the areas a process sits in, and the process it is a step of', async () => {
    getLandscape.mockResolvedValue({
      organization_name: 'Acme Co',
      can_add: true,
      areas: [{ id: 'fin', parent_id: null, name: 'Finance', can_add: true, can_manage: true }],
      processes: [
        { id: 'ap', name: 'Accounts payable', area_id: 'fin', parent_map_id: null },
        { id: 'map-1', name: 'Customer Onboarding', area_id: 'fin', parent_map_id: 'ap' },
      ].map((each) => ({ ...each, steps: 1, roles: 1, pain_points: 0, systems: [] })),
      links: [],
    });
    renderAt('/maps/map-1/map');

    const trail = await screen.findByLabelText('Process hierarchy');
    const area = await within(trail).findByRole('link', { name: 'Finance' });
    expect(area.getAttribute('href')).toBe('/areas/fin');
    expect(
      within(trail).getByRole('link', { name: 'Accounts payable' }).getAttribute('href')
    ).toBe('/maps/ap/map');
  });

  it('adds this process to the trail when opening a linked one', async () => {
    renderAt('/maps/map-1/map');

    fireEvent.click(await screen.findByText('Open linked'));

    await waitFor(() => expect(get).toHaveBeenCalledWith('child'));
    const trail = await screen.findByLabelText('Process hierarchy');
    expect(await within(trail).findByText('Customer Onboarding')).toBeTruthy();
  });

  it('names each blueprint you came through, and where you are', async () => {
    renderAt('/maps/map-1/diagram?trail=grandparent,parent');

    const trail = await screen.findByLabelText('Process hierarchy');
    expect(await within(trail).findByText('Trading')).toBeTruthy();
    expect(within(trail).getByText('Order to Cash')).toBeTruthy();
    expect(screen.getByDisplayValue('Customer Onboarding')).toBeTruthy();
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
    expect(within(trail).getByText('Process')).toBeTruthy();
  });

  it('keeps the trail when switching between the views', async () => {
    renderAt('/maps/map-1/discovery?trail=parent');

    fireEvent.click(await screen.findByRole('tab', { name: 'Process map' }));

    expect(await screen.findByText('Map view')).toBeTruthy();
    const trail = screen.getByLabelText('Process hierarchy');
    expect(await within(trail).findByText('Order to Cash')).toBeTruthy();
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

describe('deleting the process you are in', () => {
  const confirmDelete = () => {
    choose('More', 'Delete process');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' })
    );
  };

  it('lands on the area it was in', async () => {
    getLandscape.mockResolvedValue(acme());
    renderAt('/maps/map-1');
    await screen.findByRole('link', { name: 'Finance' });

    confirmDelete();

    expect((await screen.findByTestId('where')).textContent).toBe('/areas/fin');
    expect(remove).toHaveBeenCalledWith('map-1');
  });

  it('lands on the process it is a step of', async () => {
    const landscape = acme();
    landscape.processes[0].parent_map_id = 'pay';
    getLandscape.mockResolvedValue(landscape);
    renderAt('/maps/map-1');
    await screen.findByRole('link', { name: 'Payment run' });

    confirmDelete();

    await waitFor(() => expect(get).toHaveBeenCalledWith('pay'));
  });

  it('lands on the process a future state would have replaced', async () => {
    get.mockResolvedValue({ id: 'map-1', name: 'Later', current_state_id: 'now' });
    renderAt('/maps/map-1');
    await screen.findByDisplayValue('Later');

    confirmDelete();

    await waitFor(() => expect(get).toHaveBeenCalledWith('now'));
  });

  it('lands at the top when its place is not known', async () => {
    renderAt('/maps/map-1');
    await screen.findByDisplayValue('Customer Onboarding');

    confirmDelete();

    expect((await screen.findByTestId('where')).textContent).toBe('/');
  });

  it('is not offered to somebody who cannot edit', async () => {
    renderAt('/maps/map-1', 'contributor');
    await screen.findByText('Discovery view');

    fireEvent.click(screen.getByRole('button', { name: 'More' }));

    expect(screen.getByRole('button', { name: 'History' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete process' })).toBeNull();
  });
});
