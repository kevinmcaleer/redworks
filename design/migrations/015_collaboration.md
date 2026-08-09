# 015 — Comments, follows, notifications

Roadmap 15 (#35). The social layer: conversations happen on the process, not
in email threads about it.

## New tables

| Table | Holds |
|---|---|
| `comments` | Threaded conversations on elements (one level deep — replying to a reply joins its thread). Author denormalised; CASCADE from a root takes the whole thread |
| `comment_reads` | Per-user, per-element watermark — "anything new since I last looked?" answered in one comparison |
| `follows` | One user following a whole process or one activity; `map_id` stored so fan-out and the Followed filter resolve without walking the polymorphic ref |
| `notifications` | The in-app rows the bell reads: reply, comment, followed_change |

## The one chokepoint

Follower fan-out lives inside `revisions.record` — the function every mutation
already passes through — so "changes to followed items notify" is a property
of the system, not a per-endpoint chore. Following an individual activity
notifies on that activity's events; following the blueprint notifies on all
of them; the actor never notifies themselves. Comment fan-out is handled by
the comment service itself (thread people hear "reply", followers hear
"comment", nobody twice), and its revision event is recorded with
`notify_followers=False`.

## The activity stream

A read of the revision trail, not a second bookkeeping system: entries are
already attributed and timestamped, so the stream endpoint filters them
through the caller's space access, the Followed Items set, the actor and
space filters, and returns them newest-first with map names for deep links.
Comments appear in it via a `comment.added` revision event.

## Comment rules

Author-only edits, flagged as edited. No-delete-once-replied: a reply is a
claim about what it answered, and deleting the question from under it would
falsify the record. An admin override removes the whole thread — a moderation
decision, which is different.

## Applying

```bash
cd backend
uv run alembic upgrade head   # 014 → 015
```

Applied to the development database (192.168.2.3:5433) on 2026-08-09. Additive
only.
