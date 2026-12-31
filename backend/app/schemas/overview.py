import uuid

from pydantic import BaseModel


class MapOverviewRead(BaseModel):
    map_id: uuid.UUID
    steps: int
    #: Open ones only, and how many of those are severe.
    pain_points: int
    severe: int
    systems: list[str]
