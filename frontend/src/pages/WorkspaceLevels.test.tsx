/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { demandPlanning, phase, step } from '../test/outlines';
import { acme } from '../test/landscapes';
import { buildTree } from '../utils/landscape';

const getDiscovery = vi.fn();
const saveDiscovery = vi.fn();
const addLink = vi.fn();
const updateLink = vi.fn();
const removeLink = vi.fn();
const createBelow = vi.fn();
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  mapsApi: {
    getStates: () => Promise.resolve({ current: null, future: null }),
    getDiscovery: (...a: unknown[]) => getDiscovery(...a),
    saveDiscovery: (...a: unknown[]) => saveDiscovery(...a),
  },
  catalogueApi: { list: () => Promise.resolve([]) },
  landscapeApi: {
    addLink: (...a: unknown[]) => addLink(...a),
    updateLink: (...a: unknown[]) => updateLink(...a),
    removeLink: (...a: unknown[]) => removeLink(...a),
    createBelow: (...a: unknown[]) => createBelow(...a),
  },
}));

const { default: Workspace } = await import('./Workspace');

type Props = Partial<React.ComponentProps<typeof Workspace>>;

const reload = vi.fn();
/** A link's shape beside the map, as distinct from its row in Capture. */
const shape = (name: string) =>
  within(screen.getByLabelText('Maps')).getByRole('button', { name });
const onOpenProcess = vi.fn();
const onOpenLinked = vi.fn();

async function open(props: Props = {}, landscape = acme()) {
  render(
    <Workspace
      mapId="map-1"
      view="map"
      published={false}
      readOnly={false}
      organizationName="Acme Co"
      tabs={null}
      statusSlot={null}
      onOpenLinked={onOpenLinked}
      onOpenState={vi.fn()}
      onOpenDiagram={vi.fn()}
      levels={{ landscape, tree: buildTree(landscape), reload }}
      onOpenProcess={onOpenProcess}
      {...props}
    />,
  );
  await screen.findByLabelText('Maps');
}

