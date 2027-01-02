"""The node vocabulary: what a node *is*, split into kind and subtype.

Roadmap 05 (#25) replaced the single ``nodes.type`` string that Roadmap 01
invented. The split exists because the two halves answer different questions
and change at different rates:

* ``kind`` — the BPMN category. Layout, validation and the discovery map all
  branch on this.
* ``subtype`` — which flavour within the kind. This is the half that grows.

Roadmap 05 said there were three kinds and there would not be more. That was
about **flow elements**: something either does work, routes flow, or records
that something happened, and those three are indeed closed. Roadmap 08 adds a
fourth kind for **artifacts** — things drawn on a diagram that are not part of
its flow. BPMN itself keeps that distinction, and an annotation genuinely is
not a flow element: nothing sequences through it. The claim was too broadly
worded rather than wrong, and this is the correction.

Roadmap 07 (#27) is that growth, and it is data only: three task types, two
gateways, six event types and boundary events arrive without a single column
changing. That was the point of splitting them.

**The set is deliberately curated, not all of BPMN.** Blueworks omits most of
the specification on the grounds that a process map read by the people who do
the work is worth more than one that is technically complete, and this follows
it. Nothing here is a placeholder for "the rest of BPMN later".

Unknown values are tolerated on read and rendered as a plain activity. A map
authored by a future version should open in an older one looking wrong, not
refuse to open.
"""
from typing import Final

# ------------------------------------------------------------------- kinds

ACTIVITY: Final = "activity"
GATEWAY: Final = "gateway"
EVENT: Final = "event"
#: An artifact rather than a flow element — drawn on the diagram, but nothing
#: sequences through it.
ANNOTATION: Final = "annotation"

#: The three that flow. Generation, layout and validation walk these; an
#: artifact is never part of a path.
FLOW_KINDS: Final = (ACTIVITY, GATEWAY, EVENT)
#: The decision artifact's own elements (Roadmap 19): decisions and the data
#: inputs they consider, joined by dependency lines rather than flow.
DECISION_KIND: Final = "decision"
KINDS: Final = (*FLOW_KINDS, ANNOTATION, DECISION_KIND)

# ---------------------------------------------------------------- subtypes

# Activities — what kind of work, and who or what does it. Blueworks' five.
NORMAL: Final = "normal"
DECISION: Final = "decision"
USER: Final = "user"
SERVICE: Final = "service"
ROBOT: Final = "robot"
SUBPROCESS: Final = "subprocess"
#: The three a step on the process map can be that are not about who does it.
#: They are activities because they are steps somebody listed, in order, beside
#: the others; BPMN export writes a wait as the timer event it is.
CHECK: Final = "check"
WAIT: Final = "wait"
MESSAGE: Final = "message"

# Gateways — how flow branches.
EXCLUSIVE: Final = "exclusive"
PARALLEL: Final = "parallel"
INCLUSIVE: Final = "inclusive"

# Artifacts — a note on the diagram. One subtype, because a note is a note.
TEXT: Final = "text"

# Decision diagrams — a (sub-)decision, or a data input it considers. Root
# versus sub-decision is a fact about the dependency graph, not a subtype.
INPUT: Final = "input"

# Events — that something happened, and what kind of something.
START_NORMAL: Final = "start_normal"
START_MESSAGE: Final = "start_message"
START_TIMER: Final = "start_timer"
END_NORMAL: Final = "end_normal"
END_MESSAGE: Final = "end_message"
END_ERROR: Final = "end_error"
INTERMEDIATE_MESSAGE: Final = "intermediate_message"
INTERMEDIATE_TIMER: Final = "intermediate_timer"
BOUNDARY_MESSAGE: Final = "boundary_message"
BOUNDARY_TIMER: Final = "boundary_timer"
BOUNDARY_ERROR: Final = "boundary_error"

