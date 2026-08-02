# Migration 007: attached_to_node_id for boundary events

Roadmap 07 (#27). **One column.** The rest of the chunk is data.

That is the point of the Roadmap 05 split: five task types, three gateways and
eleven event subtypes arrive as `subtype` values without touching the schema.
Only boundary events need somewhere to record what they are attached to,
because that is a relationship rather than a flavour.

## Column added

### `nodes.attached_to_node_id`
The activity a boundary event sits on. `ON DELETE CASCADE`: a boundary event is
something that can happen *while a particular piece of work is going on*, so it
has no meaning without that work.

## Not columns

Per the issue, three things live in `nodes.data`:

| Key | On | Meaning |
|---|---|---|
| `loop` | activities | `simple` or `multi_instance` |
| `interrupting` | boundary events | whether it stops the work |
| `external_participant` | message events | who outside the process it exchanges with |

Each applies to a minority of elements, and a column that is null for nine rows
in ten is a worse record of the fact than a key that is simply absent.
`app/services/vocabulary.py` normalises them on every write, dropping keys that
mean nothing for the element they are on — a value nobody will ever read is one
that gets believed eventually.

## Rules, not constraints

Three rules are enforced in the service layer rather than the schema, because
each is about a *set* of elements and none can be expressed as a column check:

- One normal start event per process. Message and timer starts may repeat: a
  process genuinely can begin because a message arrived *or* a date passed.
- At most three boundary events per activity.
- An error boundary event always interrupts.

They are checked in one place and run on both the bulk canvas save and the
per-element endpoints, so they hold whichever way an element arrives.

## Downgrade

Boundary events survive as detached, intermediate-looking events rather than
being deleted. They record something real about the process, and dropping a
column is no reason to lose it.
