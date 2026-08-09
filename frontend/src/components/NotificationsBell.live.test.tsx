/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { RealtimeMessage } from '../services/realtime';

const list = vi.fn();

vi.mock('../services/api', () => ({
  notificationsApi: {
    list: (...a: unknown[]) => list(...a),
    markRead: vi.fn().mockResolvedValue(undefined),
  },
}));

/** Capture the live handler so a test can play the server. */
const handlers = new Set<(message: RealtimeMessage) => void>();
vi.mock('../services/realtime', () => ({
  onMessage: (handler: (message: RealtimeMessage) => void) => {
    handlers.add(handler);
    return () => handlers.delete(handler);
  },
}));

const { default: NotificationsBell } = await import('./NotificationsBell');

beforeEach(() => {
  handlers.clear();
  list.mockReset().mockResolvedValue({ notifications: [], unread: 0 });
});

afterEach(cleanup);

describe('NotificationsBell, live', () => {
  it('a pushed notification updates the bell without a refresh', async () => {
    render(
      <MemoryRouter>
        <NotificationsBell />
      </MemoryRouter>
    );
    await screen.findByLabelText('Notifications, 0 unread');

    // The server pushes; the bell refetches and the count appears.
    list.mockResolvedValue({
      notifications: [
        {
          id: 'n1',
          kind: 'followed_change',
          map_id: 'm1',
          target_kind: null,
          target_id: null,
          actor_label: 'Priya',
          detail: "changed 'Order to Cash'",
          read: false,
          created_at: '2026-08-01T10:00:00Z',
        },
      ],
      unread: 1,
    });
    for (const handler of handlers) handler({ type: 'notification' });

    await waitFor(() => {
      expect(screen.getByLabelText('Notifications, 1 unread')).toBeTruthy();
    });
  });

  it('unrelated messages change nothing', async () => {
    render(
      <MemoryRouter>
        <NotificationsBell />
      </MemoryRouter>
    );
    await screen.findByLabelText('Notifications, 0 unread');
    list.mockClear();

    for (const handler of handlers) handler({ type: 'activity' });

    expect(list).not.toHaveBeenCalled();
  });
});
