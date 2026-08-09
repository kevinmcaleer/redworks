/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const list = vi.fn();
const markRead = vi.fn();

vi.mock('../services/api', () => ({
  notificationsApi: {
    list: (...a: unknown[]) => list(...a),
    markRead: (...a: unknown[]) => markRead(...a),
  },
}));

const { default: NotificationsBell } = await import('./NotificationsBell');

function notification(over: Record<string, unknown> = {}) {
  return {
    id: 'n1',
    kind: 'followed_change',
    map_id: 'm1',
    target_kind: null,
    target_id: null,
    actor_label: 'Priya',
    detail: "changed 'Order to Cash'",
    read: false,
    created_at: '2026-08-01T10:00:00Z',
    ...over,
  };
}

beforeEach(() => {
  list.mockReset().mockResolvedValue({
    notifications: [notification()],
    unread: 1,
  });
  markRead.mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

function renderBell() {
  return render(
    <MemoryRouter>
      <NotificationsBell />
    </MemoryRouter>
  );
}

describe('NotificationsBell', () => {
  it('wears the unread count', async () => {
    renderBell();

    expect(
      await screen.findByLabelText('Notifications, 1 unread')
    ).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
  });

  it('lists what happened', async () => {
    renderBell();
    fireEvent.click(await screen.findByLabelText('Notifications, 1 unread'));

    expect(await screen.findByText(/changed 'Order to Cash'/)).toBeTruthy();
    expect(screen.getByText('Priya')).toBeTruthy();
  });

  it('closing the menu marks everything read', async () => {
    renderBell();
    const bell = await screen.findByLabelText('Notifications, 1 unread');

    fireEvent.click(bell); // open
    fireEvent.click(bell); // close

    await waitFor(() => {
      expect(markRead).toHaveBeenCalled();
    });
  });
});
