/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { demandPlanning, phase, problem, step } from '../test/outlines';

const api = vi.hoisted(() => ({
  getDiscovery: vi.fn(),
  saveDiscovery: vi.fn(),
  getStates: vi.fn(),
  createFutureState: vi.fn(),
}));
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  mapsApi: api,
  catalogueApi: { list: () => Promise.resolve([]) },
}));

const { default: Workspace } = await import('./Workspace');

const NOW = { id: 'now', name: 'Demand planning' };
const NEXT = { id: 'next', name: 'Demand planning (future state)' };

const onOpenState = vi.fn();
let statusSlot: HTMLElement;

async function open(mapId: string, props = {}) {
  render(
    <Workspace
      mapId={mapId}
      view="discovery"
      published={false}
      readOnly={false}
      organizationName="Acme Foods"
      tabs={null}
      statusSlot={statusSlot}
      onOpenLinked={vi.fn()}
      onOpenState={onOpenState}
      onOpenDiagram={vi.fn()}
      {...props}
    />
  );
  await screen.findByLabelText('Maps');
}

const future = {
  milestones: [
    phase('q', 'Forecast', [
      step('t2', 'Clean sales history', {
        systems: ['SAP IBP'],
        data: { copied_from: 's2' },
      }),
      step('n', 'Load automatically'),
    ]),
  ],
  unassigned: [],
  problems: { t2: [problem('a2', { copied_from_id: 'a', status: 'resolved' })] },
};

beforeEach(() => {
  vi.resetAllMocks();
  statusSlot = document.createElement('div');
  document.body.append(statusSlot);
  api.getDiscovery.mockImplementation((id: string) =>
    Promise.resolve({
      map_id: id,
      version: 1,
      ...(id === 'next' ? future : { ...demandPlanning(), problems: { s2: [problem('a')] } }),
    })
  );
  api.saveDiscovery.mockResolvedValue({ version: 2, milestone_ids: {}, activity_ids: {} });
  api.getStates.mockResolvedValue({ current: NOW, future: NEXT });
});

afterEach(() => {
  cleanup();
  statusSlot.remove();
});

describe('starting a future state', () => {
  beforeEach(() => api.getStates.mockResolvedValue({ current: NOW, future: null }));

  it('saves the last edit, copies the process and goes there', async () => {
    api.createFutureState.mockResolvedValue(NEXT);
    await open('now');
    fireEvent.change(screen.getByLabelText('Step 1', { selector: 'input' }), {
      target: { value: 'Pull history' },
    });

    fireEvent.click(await screen.findByRole('button', { name: '+ Future state' }));

    await waitFor(() => expect(onOpenState).toHaveBeenCalledWith('next'));
    const saved = api.saveDiscovery.mock.calls[0][1];
    expect(saved.milestones[0].activities[0].label).toBe('Pull history');
    expect(api.saveDiscovery.mock.invocationCallOrder[0]).toBeLessThan(
      api.createFutureState.mock.invocationCallOrder[0]
    );
  });

  it('says so when it cannot', async () => {
    api.createFutureState.mockRejectedValue(new Error('This has one already.'));
    await open('now');
    fireEvent.click(await screen.findByRole('button', { name: '+ Future state' }));

    expect(await screen.findByText('This has one already.')).toBeTruthy();
    expect(onOpenState).not.toHaveBeenCalled();
  });

  it('is not offered to someone who can only read', async () => {
    await open('now', { readOnly: true });
    await waitFor(() => expect(api.getStates).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: '+ Future state' })).toBeNull();
  });
});

describe('a process with both states', () => {
  it('switches between them, and compares nothing on the current one', async () => {
    await open('now');

    const button = await screen.findByRole('button', { name: 'Future state' });
    expect(
      screen.getByRole('button', { name: 'Current state' }).getAttribute('aria-pressed')
    ).toBe('true');
    fireEvent.click(button);

    expect(onOpenState).toHaveBeenCalledWith('next');
    expect(screen.queryByRole('button', { name: /changes?$/ })).toBeNull();
  });

  it('marks and lists what the future state changes', async () => {
    await open('next');

    // One changed, one new, three no longer there.
    fireEvent.click(await screen.findByRole('button', { name: '5 changes' }));

    const list = within(screen.getByLabelText('What changed'));
    expect(list.getByText('SAP IBP replaces Excel')).toBeTruthy();
    expect(list.getAllByText('Removed')).toHaveLength(3);
    expect(list.getByText('1 of 1 pain point resolved')).toBeTruthy();
    const board = within(screen.getByLabelText('Maps'));
    expect(board.getByText('New')).toBeTruthy();
    expect(board.getByText('Changed')).toBeTruthy();

    fireEvent.click(list.getByRole('button', { name: /^New/ }));
    expect(screen.queryByLabelText('What changed')).toBeNull();
  });

  it('still opens when the current state cannot be read', async () => {
    const read = api.getDiscovery.getMockImplementation()!;
    api.getDiscovery.mockImplementation((id: string) =>
      id === 'now' ? Promise.reject(new Error('Never published')) : read(id)
    );
    await open('next', { published: true, readOnly: true });

    expect(await screen.findByRole('button', { name: 'Current state' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /changes?/ })).toBeNull();
  });
});
