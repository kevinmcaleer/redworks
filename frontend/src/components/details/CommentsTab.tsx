import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Form } from 'react-bootstrap';
import { commentsApi, followsApi, type Comment, type TargetKind } from '../../services/api';
import { onMessage } from '../../services/realtime';
import { useAuth } from '../../hooks/useAuth';

interface CommentsTabProps {
  mapId: string;
  targetKind: TargetKind;
  targetId: string;
  readOnly?: boolean;
  /** Fired when the unread count changes, so the tab badge stays honest. */
  onUnreadChanged?: (unread: number) => void;
}

/**
 * The conversation on one element: threads, replies, the deletion rules.
 *
 * Opening the tab marks the conversation read — a balloon that survived being
 * looked at would train people to ignore balloons.
 */
function CommentsTab({
  mapId,
  targetKind,
  targetId,
  readOnly = false,
  onUnreadChanged,
}: CommentsTabProps) {
  const { user, isAdmin, can } = useAuth();
  const [threads, setThreads] = useState<Comment[]>([]);
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [editing, setEditing] = useState<Comment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [following, setFollowing] = useState<boolean | null>(null);

  const canComment = !readOnly && can('contributor');

  const load = useCallback(
    () =>
      commentsApi
        .list(mapId, targetKind, targetId)
        .then((page) => setThreads(page.threads))
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Comments could not load');
        }),
    [mapId, targetKind, targetId]
  );

  useEffect(() => {
    void load().then(() =>
      // Looking at the conversation is what "read" means.
      commentsApi
        .markRead(mapId, targetKind, targetId)
        .then(() => onUnreadChanged?.(0))
        .catch(() => undefined)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  // A comment posted in another browser appears here without a refresh.
  useEffect(
    () =>
      onMessage((message) => {
        if (
          message.type === 'changed' &&
          message.change_type === 'comment.added' &&
          message.target_id === targetId
        ) {
          void load();
        }
      }),
    [load, targetId]
  );

  useEffect(() => {
    if (targetKind !== 'node') return;
    followsApi
      .list()
      .then((follows) =>
        setFollowing(
          follows.some(
            (follow) => follow.target_kind === 'node' && follow.target_id === targetId
          )
        )
      )
      .catch(() => undefined);
  }, [targetKind, targetId]);

  const submit = async () => {
    if (!body.trim()) return;
    setError(null);
    try {
      if (editing) {
        await commentsApi.edit(mapId, editing.id, body.trim());
      } else {
        await commentsApi.add(
          mapId,
          targetKind,
          targetId,
          body.trim(),
          replyTo?.id ?? null
        );
      }
      setBody('');
      setReplyTo(null);
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That could not be posted');
    }
  };

  const remove = async (comment: Comment) => {
    setError(null);
    try {
      await commentsApi.remove(mapId, comment.id);
      await load();
    } catch (err) {
      // "It has replies" is the rule working, said out loud.
      setError(err instanceof Error ? err.message : 'That could not be deleted');
    }
  };

  const renderComment = (comment: Comment, isReply = false) => (
    <div key={comment.id} className={`comment${isReply ? ' comment-reply' : ''}`}>
      <div className="small">
        <strong>{comment.author_label}</strong>{' '}
        <span className="text-muted">
          {new Date(comment.created_at).toLocaleString()}
          {comment.edited && ' · edited'}
        </span>
      </div>
      <div className="comment-body">{comment.body}</div>
      {canComment && (
        <div className="comment-actions">
          {!isReply && (
            <Button variant="link" size="sm" onClick={() => setReplyTo(comment)}>
              Reply
            </Button>
          )}
          {comment.author_id === user?.id && (
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                setEditing(comment);
                setBody(comment.body);
              }}
            >
              Edit
            </Button>
          )}
          {(comment.author_id === user?.id || isAdmin) && (
            <Button
              variant="link"
              size="sm"
              className="text-danger"
              onClick={() => void remove(comment)}
            >
              Delete
            </Button>
          )}
        </div>
      )}
      {comment.replies.map((reply) => renderComment(reply, true))}
    </div>
  );

  return (
    <div>
      {targetKind === 'node' && following !== null && (
        <div className="mb-2">
          <Button
            variant={following ? 'secondary' : 'outline-secondary'}
            size="sm"
            onClick={() => {
              const next = !following;
              setFollowing(next);
              void (next
                ? followsApi.follow('node', targetId, mapId)
                : followsApi.unfollow('node', targetId)
              ).catch(() => setFollowing(!next));
            }}
          >
            {following ? 'Following this activity' : 'Follow this activity'}
          </Button>
          <Form.Text muted className="ms-2">
            Followers hear about changes to exactly this step.
          </Form.Text>
        </div>
      )}

      {error && (
        <Alert variant="warning" dismissible onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {threads.length === 0 && (
        <p className="text-muted small">No conversation here yet.</p>
      )}
      {threads.map((thread) => renderComment(thread))}

      {canComment && (
        <div className="mt-3">
          {replyTo && (
            <p className="small text-muted mb-1">
              Replying to <strong>{replyTo.author_label}</strong>{' '}
              <Button variant="link" size="sm" onClick={() => setReplyTo(null)}>
                cancel
              </Button>
            </p>
          )}
          {editing && (
            <p className="small text-muted mb-1">
              Editing your comment{' '}
              <Button
                variant="link"
                size="sm"
                onClick={() => {
                  setEditing(null);
                  setBody('');
                }}
              >
                cancel
              </Button>
            </p>
          )}
          <Form.Control
            as="textarea"
            rows={2}
            placeholder="Say it on the process, not in an email about it"
            aria-label="Comment"
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
          <Button
            size="sm"
            className="mt-2"
            disabled={!body.trim()}
            onClick={() => void submit()}
          >
            {editing ? 'Save edit' : replyTo ? 'Reply' : 'Comment'}
          </Button>
        </div>
      )}
    </div>
  );
}

export default CommentsTab;

/** The tab label's balloon, shown before the tab has been opened. */
export function UnreadBadge({ count }: { count: number }) {
  if (count < 1) return null;
  return (
    <Badge bg="danger" className="ms-2" data-testid="comment-unread">
      {count}
    </Badge>
  );
}
