/** @vitest-environment jsdom */
/**
 * The conversation tab's edges.
 *
 * CommentsTab.test.tsx covers posting, replying and the delete rule. This file
 * takes the rest: who is offered which action, what happens when a call fails,
 * and the live update that makes a comment from another browser appear.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const list = vi.fn();
const add = vi.fn();
const edit = vi.fn();
const remove = vi.fn();
const markRead = vi.fn();
const followsList = vi.fn();
const follow = vi.fn();
const unfollow = vi.fn();

vi.mock('../../services/api', () => ({
  commentsApi: {
    list: (...a: unknown[]) => list(...a),
    add: (...a: unknown[]) => add(...a),
    edit: (...a: unknown[]) => edit(...a),
    remove: (...a: unknown[]) => remove(...a),
    markRead: (...a: unknown[]) => markRead(...a),
  },
  followsApi: {
    list: (...a: unknown[]) => followsList(...a),
    follow: (...a: unknown[]) => follow(...a),
    unfollow: (...a: unknown[]) => unfollow(...a),
  },
  roleAllows: (role: string, required: string) =>
    role === 'editor' || (role === 'contributor' && required !== 'editor'),
}));

type Listener = (message: Record<string, unknown>) => void;
let listener: Listener | null = null;

vi.mock('../../services/realtime', () => ({
  onMessage: (fn: Listener) => {
    listener = fn;
    return () => {
      listener = null;
    };
  },
}));

const { default: CommentsTab, UnreadBadge } = await import('./CommentsTab');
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

function renderTab({
  role = 'editor',
  isAdmin = true,
  targetKind = 'node' as 'node' | 'map',
  readOnly = false,
  onUnreadChanged,
}: {
  role?: string;
  isAdmin?: boolean;
  targetKind?: 'node' | 'map';
  readOnly?: boolean;
  onUnreadChanged?: (n: number) => void;
} = {}) {
  return render(
    <WithAuth state={{ user: makeUser({ role, is_admin: isAdmin }) }}>
      <CommentsTab
        mapId="m1"
        targetKind={targetKind}
        targetId="n1"
        readOnly={readOnly}
        onUnreadChanged={onUnreadChanged}
      />
    </WithAuth>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  listener = null;
  list.mockResolvedValue({ threads: [comment()], unread: 1 });
  add.mockResolvedValue(comment({ id: 'c2' }));
  edit.mockResolvedValue(comment());
  remove.mockResolvedValue(undefined);
  markRead.mockResolvedValue(undefined);
  followsList.mockResolvedValue([]);
  follow.mockResolvedValue(undefined);
  unfollow.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('loading', () => {
  it('reports comments that will not load', async () => {
    list.mockRejectedValue(new Error('Refused'));

    renderTab();

    expect(await screen.findByText('Refused')).toBeTruthy();
  });

  it('falls back to a general message when that failure is not an Error', async () => {
    list.mockRejectedValue('nope');

    renderTab();

    expect(await screen.findByText('Comments could not load')).toBeTruthy();
  });

  it('tells the caller the balloon is now empty', async () => {
    const onUnreadChanged = vi.fn();

    renderTab({ onUnreadChanged });

    await waitFor(() => expect(onUnreadChanged).toHaveBeenCalledWith(0));
  });

  it('carries on when marking read fails — it is not worth an error', async () => {
    markRead.mockRejectedValue(new Error('no'));

    renderTab();

    expect(await screen.findByText('Why two approvals?')).toBeTruthy();
  });

  it('says so when there is no conversation yet', async () => {
    list.mockResolvedValue({ threads: [], unread: 0 });

    renderTab();

    expect(await screen.findByText('No conversation here yet.')).toBeTruthy();
  });

  it('marks a comment that has been edited', async () => {
    list.mockResolvedValue({ threads: [comment({ edited: true })], unread: 0 });

    renderTab();

    expect(await screen.findByText(/· edited/)).toBeTruthy();
  });
});

describe('a comment from another browser', () => {
  it('appears without a refresh', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');
    list.mockClear();

    listener?.({ type: 'changed', change_type: 'comment.added', target_id: 'n1' });

    await waitFor(() => expect(list).toHaveBeenCalled());
  });

  it('ignores a change to a different element', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');
    list.mockClear();

    listener?.({ type: 'changed', change_type: 'comment.added', target_id: 'other' });

    expect(list).not.toHaveBeenCalled();
  });

  it('ignores a message that is not about a comment', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');
    list.mockClear();

    listener?.({ type: 'changed', change_type: 'node.moved', target_id: 'n1' });
    listener?.({ type: 'presence', change_type: 'comment.added', target_id: 'n1' });

    expect(list).not.toHaveBeenCalled();
  });
});

describe('following', () => {
  it('is offered only for an activity, not for the whole map', async () => {
    renderTab({ targetKind: 'map' });
    await screen.findByText('Why two approvals?');

    expect(screen.queryByRole('button', { name: /Follow this activity/ })).toBeNull();
    expect(followsList).not.toHaveBeenCalled();
  });

  it('starts following, and stops again', async () => {
    renderTab();

    fireEvent.click(await screen.findByRole('button', { name: 'Follow this activity' }));
    await waitFor(() => expect(follow).toHaveBeenCalledWith('node', 'n1', 'm1'));

    fireEvent.click(screen.getByRole('button', { name: 'Following this activity' }));
    await waitFor(() => expect(unfollow).toHaveBeenCalledWith('node', 'n1'));
  });

  it('shows the existing state when already following', async () => {
    followsList.mockResolvedValue([
      { target_kind: 'node', target_id: 'n1', map_id: 'm1', label: 'x' },
    ]);

    renderTab();

    expect(await screen.findByRole('button', { name: 'Following this activity' })).toBeTruthy();
  });

  it('puts the button back when the change is refused', async () => {
    follow.mockRejectedValue(new Error('no'));
    renderTab();

    fireEvent.click(await screen.findByRole('button', { name: 'Follow this activity' }));

    expect(
      await screen.findByRole('button', { name: 'Follow this activity' })
    ).toBeTruthy();
  });

  it('says nothing at all when the follow list cannot be read', async () => {
    followsList.mockRejectedValue(new Error('no'));

    renderTab();
    await screen.findByText('Why two approvals?');

    expect(screen.queryByRole('button', { name: /Follow this activity/ })).toBeNull();
  });
});

describe('who may do what', () => {
  it('offers the author Edit and Delete', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');

    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('lets an admin delete someone else’s comment, but not edit it', async () => {
    list.mockResolvedValue({
      threads: [comment({ author_id: 'someone-else', author_label: 'Ada' })],
      unread: 0,
    });

    renderTab({ isAdmin: true });
    await screen.findByText('Why two approvals?');

    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('offers a non-admin neither on someone else’s comment', async () => {
    list.mockResolvedValue({
      threads: [comment({ author_id: 'someone-else' })],
      unread: 0,
    });

    renderTab({ isAdmin: false });
    await screen.findByText('Why two approvals?');

    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('offers no Reply on a reply — threads stay one level deep', async () => {
    list.mockResolvedValue({
      threads: [comment({ replies: [comment({ id: 'c2', body: 'Because audit' })] })],
      unread: 0,
    });

    renderTab();
    await screen.findByText('Because audit');

    expect(screen.getAllByRole('button', { name: 'Reply' })).toHaveLength(1);
  });

  it('gives a read-only viewer no composer', async () => {
    renderTab({ readOnly: true });
    await screen.findByText('Why two approvals?');

    expect(screen.queryByLabelText('Comment')).toBeNull();
  });
});

describe('editing', () => {
  it('loads the comment into the box and saves the edit', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect((screen.getByLabelText('Comment') as HTMLTextAreaElement).value).toBe(
      'Why two approvals?'
    );

    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Reworded' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save edit' }));

    await waitFor(() => expect(edit).toHaveBeenCalledWith('m1', 'c1', 'Reworded'));
  });

  it('can be abandoned, clearing the box', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));

    expect((screen.getByLabelText('Comment') as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'Comment' })).toBeTruthy();
  });
});

describe('replying', () => {
  it('names who is being replied to, and can be cancelled', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');

    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(screen.getByText(/Replying to/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));

    expect(screen.queryByText(/Replying to/)).toBeNull();
  });
});

describe('when posting fails', () => {
  it('will not post an empty comment', async () => {
    renderTab();
    await screen.findByText('Why two approvals?');

    expect(screen.getByRole('button', { name: 'Comment' }).hasAttribute('disabled')).toBe(true);
  });

  it('reports the refusal', async () => {
    add.mockRejectedValue(new Error('Too long'));
    renderTab();
    await screen.findByText('Why two approvals?');

    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));

    expect(await screen.findByText('Too long')).toBeTruthy();
  });

  it('falls back to a general message when it is not an Error', async () => {
    add.mockRejectedValue('nope');
    renderTab();
    await screen.findByText('Why two approvals?');

    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));

    expect(await screen.findByText('That could not be posted')).toBeTruthy();
  });

  it('lets the error be dismissed', async () => {
    add.mockRejectedValue(new Error('Too long'));
    renderTab();
    await screen.findByText('Why two approvals?');
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await screen.findByText('Too long');

    fireEvent.click(screen.getByLabelText('Close alert'));

    await waitFor(() => expect(screen.queryByText('Too long')).toBeNull());
  });
});

describe('when deleting fails', () => {
  it('falls back to a general message when it is not an Error', async () => {
    remove.mockRejectedValue('nope');
    renderTab();
    await screen.findByText('Why two approvals?');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('That could not be deleted')).toBeTruthy();
  });
});

describe('UnreadBadge', () => {
  it('shows the count', () => {
    render(<UnreadBadge count={3} />);

    expect(screen.getByTestId('comment-unread').textContent).toBe('3');
  });

  it('shows nothing at all when there is nothing unread', () => {
    const { container } = render(<UnreadBadge count={0} />);

    expect(container.firstChild).toBeNull();
  });
});
