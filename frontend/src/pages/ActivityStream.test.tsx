/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const listStream = vi.fn();

vi.mock('../services/api', () => ({
  streamApi: {
    list: (...a: unknown[]) => listStream(...a),
  },
  spacesApi: {
    list: () => Promise.resolve([]),
  },
}));

const { default: ActivityStream } = await import('./ActivityStream');

function entry(over: Record<string, unknown> = {}) {
  return {
    id: 'e1',
    map_id: 'm1',
    map_name: 'Order to Cash',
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

function renderStream() {
  return render(
    <MemoryRouter>
      <ActivityStream />
    </MemoryRouter>
  );
}

beforeEach(() => {
  listStream.mockReset().mockResolvedValue({ entries: [entry()] });
});

afterEach(cleanup);

describe('ActivityStream', () => {
  it('shows attributed entries deep-linking to the change', async () => {
    renderStream();

    expect(await screen.findByText('Kev')).toBeTruthy();
    expect(screen.getByText(/Details updated on 'Pick stock'/)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Order to Cash' });
    expect(link.getAttribute('href')).toBe('/maps/m1/documentation#el-n1');
  });

  it('Followed Items narrows the stream', async () => {
    renderStream();
    await screen.findByText('Kev');

    fireEvent.click(screen.getByRole('button', { name: 'Followed Items' }));

    await waitFor(() => {
      expect(listStream).toHaveBeenLastCalledWith(
        expect.objectContaining({ followed: true })
      );
    });
  });

  it('filters by person', async () => {
    renderStream();
    await screen.findByText('Kev');

    fireEvent.change(screen.getByLabelText('Filter by person'), {
      target: { value: 'Priya' },
    });

    await waitFor(() => {
      expect(listStream).toHaveBeenLastCalledWith(
        expect.objectContaining({ actor: 'Priya' })
      );
    });
  });

  it('says when nothing has happened to followed items', async () => {
    listStream.mockResolvedValue({ entries: [] });
    renderStream();
    await waitFor(() => expect(listStream).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Followed Items' }));

    expect(
      await screen.findByText(/nothing has happened to what you follow/i)
    ).toBeTruthy();
  });
});
