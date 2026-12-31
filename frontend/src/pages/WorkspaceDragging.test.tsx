/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

async function open(view: 'discovery' | 'map', readOnly = false) {
  render(
    <Workspace
      mapId="m"
      view={view}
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

/** Columns 100 wide side by side; cards and lanes 100 tall, one under another. */
function layOut(this: Element): DOMRect {
  const box = (left: number, top: number) =>
    ({ left, top, right: left + 100, bottom: top + 100, width: 100, height: 100 }) as DOMRect;
  const { phase, step, lane } = (this as HTMLElement).dataset;
  const nth = (selector: string, within: ParentNode) =>
    [...within.querySelectorAll(selector)].indexOf(this) * 100;
  if (phase) return box(nth('[data-phase]', document), 0);
  if (step) return box(0, nth('[data-step]', this.closest('[data-phase]') ?? document));
  if (lane !== undefined) return box(0, nth('[data-lane]', document));
  return { ...box(0, 0), right: 1000, bottom: 1000, width: 1000, height: 1000 };
}

function drag(element: Element, x: number, y: number) {
  fireEvent.pointerDown(element, { button: 0, clientX: 500, clientY: 500 });
  fireEvent.pointerMove(window, { clientX: x, clientY: y });
}
const drop = () => fireEvent.pointerUp(window);

const card = (name: string) =>
  document.querySelector(`.ws-board`)!.querySelector(`[data-step="${name}"]`)!;
const cards = () =>
  [...document.querySelectorAll('[data-phase]')].map((column) =>
    [...column.querySelectorAll<HTMLElement>('[data-step]')].map((c) => c.dataset.step)
  );
const lanes = () =>
  [...document.querySelectorAll('[data-lane]')].map((lane) => lane.textContent);

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(layOut);
  statusSlot = document.createElement('div');
  document.body.append(statusSlot);
  api.getDiscovery.mockReset().mockResolvedValue({
    map_id: 'm',
    version: 1,
    lane_order: [],
    ...demandPlanning(),
  });
  api.saveDiscovery
    .mockReset()
    .mockResolvedValue({ version: 2, milestone_ids: {}, activity_ids: {} });
});

afterEach(() => {
  cleanup();
  statusSlot.remove();
  vi.restoreAllMocks();
});

describe('dragging a card on the discovery map', () => {
  it('moves the step to the phase and place it is dropped, and can be undone', async () => {
    await open('discovery');

    drag(card('s3'), 150, 20);
    expect(card('s4').className).toContain('is-drop-before');
    drop();

    expect(cards()).toEqual([['s1', 's2'], ['s3', 's4']]);
    // The click that ends the drag is swallowed; the next one is not.
    await new Promise((resolve) => setTimeout(resolve));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(cards()).toEqual([['s1', 's2', 's3'], ['s4']]);
  });

  it('goes last when dropped below the cards', async () => {
    await open('discovery');
    drag(card('s3'), 150, 900);
    expect(document.querySelector('[data-phase="p2"] .ws-drop-end')).toBeTruthy();
    drop();
    expect(cards()[1]).toEqual(['s4', 's3']);
  });

  it('is still a click when the pointer hardly moves', async () => {
    await open('discovery');
    drag(card('s3'), 502, 501);
    drop();
    fireEvent.click(card('s3'));
    expect(screen.getByLabelText('Step 3', { selector: 'aside' })).toBeTruthy();
  });

  it('does not open the step it drops', async () => {
    await open('discovery');
    drag(card('s3'), 150, 20);
    drop();
    fireEvent.click(card('s3'));
    expect(screen.queryByLabelText('Step 3', { selector: 'aside' })).toBeNull();
  });

  it('is given up with Escape', async () => {
    await open('discovery');
    drag(card('s3'), 150, 20);
    fireEvent.keyDown(window, { key: 'Escape' });
    drop();
    expect(cards()).toEqual([['s1', 's2', 's3'], ['s4']]);
    expect(document.querySelector('.ws-ghost')).toBeNull();
  });

  it('scrolls the map when held at its edge', async () => {
    await open('discovery');
    const canvas = document.querySelector('.ws-canvas')!;
    drag(card('s3'), 990, 500);
    await waitFor(() => expect(canvas.scrollLeft).toBeGreaterThan(0));
    act(() => void drop());
  });

  it('is not for someone who can only read', async () => {
    await open('discovery', true);
    drag(card('s3'), 150, 20);
    drop();
    expect(cards()).toEqual([['s1', 's2', 's3'], ['s4']]);
  });
});

describe('dragging a lane on the process map', () => {
  it('reorders the lanes and saves the order', async () => {
    await open('map');
    expect(lanes()).toEqual(['Demand planner', 'Sales manager']);

    drag(screen.getByRole('button', { name: 'Sales manager' }), 10, 10);
    expect(document.querySelectorAll('.ws-drop-lane')).toHaveLength(2);
    drop();

    expect(lanes()).toEqual(['Sales manager', 'Demand planner']);
    await waitFor(() => expect(api.saveDiscovery).toHaveBeenCalled(), { timeout: 2000 });
    expect(api.saveDiscovery.mock.calls[0][1].lane_order).toEqual([
      'Sales manager',
      'Demand planner',
    ]);
    // What the save hands back must not put the lanes back.
    expect(lanes()).toEqual(['Sales manager', 'Demand planner']);
  });

  it('moves with Alt and an arrow key too', async () => {
    await open('map');
    const lane = () => screen.getByRole('button', { name: 'Demand planner' });
    fireEvent.keyDown(lane(), { key: 'ArrowUp', altKey: true });
    expect(lanes()).toEqual(['Demand planner', 'Sales manager']);
    fireEvent.keyDown(lane(), { key: 'ArrowDown', altKey: true });
    expect(lanes()).toEqual(['Sales manager', 'Demand planner']);
    fireEvent.keyDown(lane(), { key: 'ArrowUp', altKey: true });
    expect(lanes()).toEqual(['Demand planner', 'Sales manager']);
  });

  it('is not for someone who can only read', async () => {
    await open('map', true);
    expect(screen.queryByRole('button', { name: 'Sales manager' })).toBeNull();
    expect(screen.getAllByText('Sales manager').length).toBeGreaterThan(0);
  });
});
