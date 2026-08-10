/** @vitest-environment jsdom */
/**
 * The published outline, read-only.
 *
 * Deliberately a plain nested list rather than the capture editor with its
 * inputs disabled — so these tests check it reads as a finished document, and
 * that every branch of "there is nothing here" says something useful.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import type { Discovery, DiscoveryActivity } from '../../services/api';

const getDiscovery = vi.fn();

vi.mock('../../services/api', () => ({
  mapsApi: { getDiscovery: (...a: unknown[]) => getDiscovery(...a) },
}));

import PublishedOutline from './PublishedOutline';

function activity(
  local_id: string,
  label: string,
  extras: Partial<DiscoveryActivity> = {}
): DiscoveryActivity {
  return { local_id, label, children: [], ...extras } as DiscoveryActivity;
}

function discovery(overrides: Partial<Discovery> = {}): Discovery {
  return {
    map_id: 'm1',
    version: 1,
    milestones: [],
    unassigned: [],
    ...overrides,
  };
}

function renderOutline() {
  render(<PublishedOutline mapId="m1" />);
}

beforeEach(() => {
  vi.clearAllMocks();
  getDiscovery.mockResolvedValue(discovery());
});

afterEach(cleanup);

describe('loading', () => {
  it('spins until the outline arrives', () => {
    getDiscovery.mockReturnValue(new Promise(() => {}));

    renderOutline();

    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('asks for the published version, not the working copy', async () => {
    renderOutline();

    await screen.findByText(/no outline/);
    expect(getDiscovery).toHaveBeenCalledWith('m1', true);
  });

  it('reports a failure', async () => {
    getDiscovery.mockRejectedValue(new Error('Not published'));

    renderOutline();

    expect(await screen.findByText('Not published')).toBeTruthy();
  });

  it('falls back to a general message when the failure is not an Error', async () => {
    getDiscovery.mockRejectedValue('nope');

    renderOutline();

    expect(await screen.findByText('The published outline could not load')).toBeTruthy();
  });
});

describe('the document', () => {
  it('says so when there is nothing published to read', async () => {
    renderOutline();

    expect(await screen.findByText('The published version has no outline.')).toBeTruthy();
  });

  it('lists each milestone and its activities', async () => {
    getDiscovery.mockResolvedValue(
      discovery({
        milestones: [
          {
            local_id: 'ms1',
            name: 'Capture',
            activities: [activity('a1', 'Take the call')],
          },
        ],
      })
    );

    renderOutline();

    expect(await screen.findByText('Capture')).toBeTruthy();
    expect(screen.getByText('Take the call')).toBeTruthy();
  });

  it('nests children under their parent activity', async () => {
    getDiscovery.mockResolvedValue(
      discovery({
        milestones: [
          {
            local_id: 'ms1',
            name: 'Capture',
            activities: [
              activity('a1', 'Take the call', {
                children: [activity('a2', 'Log the reason')],
              }),
            ],
          },
        ],
      })
    );

    renderOutline();

    const parent = (await screen.findByText('Take the call')).closest('li')!;
    expect(within(parent).getByText('Log the reason')).toBeTruthy();
  });

  it('names who does the work, when it was captured', async () => {
    getDiscovery.mockResolvedValue(
      discovery({
        milestones: [
          {
            local_id: 'ms1',
            name: 'Capture',
            activities: [activity('a1', 'Take the call', { participant: 'Support' })],
          },
        ],
      })
    );

    renderOutline();

    expect(await screen.findByText('Support')).toBeTruthy();
  });

  it('gives an unnamed activity a placeholder rather than an empty bullet', async () => {
    getDiscovery.mockResolvedValue(
      discovery({
        milestones: [
          { local_id: 'ms1', name: 'Capture', activities: [activity('a1', '')] },
        ],
      })
    );

    renderOutline();

    expect(await screen.findByText('Untitled activity')).toBeTruthy();
  });

  it('says when a stage is empty', async () => {
    getDiscovery.mockResolvedValue(
      discovery({ milestones: [{ local_id: 'ms1', name: 'Capture', activities: [] }] })
    );

    renderOutline();

    expect(await screen.findByText('Nothing in this stage.')).toBeTruthy();
  });

  it('shows a milestone’s colour when it has one', async () => {
    getDiscovery.mockResolvedValue(
      discovery({
        milestones: [
          { local_id: 'ms1', name: 'Capture', color: '#ff0000', activities: [] },
        ],
      })
    );

    const { container } = render(<PublishedOutline mapId="m1" />);

    await screen.findByText('Capture');
    expect(container.querySelector('.doc-milestone-color')).toBeTruthy();
  });

  it('collects activities that belong to no milestone', async () => {
    getDiscovery.mockResolvedValue(
      discovery({ unassigned: [activity('a9', 'Added on the diagram')] })
    );

    renderOutline();

    expect(await screen.findByText('Not in a milestone')).toBeTruthy();
    expect(screen.getByText('Added on the diagram')).toBeTruthy();
  });
});
