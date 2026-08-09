"""Spaces, groups, tags and search, over the wire."""
import uuid

from pydantic import BaseModel, Field, model_validator


class SpaceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    parent_space_id: uuid.UUID | None = None


class SpaceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    inherit_permissions: bool | None = None


class SpaceMove(BaseModel):
    parent_space_id: uuid.UUID | None = None


class SpaceRead(BaseModel):
    id: uuid.UUID
    parent_space_id: uuid.UUID | None = None
    name: str
    description: str | None = None
    inherit_permissions: bool = True
    archived: bool = False
    blueprint_count: int = 0
    tags: list[str] = Field(default_factory=list)
    #: What the caller may do here, so the UI offers only what will work.
    can_blueprint: bool = False
    can_edit_space: bool = False
    can_manage: bool = False


class SpaceMemberWrite(BaseModel):
    user_id: uuid.UUID | None = None
    team_id: uuid.UUID | None = None
    #: all_editors | all_admins
    builtin_group: str | None = None
    blueprint_processes: bool = True
    compose_decisions: bool = False
    edit_space: bool = False
    manage_space: bool = False

    @model_validator(mode="after")
    def _one_subject(self) -> "SpaceMemberWrite":
        subjects = [self.user_id, self.team_id, self.builtin_group]
        if sum(subject is not None for subject in subjects) != 1:
            raise ValueError(
                "A participant is exactly one of: a user, a group, a builtin group."
            )
        return self


class SpaceMembersWrite(BaseModel):
    members: list[SpaceMemberWrite] = Field(default_factory=list)


class SpaceMemberRead(SpaceMemberWrite):
    id: uuid.UUID
    #: Who this is, said readably — an email, a group name, or the builtin's.
    label: str = ""


class MapMove(BaseModel):
    space_id: uuid.UUID | None = None


class MapCopy(BaseModel):
    space_id: uuid.UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=255)


class BulkMapsAction(BaseModel):
    #: move | copy | archive | publish_current — Blueworks' multi-select set.
    action: str
    map_ids: list[uuid.UUID] = Field(min_length=1)
    space_id: uuid.UUID | None = None


class BulkMapsResult(BaseModel):
    done: int
    #: Per-map refusals, so a bulk action never fails silently or wholesale.
    refused: list[str] = Field(default_factory=list)


class TagsWrite(BaseModel):
    names: list[str] = Field(default_factory=list, max_length=20)


class GroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=2000)


class GroupRead(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None = None
    member_count: int = 0


class GroupMemberRead(BaseModel):
    user_id: uuid.UUID
    email: str
    display_name: str | None = None


class SearchResult(BaseModel):
    artifact_type: str
    id: str
    name: str
    space_id: str | None = None
    space_name: str | None = None
    matched_in: list[str] = Field(default_factory=list)
    status: str
    published: bool | None = None


class SearchResponse(BaseModel):
    results: list[SearchResult] = Field(default_factory=list)
    total: int = 0
