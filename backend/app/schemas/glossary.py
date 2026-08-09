"""The glossary's payloads."""
import uuid

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class GlossaryValueRead(ORMModel):
    id: uuid.UUID
    #: The property key this term was said in.
    category: str
    value: str
    description: str | None = None
    #: when_used | always | preferred — see ``app.models.glossary``.
    visibility_status: str
    #: How many answers currently are this term. Not a column — computed on
    #: read, because usage is a fact about the answers, not about the term.
    used_count: int = 0


class GlossaryValueCreate(BaseModel):
    category: str = Field(min_length=1, max_length=50)
    value: str = Field(min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    visibility_status: str = "always"


class GlossaryValueUpdate(BaseModel):
    description: str | None = Field(default=None, max_length=2000)
    visibility_status: str | None = None


class SuggestionRead(BaseModel):
    """One term offered by the type-ahead."""

    value: str
    description: str | None = None
    preferred: bool = False