beforeEach(() => {
  vi.resetAllMocks();
  getDiscovery.mockResolvedValue({ map_id: 'map-1', version: 1, ...demandPlanning() });
  saveDiscovery.mockResolvedValue({ version: 2, milestone_ids: {}, activity_ids: {} });
  reload.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('links to other processes', () => {
  it('shows where the work comes from and goes to, on the map and in capture', async () => {
    await open();

    const maps = screen.getByLabelText('Maps');
    expect(
      within(maps).getByRole('button', { name: 'Picks up from Purchase to order' }),
    ).toBeTruthy();
    expect(
      within(maps).getByRole('button', { name: 'Hands over to Payment run' }),
    ).toBeTruthy();
    const capture = screen.getByLabelText('Capture');
    expect(within(capture).getByText('Goods receipt')).toBeTruthy();
    expect(
      within(capture).getByRole('button', { name: /Hands over to Payment run/ }),
    ).toBeTruthy();
  });

  it('shows them beside the discovery map too', async () => {
    await open({ view: 'discovery' });

    expect(shape('Hands over to Payment run')).toBeTruthy();
  });

  it('opens a link in the side panel, and the process at its other end', async () => {
    await open();

    fireEvent.click(shape('Hands over to Payment run'));

    const panel = screen.getByLabelText('Link to another process');
    expect(within(panel).getByText('Acme Co / Finance')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Open Payment run' }));
    expect(onOpenProcess).toHaveBeenCalledWith('pay', 'l2');
  });

  it('arrives with the link it was opened through showing', async () => {
    await open({ initialLink: 'l1' });

    const panel = screen.getByLabelText('Link to another process');
    expect(within(panel).getByText('Purchase to order')).toBeTruthy();
    expect(within(panel).getByDisplayValue('Goods receipt')).toBeTruthy();
  });

  it('saves what is handed over when the box is left', async () => {
    updateLink.mockResolvedValue({});
    await open({ initialLink: 'l2' });

    const box = screen.getByLabelText('What is handed over?');
    fireEvent.change(box, { target: { value: 'Approved invoices ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.blur(box);

    await waitFor(() =>
      expect(updateLink).toHaveBeenCalledWith('map-1', 'l2', 'Approved invoices'),
    );
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it('does not save what did not change', async () => {
    await open({ initialLink: 'l1' });

    fireEvent.blur(screen.getByLabelText('What is handed over?'));

    expect(updateLink).not.toHaveBeenCalled();
  });

  it('removes a link', async () => {
    removeLink.mockResolvedValue(undefined);
    await open({ initialLink: 'l2' });

    fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));

    await waitFor(() => expect(removeLink).toHaveBeenCalledWith('map-1', 'l2'));
    expect(screen.queryByLabelText('Link to another process')).toBeNull();
  });

  it('adds a link by choosing a direction and a process', async () => {
    addLink.mockResolvedValue({ id: 'l3' });
    await open();

    fireEvent.click(screen.getByRole('button', { name: '+ Link to another process' }));
    const dialog = screen.getByRole('dialog');
    // Already handed over to: not offered again that way round.
    expect(within(dialog).queryByText('Payment run')).toBeNull();
    fireEvent.click(within(dialog).getByLabelText('This process picks up from'));
    expect(within(dialog).getByText('Payment run')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Find a process'), {
      target: { value: 'expen' },
    });
    expect(within(dialog).queryByText('Payment run')).toBeNull();
    fireEvent.click(within(dialog).getByText('Expenses'));

    await waitFor(() => expect(addLink).toHaveBeenCalledWith('map-1', 'in', 'exp'));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it('says so when nothing matches', async () => {
    await open();

    fireEvent.click(screen.getByRole('button', { name: '+ Link to another process' }));
    fireEvent.change(screen.getByLabelText('Find a process'), {
      target: { value: 'zzz' },
    });

    expect(screen.getByText(/No other process matches/)).toBeTruthy();
  });

  it('reports a link the server refuses', async () => {
    addLink.mockRejectedValue(new Error('Those two are already linked'));
    await open();

    fireEvent.click(screen.getByRole('button', { name: '+ Link to another process' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Expenses'));

    expect(await screen.findByText('Those two are already linked')).toBeTruthy();
  });

  it('lets a reader follow links but not change them', async () => {
    await open({ readOnly: true, initialLink: 'l2' });

    expect(screen.queryByRole('button', { name: 'Remove link' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: '+ Link to another process' }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Payment run' })).toBeTruthy();
  });

  it('shows the links of a process with no steps yet', async () => {
    getDiscovery.mockResolvedValue({
      map_id: 'map-1',
      version: 1,
      milestones: [],
      unassigned: [],
    });
    await open();

    expect(shape('Hands over to Payment run')).toBeTruthy();
  });

  it('has none without the levels', async () => {
    await open({ levels: null });

    expect(screen.queryByRole('button', { name: /^Hands over to/ })).toBeNull();
    expect(
      screen.queryByRole('button', { name: '+ Link to another process' }),
    ).toBeNull();
  });
});

describe('the level below a step', () => {
  it('creates a map below a step, points the step at it and opens it', async () => {
    createBelow.mockResolvedValue({ id: 'below' });
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 1'));
    const name = screen.getByLabelText<HTMLTextAreaElement>('What happens?').value;

    fireEvent.click(
      screen.getByRole('button', { name: 'Create a map below this step' }),
    );

    await waitFor(() => expect(onOpenLinked).toHaveBeenCalledWith('below'));
    expect(createBelow).toHaveBeenCalledWith('map-1', name);
    expect(JSON.stringify(saveDiscovery.mock.calls.at(-1))).toContain(
      '"linked_map_id":"below"',
    );
    expect(reload).toHaveBeenCalled();
  });

  it('names the map a step already has, and marks the step', async () => {
    const landscape = acme();
    const linked = step('s1', 'Pay suppliers', { linked_map_id: 'pay' });
    getDiscovery.mockResolvedValue({
      map_id: 'map-1',
      version: 1,
      ...demandPlanning(),
      milestones: [phase('p', 'P', [linked])],
    });
    await open({}, landscape);

    expect(screen.getByTitle('Has a map below')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Details of step 1'));
    expect(
      screen.getByText('This step has a map of its own: Payment run.'),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Create a map below this step' }),
    ).toBeNull();
  });
});

describe('a map below a step', () => {
  const below = () => {
    const landscape = acme();
    landscape.processes.push({
      ...landscape.processes[0],
      id: 'below',
      name: '3-way match',
      parent_map_id: 'map-1',
    });
    return landscape;
  };
  const parentOutline = {
    map_id: 'map-1',
    version: 1,
    unassigned: [],
    milestones: [
      phase('p', 'Match', [
        step('a', 'Check invoice'),
        step('b', '3-way match', { linked_map_id: 'below' }),
      ]),
    ],
  };

  beforeEach(() => {
    getDiscovery.mockImplementation((id: string) =>
      Promise.resolve(
        id === 'map-1'
          ? parentOutline
          : { map_id: 'below', version: 1, ...demandPlanning() },
      ),
    );
  });

  it('shows what leads into its step and what follows, from the process above', async () => {
    await open({ mapId: 'below' }, below());

    const before = await screen.findByRole('button', {
      name: 'From Check invoice, in Accounts payable',
    });
    // The step is the last of its process, so that process's link carries on.
    expect(
      screen.getByRole('button', { name: 'To Payment run, via Accounts payable' }),
    ).toBeTruthy();
    expect(
      within(screen.getByLabelText('Capture')).getByRole('button', {
        name: /Comes from Check invoice/,
      }),
    ).toBeTruthy();

    fireEvent.click(before);
    expect(onOpenProcess).toHaveBeenCalledWith('map-1');
    fireEvent.click(
      screen.getByRole('button', { name: 'To Payment run, via Accounts payable' }),
    );
    expect(onOpenProcess).toHaveBeenCalledWith('pay');
  });

  it('opens without them when the process above cannot be read', async () => {
    getDiscovery.mockImplementation((id: string) =>
      id === 'map-1'
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({ map_id: 'below', version: 1, ...demandPlanning() }),
    );
    await open({ mapId: 'below' }, below());

    expect(screen.queryByRole('button', { name: /^From / })).toBeNull();
  });
});