SUBTYPES: Final = {
    ACTIVITY: (
        NORMAL,
        DECISION,
        USER,
        SERVICE,
        ROBOT,
        SUBPROCESS,
        CHECK,
        WAIT,
        MESSAGE,
    ),
    GATEWAY: (EXCLUSIVE, PARALLEL, INCLUSIVE),
    EVENT: (
        START_NORMAL,
        START_MESSAGE,
        START_TIMER,
        END_NORMAL,
        END_MESSAGE,
        END_ERROR,
        INTERMEDIATE_MESSAGE,
        INTERMEDIATE_TIMER,
        BOUNDARY_MESSAGE,
        BOUNDARY_TIMER,
        BOUNDARY_ERROR,
    ),
    ANNOTATION: (TEXT,),
    DECISION_KIND: (DECISION, INPUT),
}

DEFAULT_SUBTYPE: Final = {
    ACTIVITY: NORMAL,
    GATEWAY: EXCLUSIVE,
    EVENT: START_NORMAL,
    ANNOTATION: TEXT,
    DECISION_KIND: DECISION,
}

# Events grouped by where they can appear, because the rules differ by group.
START_EVENTS: Final = (START_NORMAL, START_MESSAGE, START_TIMER)
END_EVENTS: Final = (END_NORMAL, END_MESSAGE, END_ERROR)
INTERMEDIATE_EVENTS: Final = (INTERMEDIATE_MESSAGE, INTERMEDIATE_TIMER)
BOUNDARY_EVENTS: Final = (BOUNDARY_MESSAGE, BOUNDARY_TIMER, BOUNDARY_ERROR)

#: A boundary event may be attached to an activity, and to nothing else. It
#: represents something that can happen *while that work is going on*, which
#: only means anything for work.
MAX_BOUNDARY_EVENTS: Final = 3

#: Message events can exchange with a party outside the process. Blueworks does
#: not do multiple pools, so the counterparty is a named placeholder on the
#: event rather than a second swimlane diagram nobody asked for.
MESSAGE_EVENTS: Final = (
    START_MESSAGE,
    END_MESSAGE,
    INTERMEDIATE_MESSAGE,
    BOUNDARY_MESSAGE,
)

# --------------------------------------------------------------- data keys

# Kept in ``nodes.data`` rather than columns: each applies to a minority of
# elements, and a column that is null for nine rows in ten is a worse record of
# the fact than a key that is simply absent.
LOOP_MARKER: Final = "loop"
LOOP_SIMPLE: Final = "simple"
LOOP_MULTI_INSTANCE: Final = "multi_instance"
LOOP_MARKERS: Final = (LOOP_SIMPLE, LOOP_MULTI_INSTANCE)

#: On a step that asks a question: the step a "no" goes to. The "yes" is simply
#: the next step, so it needs no record.
NO_TO: Final = "no_to"

#: On a step that only happens when something goes wrong. The main flow passes
#: over it; see ``services/paths.py``.
EXCEPTION: Final = "exception"
#: On an exception step: the step it goes to next, or ``THE_END``. Left out, it
#: goes to the next exception step or back to the main flow.
THEN_TO: Final = "then_to"
THE_END: Final = "end"

#: On the first step of an exception path that leaves a step rather than a
#: decision: what sets it off. Left out, the step failed.
TRIGGER: Final = "trigger"
FAILS: Final = "fails"
LATE: Final = "late"
TOLD: Final = "message"
TRIGGERS: Final = (FAILS, LATE, TOLD)
#: How long is too long, or what arrives, in a few words.
TRIGGER_DETAIL: Final = "trigger_detail"
#: The step it leaves carries on regardless, so the path ends by itself.
CARRIES_ON: Final = "carries_on"

#: On a step that is only sometimes needed, and when that is.
OPTIONAL: Final = "optional"
NEEDED_WHEN: Final = "needed_when"
#: On a step that happens at the same time as the one above it.
WITH_PREVIOUS: Final = "with_previous"
#: What a repeated step repeats for, or until. ``LOOP_MARKER`` says which.
REPEATS_FOR: Final = "repeats_for"
#: On a wait: ``TOLD`` when something has to arrive, rather than time to pass.
WAITS_FOR: Final = "waits_for"

#: Chosen by somebody as something other than a question, whatever the wording.
_NEVER_DECISIONS: Final = (CHECK, WAIT, MESSAGE, SERVICE, ROBOT)


