"""Organization roles.

Mirrors Blueworks Live's user types, deliberately **decoupled from billing** —
these describe what someone may do, not what a seat costs.

* ``editor`` — creates and changes process maps.
* ``contributor`` — may annotate: comments and element properties, once those
  land (Roadmap 10/15). Until then a contributor can read and little else, so
  the tier is enforced now rather than retrofitted later.
* ``viewer`` — read only. Roadmap 12 narrows this further to published
  versions only.

``is_admin`` is a separate flag rather than a fourth role: administering the
organization is orthogonal to what you may do to its content, and an owner who
is also the only editor is the common case.
"""
from typing import Final

EDITOR: Final = "editor"
CONTRIBUTOR: Final = "contributor"
VIEWER: Final = "viewer"

ROLES: Final = (EDITOR, CONTRIBUTOR, VIEWER)

# Ordered least to most capable, so a required level can be compared directly.
_RANK: Final = {VIEWER: 0, CONTRIBUTOR: 1, EDITOR: 2}

DESCRIPTIONS: Final = {
    EDITOR: "Can create and change process maps",
    CONTRIBUTOR: "Can comment and edit element details, but not the diagram",
    VIEWER: "Can read, but not change anything",
}


def is_valid(role: str) -> bool:
    return role in _RANK


def rank(role: str) -> int:
    """How capable a role is. Unknown roles rank lowest — fail closed."""
    return _RANK.get(role, -1)


def allows(role: str, required: str) -> bool:
    """Whether `role` is at least as capable as `required`."""
    return rank(role) >= rank(required)
