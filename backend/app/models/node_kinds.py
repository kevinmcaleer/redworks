"""The node vocabulary: what a node *is*, split into kind and subtype.

Roadmap 05 (#25) replaces the single ``nodes.type`` string that Roadmap 01
invented. The split exists because the two halves answer different questions
and change at different rates:

* ``kind`` — the BPMN category. There are three and there will not be more:
  something either does work, routes flow, or records that something happened.
  Layout, validation and the discovery map all branch on this.
* ``subtype`` — which flavour within the kind. This is the half that grows:
  Roadmap 07 adds the rest of the BPMN vocabulary (message and timer events,
  parallel and inclusive gateways, user and manual tasks) as *subtypes only*,
  touching no columns.

Keeping them in one string meant every new BPMN element widened a list that
layout code also switched on. Splitting them means Roadmaps 06-09 extend data
rather than restructure it — which is the whole reason this refactor lands
once, here, rather than four times over the following chunks.

Unknown values are tolerated on read and rendered as a plain activity. A map
authored by a future version should open in an older one looking wrong, not
refuse to open.
"""
from typing import Final

# ------------------------------------------------------------------- kinds

ACTIVITY: Final = "activity"
GATEWAY: Final = "gateway"
EVENT: Final = "event"

KINDS: Final = (ACTIVITY, GATEWAY, EVENT)

# ---------------------------------------------------------------- subtypes

# Activities
NORMAL: Final = "normal"
SERVICE: Final = "service"
SUBPROCESS: Final = "subprocess"

# Gateways
EXCLUSIVE: Final = "exclusive"

# Events
START_NORMAL: Final = "start_normal"
END_NORMAL: Final = "end_normal"

SUBTYPES: Final = {
    ACTIVITY: (NORMAL, SERVICE, SUBPROCESS),
    GATEWAY: (EXCLUSIVE,),
    EVENT: (START_NORMAL, END_NORMAL),
}

DEFAULT_SUBTYPE: Final = {
    ACTIVITY: NORMAL,
    GATEWAY: EXCLUSIVE,
    EVENT: START_NORMAL,
}

# The vocabulary Roadmap 01 shipped, and what each value means in the new one.
# Migration 005 applies exactly this mapping; it lives here so the migration,
# the API and the tests cannot disagree about it.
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
