/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { demandPlanning } from '../test/outlines';

const api = vi.hoisted(() => ({ getDiscovery: vi.fn(), saveDiscovery: vi.fn() }));
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  mapsApi: {
    ...api,
    getStates: () => Promise.resolve({ current: null, future: null }),
  },
  catalogueApi: { list: () => Promise.resolve([]) },
}));

const { default: Workspace } = await import('./Workspace');

let statusSlot: HTMLElement;

async function open(readOnly = false) {
  render(
    <Workspace
      mapId="m"
      view="map"
      published={false}
      readOnly={readOnly}
      organizationName="Acme Foods"
      tabs={null}
      statusSlot={statusSlot}
      onOpenLinked={vi.fn()}
      onOpenState={vi.fn()}
      onOpenDiagram={vi.fn()}
    />
  );
  await screen.findByLabelText('Maps');
}

const map = () => within(screen.getByLabelText('Maps'));
const names = () =>
  map()
    .getAllByLabelText<HTMLInputElement>('Phase name on the map')
    .map((box) => box.value);

beforeEach(() => {
  statusSlot = document.createElement('div');
  document.body.append(statusSlot);
  api.getDiscovery
    .mockReset()
    .mockResolvedValue({ map_id: 'm', version: 1, ...demandPlanning() });
  api.saveDiscovery
    .mockReset()
    .mockResolvedValue({ version: 2, milestone_ids: {}, activity_ids: {} });
});

afterEach(() => {
  cleanup();
  statusSlot.remove();
});

describe('phases on the process map', () => {
  it('adds one between two others, ready to be named, then on to its step', async () => {
    await open();
    fireEvent.click(map().getByRole('button', { name: 'Add a phase after Prepare data' }));

    expect(names()).toEqual(['Prepare data', '', 'Forecast']);
    const box = document.activeElement as HTMLInputElement;
    expect(box).toBe(map().getAllByLabelText('Phase name on the map')[1]);
    fireEvent.change(box, { target: { value: 'Check' } });
    fireEvent.keyDown(box, { key: 'Enter' });

    expect(names()).toEqual(['Prepare data', 'Check', 'Forecast']);
    expect(document.activeElement).toBe(screen.getByLabelText('What happens?'));
    expect(screen.getByLabelText('Step 4', { selector: 'aside' })).toBeTruthy();
  });

  it('adds one at the end, and takes it back in one undo', async () => {
    await open();
    fireEvent.click(map().getByRole('button', { name: 'Add a phase after Forecast' }));
    expect(names()).toEqual(['Prepare data', 'Forecast', '']);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(names()).toEqual(['Prepare data', 'Forecast']);
  });

  it('only shows the names to someone who can only read', async () => {
    await open(true);
    expect(map().getByText('Forecast')).toBeTruthy();
    expect(map().queryByRole('button', { name: /^Add a phase/ })).toBeNull();
  });
});
