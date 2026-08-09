/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const list = vi.fn();
const add = vi.fn();
const remove = vi.fn();
const markRead = vi.fn();
const followsList = vi.fn();

vi.mock('../../services/api', () => ({
  commentsApi: {
    list: (...a: unknown[]) => list(...a),
    add: (...a: unknown[]) => add(...a),
    edit: vi.fn(),
    remove: (...a: unknown[]) => remove(...a),
    markRead: (...a: unknown[]) => markRead(...a),
  },
  followsApi: {
    list: (...a: unknown[]) => followsList(...a),
    follow: vi.fn().mockResolvedValue(undefined),
    unfollow: vi.fn().mockResolvedValue(undefined),
  },
  roleAllows: (role: string, required: string) =>
    role === 'editor' || (role === 'contributor' && required !== 'editor'),
}));

const { default: CommentsTab } = await import('./CommentsTab');
const { WithAuth, makeUser } = await import('../../test/authHarness');

function comment(over: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    author_id: 'user-1',
    author_label: 'Kev',
    body: 'Why two approvals?',
    edited: false,
    created_at: '2026-08-01T10:00:00Z',
    replies: [],
    ...over,
  };
}

function renderTab(role = 'editor') {
  return render(
    <WithAuth state={{ user: makeUser({ role }) }}>
      <CommentsTab mapId="m1" targetKind="node" targetId="n1" />
    </WithAuth>
  );
}

beforeEach(() => {
  list.mockReset().mockResolvedValue({ threads: [comment()], unread: 1 });
  add.mockReset().mockResolvedValue(comment({ id: 'c2' }));
  remove.mockReset().mockResolvedValue(undefined);
  markRead.mockReset().mockResolvedValue(undefined);
  followsList.mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe('CommentsTab', () => {
  it('shows the conversation and marks it read on open', async () => {
    renderTab();

    expect(await screen.findByText('Why two approvals?')).toBeTruthy();
    await waitFor(() => {
      expect(markRead).toHaveBeenCalledWith('m1', 'node', 'n1');
    });
  });

  it('posts a comment', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');

    fireEvent.change(screen.getByLabelText('Comment'), {
      target: { value: 'Audit asked for it.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));

    await waitFor(() => {
      expect(add).toHaveBeenCalledWith('m1', 'node', 'n1', 'Audit asked for it.', null);
    });
  });

  it('replies into the thread', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');

    // The comment's own Reply link opens the composer…
    fireEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0]);
    fireEvent.change(screen.getByLabelText('Comment'), {
      target: { value: 'Because of the audit.' },
    });
    // …whose submit is now also labelled Reply.
    const buttons = screen.getAllByRole('button', { name: 'Reply' });
    fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() => {
      expect(add).toHaveBeenCalledWith(
        'm1', 'node', 'n1', 'Because of the audit.', 'c1'
      );
    });
  });

  it('surfaces the refusal when the delete rule says no', async () => {
    remove.mockRejectedValue(
      new Error('This comment has replies, so it stays.')
    );
    renderTab();
    await screen.findByText('Why two approvals?');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(
      await screen.findByText(/this comment has replies, so it stays/i)
    ).toBeTruthy();
  });

  it('offers activity-level follow', async () => {
    renderTab();

    expect(
      await screen.findByRole('button', { name: 'Follow this activity' })
    ).toBeTruthy();
  });

  it('a viewer reads without a composer', async () => {
    renderTab('viewer');

    expect(await screen.findByText('Why two approvals?')).toBeTruthy();
    expect(screen.queryByLabelText('Comment')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
  });
});