def is_decision(subtype: str, label: str | None) -> bool:
    """Whether a step is where the process can go two ways.

    Either somebody chose that, or the step is worded as a question.
    """
    if subtype == DECISION:
        return True
    return subtype not in _NEVER_DECISIONS and (label or "").rstrip().endswith("?")


#: On a step of a copied map: the step it was copied from, however much it has
#: been reworded since.
COPIED_FROM: Final = "copied_from"

INTERRUPTING: Final = "interrupting"
EXTERNAL_PARTICIPANT: Final = "external_participant"

#: Whether a subprocess is drawn shut, hiding the steps inside it. A view
#: preference that belongs to the map rather than the browser: someone who
#: collapsed a subprocess did it so that everyone reading the map sees the
#: level they meant, not so their own screen looked tidier.
COLLAPSED: Final = "collapsed"

#: The name of a linked process that has since been deleted. The link still
#: says something true — this step is another process — so the reference is
#: flagged rather than quietly turned back into an ordinary task, and the name
#: is kept because "a process that no longer exists" is far less useful than
#: "Credit check, which no longer exists".
LINK_LOST: Final = "linked_map_deleted"


# The vocabulary Roadmap 01 shipped, and what each value means in the new one.
# Migration 005 applies exactly this mapping; it lives here so the migration,
# the API and the tests cannot disagree about it.
#
# ``gateway`` is an alias for ``decision``: the schema note listed it as a legal
# value but nothing ever wrote one — there is no palette entry and no renderer
# for it. It is mapped anyway, because translating a row that might exist costs
# a line and losing it costs a node.
LEGACY_TYPES: Final = {
    "task": (ACTIVITY, NORMAL),
    "system": (ACTIVITY, SERVICE),
    "subprocess": (ACTIVITY, SUBPROCESS),
    "decision": (GATEWAY, EXCLUSIVE),
    "gateway": (GATEWAY, EXCLUSIVE),
    "start": (EVENT, START_NORMAL),
    "end": (EVENT, END_NORMAL),
}


def is_valid(kind: str, subtype: str) -> bool:
    return subtype in SUBTYPES.get(kind, ())


def from_legacy_type(legacy: str) -> tuple[str, str]:
    """Translate a pre-005 ``type`` value. Anything unrecognised is an activity.

    Falling back rather than raising is deliberate: ``data`` was free-form and
    the API never constrained ``type``, so a stored value outside the list is
    possible and must not make a map unopenable.
    """
    return LEGACY_TYPES.get(legacy, (ACTIVITY, NORMAL))


def to_legacy_type(kind: str, subtype: str) -> str:
    """The pre-005 ``type`` for a kind/subtype pair, for the 005 downgrade."""
    for legacy, pair in LEGACY_TYPES.items():
        if pair == (kind, subtype):
            return legacy
    return "task"


def is_activity(kind: str) -> bool:
    """Whether a node is one the discovery map shows.

    The discovery map is a list of work, so it holds activities and nothing
    else; gateways and events belong to the diagram, which is why saving the
    outline may not delete them.
    """
    return kind == ACTIVITY


def is_annotation(kind: str) -> bool:
    """Whether this is an artifact rather than part of the flow.

    Numbering skips them, generation never puts them in a sequence, and the
    discovery map does not show them — a note is not work.
    """
    return kind == ANNOTATION


def flows(kind: str) -> bool:
    return kind in FLOW_KINDS


def is_boundary(kind: str, subtype: str) -> bool:
    return kind == EVENT and subtype in BOUNDARY_EVENTS


def is_start(kind: str, subtype: str) -> bool:
    return kind == EVENT and subtype in START_EVENTS


def is_end(kind: str, subtype: str) -> bool:
    return kind == EVENT and subtype in END_EVENTS


def carries_message(kind: str, subtype: str) -> bool:
    """Whether an External Participant means anything on this element."""
    return kind == EVENT and subtype in MESSAGE_EVENTS


def always_interrupting(subtype: str) -> bool:
    """An error boundary event cannot be non-interrupting.

    An error is the work having failed, so there is no version of it where the
    activity carries on regardless — the toggle is not a preference, it is a
    contradiction.
    """
    return subtype == BOUNDARY_ERROR
