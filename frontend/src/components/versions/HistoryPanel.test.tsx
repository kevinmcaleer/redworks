/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const list = vi.fn();

vi.mock('../../services/api', () => ({
  revisionsApi: {
    list: (...a: unknown[]) => list(...a),
  },
}));

// Offcanvas asks the window about breakpoints; jsdom has no matchMedia.
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as typeof window.matchMedia;

const { default: HistoryPanel } = await import('./HistoryPanel');

function event(over: Record<string, unknown> = {}) {
  return {
    id: 'e1',
    actor_label: 'Kev',
    change_type: 'details.updated',
    target_kind: 'node',
    target_id: 'n1',
    target_label: 'Pick stock',
    detail: "Details updated on 'Pick stock'",
    created_at: '2026-08-01T10:00:00Z',
    ...over,
  };
}

beforeEach(() => {
  list.mockReset().mockResolvedValue({ events: [event()], total: 1 });
});

afterEach(cleanup);

describe('HistoryPanel', () => {
  it('shows who did what, when', async () => {
    render(<HistoryPanel mapId="m1" onClose={() => {}} />);

    expect(await screen.findByText('Kev')).toBeTruthy();
    expect(screen.getByText("Details updated on 'Pick stock'")).toBeTruthy();
  });

  it('falls back to the change type when there is no sentence', async () => {
    list.mockResolvedValue({
      events: [event({ detail: null })],
      total: 1,
    });

    render(<HistoryPanel mapId="m1" onClose={() => {}} />);

    expect(await screen.findByText(/details updated — Pick stock/)).toBeTruthy();
  });

  it('pages through long histories', async () => {
    list.mockResolvedValue({
      events: Array.from({ length: 50 }, (_, index) =>
        event({ id: `e${index}` })
      ),
      total: 120,
    });

    render(<HistoryPanel mapId="m1" onClose={() => {}} />);
    const more = await screen.findByRole('button', { name: /show more \(70 older\)/i });

    fireEvent.click(more);

    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith('m1', 50, 50);
    });
  });

  it('says when nothing has changed', async () => {
    list.mockResolvedValue({ events: [], total: 0 });

    render(<HistoryPanel mapId="m1" onClose={() => {}} />);

    expect(await screen.findByText(/nothing has changed yet/i)).toBeTruthy();
  });
});
