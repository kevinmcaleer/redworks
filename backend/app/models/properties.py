"""The documentation vocabulary: what a process element can be asked about.

Blueworks' Details tab is a fixed list of questions, not a free-form key-value
bag, and that is the point of it. "Who owns this?" asked the same way on every
activity is answerable across a whole process landscape; the same fact typed
into a notes field is not. Roadmap 11 adds custom properties on top; these are
the ones every process gets.

Three things are worth stating about the shape:

* **The target is polymorphic.** A milestone documents exactly as an activity
  does, and so does a process — Blueworks treats all three as documentation
  carriers, and a model that only did activities would make "the Ordering stage
  takes three days" un-recordable.
* **Values are typed.** A due date that sorts and a cycle time that adds up are
  worth the extra column; a table of strings would make every later feature —
  analysis, exports, the glossary — parse text back into meaning.
* **Cardinality is part of the definition.** Participants is a list because a
  step really can involve several people; Cost is not.
"""
from typing import Final

# ------------------------------------------------------------ target kinds

NODE: Final = "node"
MILESTONE: Final = "milestone"
MAP: Final = "map"
TARGET_KINDS: Final = (NODE, MILESTONE, MAP)

# ------------------------------------------------------------ value types

TEXT: Final = "text"
#: Several values of the same property, kept in the order they were entered.
TEXT_LIST: Final = "text_list"
NUMBER: Final = "number"
#: Minutes. Stored as a number so it adds up; shown as hours and days.
DURATION: Final = "duration"
DATE: Final = "date"
#: One of a fixed set — see ``CHOICES``.
CHOICE: Final = "choice"
VALUE_TYPES: Final = (TEXT, TEXT_LIST, NUMBER, DURATION, DATE, CHOICE)

# -------------------------------------------------------------- properties

PARTICIPANTS: Final = "participants"
BUSINESS_OWNERS: Final = "business_owners"
EXPERTS: Final = "experts"
INPUTS: Final = "inputs"
OUTPUTS: Final = "outputs"
SYSTEMS: Final = "systems"
SUPPLIERS: Final = "suppliers"
CUSTOMERS: Final = "customers"
DUE_DATE: Final = "due_date"
WORK_TIME: Final = "work_time"
WAIT_TIME: Final = "wait_time"
COST: Final = "cost"
RISK: Final = "risk"
VALUE_ADD: Final = "value_add"


class Definition:
    """One question the Details tab asks.

    A plain class rather than a dataclass because these are constants that the
    migration seeds and the API reads; there is nothing to construct at runtime.
    """

    __slots__ = ("key", "label", "value_type", "group", "help_text")

    def __init__(
        self,
        key: str,
        label: str,
        value_type: str,
        group: str,
        help_text: str = "",
    ) -> None:
        self.key = key
        self.label = label
        self.value_type = value_type
        self.group = group
        self.help_text = help_text


#: Cycle time is two properties, not one. Blueworks asks for work time and wait
#: time separately because the gap between them is the finding: a step that
#: takes ten minutes and sits in a queue for two days is not a slow step, it is
#: a waiting problem, and a single "cycle time" number hides that entirely.
DEFINITIONS: Final = (
    Definition(PARTICIPANTS, "Participants", TEXT_LIST, "People",
               "Who does this work. Drives the swimlanes."),
    Definition(BUSINESS_OWNERS, "Business Owners", TEXT_LIST, "People",
               "Who is accountable for it."),
    Definition(EXPERTS, "Experts", TEXT_LIST, "People",
               "Who to ask when it needs explaining."),
    Definition(INPUTS, "Inputs", TEXT_LIST, "Flow", "What this needs to start."),
    Definition(OUTPUTS, "Outputs", TEXT_LIST, "Flow", "What it produces."),
    Definition(SYSTEMS, "Systems", TEXT_LIST, "Flow", "What it is done in."),
    Definition(SUPPLIERS, "Suppliers", TEXT_LIST, "Flow", "Who provides the inputs."),
    Definition(CUSTOMERS, "Customers", TEXT_LIST, "Flow", "Who receives the outputs."),
    Definition(DUE_DATE, "Due Date", DATE, "Timing", "When it has to be done by."),
    Definition(WORK_TIME, "Work Time", DURATION, "Timing",
               "Minutes of actual effort."),
    Definition(WAIT_TIME, "Wait Time", DURATION, "Timing",
               "Minutes spent waiting. The gap between this and work time is "
               "usually where the process hurts."),
    Definition(COST, "Cost", NUMBER, "Value", "What one run of it costs."),
    Definition(RISK, "Risk", CHOICE, "Value", "How badly it can go wrong."),
    Definition(VALUE_ADD, "Value Add", CHOICE, "Value",
               "Whether the customer would pay for this step."),
)

BY_KEY: Final = {definition.key: definition for definition in DEFINITIONS}

#: The fixed sets. Value Add is BPMN-adjacent lean vocabulary rather than
#: something invented here: work either adds value, is required without adding
#: it (regulatory, say), or is waste.
CHOICES: Final = {
    RISK: ("low", "medium", "high"),
    VALUE_ADD: ("value_add", "business_value_add", "non_value_add"),
}

#: Problems carry both, because they are different questions. A daily
#: annoyance and a rare catastrophe are both worth fixing, for different
#: reasons, and one number cannot say which this is.
SEVERITIES: Final = ("low", "medium", "high", "critical")
FREQUENCIES: Final = ("rare", "occasional", "frequent", "constant")


def is_list(key: str) -> bool:
    definition = BY_KEY.get(key)
    return definition is not None and definition.value_type == TEXT_LIST


def cycle_time(work: float | None, wait: float | None) -> float | None:
    """Work plus wait, in minutes — the total a step takes end to end.

    ``None`` when neither half is known, because a cycle time of zero is a
    claim about the process and an unanswered question is not.
    """
    if work is None and wait is None:
        return None
    return (work or 0) + (wait or 0)
