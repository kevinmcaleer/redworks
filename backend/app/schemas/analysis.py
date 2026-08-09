"""Colour legends, Analyze overlays and playbacks, over the wire."""
import uuid

from pydantic import BaseModel, Field


class LegendEntry(BaseModel):
    color: str = Field(min_length=1, max_length=20)
    label: str = Field(min_length=1, max_length=100)


class LegendRead(BaseModel):
    id: uuid.UUID
    map_id: uuid.UUID | None = None
    name: str
    entries: list[LegendEntry] = Field(default_factory=list)


class LegendWrite(BaseModel):
    name: str = Field(default="Legend", max_length=100)
    entries: list[LegendEntry] = Field(default_factory=list)


class AnalyzeValue(BaseModel):
    node_id: str
    #: Numeric attributes carry the number; text carries ``display`` instead.
    value: float | None = None
    display: str | None = None


class AnalyzeCount(BaseModel):
    value: str
    count: int


class AnalyzeAttribute(BaseModel):
    key: str
    label: str
    value_type: str
    #: Sum across the map, for attributes where summing means something.
    total: float | None = None
    #: The largest single value — what a full-width bar represents.
    max: float | None = None
    values: list[AnalyzeValue] = Field(default_factory=list)
    #: Occurrence counts, for attributes where summing would be nonsense.
    counts: list[AnalyzeCount] | None = None


class AnalyzeRead(BaseModel):
    attributes: list[AnalyzeAttribute] = Field(default_factory=list)


class PlaybackRead(BaseModel):
    #: A stored playback's row id — or a positional handle for published ones,
    #: which exist only inside the snapshot payload.
    id: str
    name: str
    description: str | None = None
    steps: list[str] = Field(default_factory=list)
    order_index: int = 0


class PlaybackWrite(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=2000)
    steps: list[str] = Field(default_factory=list)
