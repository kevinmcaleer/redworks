from pydantic import BaseModel, ConfigDict


class ORMModel(BaseModel):
    """Response model read directly from a SQLAlchemy instance."""

    model_config = ConfigDict(from_attributes=True)
