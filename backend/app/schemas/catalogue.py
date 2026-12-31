"""The organisation's lists of systems and roles."""
import uuid
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

Lifecycle = Literal["in_use", "planned", "being_replaced", "retired"]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]


class UseRead(BaseModel):
    map_id: uuid.UUID
    map_name: str
    node_id: uuid.UUID
    label: str


class CatalogueEntryRead(BaseModel):
    id: uuid.UUID
    name: str
    aliases: list[str]
    lifecycle: Lifecycle
    description: str | None
    #: It arrived because somebody typed it on a map, not from this list.
    added_while_mapping: bool
    uses: list[UseRead]


class CatalogueEntryCreate(BaseModel):
    name: Name
    #: Set when it is typed into a step rather than added to the list itself.
    while_mapping: bool = False


class CatalogueEntryUpdate(BaseModel):
    name: Name | None = None
    aliases: list[Name] | None = Field(default=None, max_length=20)
    lifecycle: Lifecycle | None = None
    description: str | None = Field(default=None, max_length=2000)
