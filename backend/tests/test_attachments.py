"""Attachment storage: the quota, the stored name, and the sweep.

These use a temporary attachments path rather than the configured one — a test
that wrote into the real directory would be a test that could delete a real
upload when the sweep ran.
"""
import uuid

import pytest

from app.api.deps import SYSTEM_ORG_ID
from app.config import get_settings
from app.models import Attachment, Milestone, Node, node_kinds, properties
from app.services import attachments as service
from tests.conftest import requires_db

pytestmark = requires_db


@pytest.fixture(autouse=True)
def storage(tmp_path, monkeypatch):
    """Point the service at a directory this test owns."""
    settings = get_settings()
    monkeypatch.setattr(settings, "attachments_path", str(tmp_path), raising=False)
    monkeypatch.setattr(settings, "attachments_quota_mb", 1, raising=False)
    monkeypatch.setattr(settings, "attachments_max_file_mb", 1, raising=False)
    return tmp_path


async def _node(db_session, map_id) -> Node:
    row = Node(
        id=uuid.uuid4(),
        map_id=map_id,
        kind=node_kinds.ACTIVITY,
        subtype=node_kinds.NORMAL,
        label="Take the order",
        position_x=0,
        position_y=0,
    )
    db_session.add(row)
    await db_session.flush()
    return row


async def _upload(db_session, target_id, *, name="form.pdf", content=b"hello", **over):
    return await service.add_file(
        db_session,
        organization_id=SYSTEM_ORG_ID,
        target_kind=properties.NODE,
        target_id=target_id,
        filename=name,
        content=content,
        content_type="application/pdf",
        uploaded_by=None,
        **over,
    )


# ---------------------------------------------------------------- uploads


async def test_a_file_is_stored_and_recorded(db_session, process_map, storage):
    node = await _node(db_session, process_map.id)

    attachment = await _upload(db_session, node.id)

    assert attachment.name == "form.pdf"
    assert attachment.size_bytes == 5
    assert service.path_for(attachment.stored_name).read_bytes() == b"hello"


async def test_the_file_on_disk_is_never_named_after_the_upload(
    db_session, process_map, storage
):
    """An uploaded filename can be anything at all, including a path."""
    node = await _node(db_session, process_map.id)

    attachment = await _upload(db_session, node.id, name="../../etc/passwd")

    assert "/" not in attachment.stored_name
    assert ".." not in attachment.stored_name
    assert attachment.stored_name.endswith("")
    assert service.path_for(attachment.stored_name).parent == storage


async def test_the_extension_survives_so_downloads_open(db_session, process_map):
    node = await _node(db_session, process_map.id)

    attachment = await _upload(db_session, node.id, name="diagram.PNG")

    assert attachment.stored_name.endswith(".png")


async def test_a_path_is_refused_rather_than_resolved(storage):
    with pytest.raises(ValueError):
        service.path_for("../secrets")


# ------------------------------------------------------------------ quota


async def test_a_file_over_the_per_file_limit_is_refused(db_session, process_map):
    node = await _node(db_session, process_map.id)

    with pytest.raises(service.FileTooLarge):
        await _upload(db_session, node.id, content=b"x" * (2 * service.MEGABYTE))


async def test_an_organisation_at_quota_is_refused_cleanly(db_session, process_map):
    node = await _node(db_session, process_map.id)
    await _upload(db_session, node.id, content=b"x" * (service.MEGABYTE - 100))

    with pytest.raises(service.QuotaExceeded) as refused:
        await _upload(db_session, node.id, content=b"x" * 500)

    assert "quota" in str(refused.value)


async def test_a_refused_upload_leaves_nothing_on_disk(db_session, process_map, storage):
    node = await _node(db_session, process_map.id)
    await _upload(db_session, node.id, content=b"x" * (service.MEGABYTE - 100))
    before = len(list(storage.iterdir()))

    with pytest.raises(service.QuotaExceeded):
        await _upload(db_session, node.id, content=b"x" * 500)

    assert len(list(storage.iterdir())) == before


async def test_links_do_not_count_against_the_quota(db_session, process_map):
    """A link takes no disk, which is half the reason to offer them."""
    node = await _node(db_session, process_map.id)
    await service.add_link(
        db_session,
        organization_id=SYSTEM_ORG_ID,
        target_kind=properties.NODE,
        target_id=node.id,
        name="The policy",
        url="https://example.com/policy",
        uploaded_by=None,
    )

    assert (await service.quota(db_session, SYSTEM_ORG_ID)).used == 0


async def test_quota_reports_what_is_left(db_session, process_map):
    node = await _node(db_session, process_map.id)
    await _upload(db_session, node.id, content=b"x" * 1000)

    room = await service.quota(db_session, SYSTEM_ORG_ID)

    assert room.used == 1000
    assert room.remaining == service.MEGABYTE - 1000


# ------------------------------------------------------------- the targets


async def test_a_milestone_carries_attachments_too(db_session, process_map):
    milestone = Milestone(
        id=uuid.uuid4(), map_id=process_map.id, name="Ordering", order_index=0
    )
    db_session.add(milestone)
    await db_session.flush()

    await service.add_link(
        db_session,
        organization_id=SYSTEM_ORG_ID,
        target_kind=properties.MILESTONE,
        target_id=milestone.id,
        name="Stage SLA",
        url="https://example.com/sla",
        uploaded_by=None,
    )

    found = await service.for_target(db_session, properties.MILESTONE, milestone.id)
    assert [a.name for a in found] == ["Stage SLA"]


async def test_a_process_carries_attachments_too(db_session, process_map):
    await service.add_link(
        db_session,
        organization_id=SYSTEM_ORG_ID,
        target_kind=properties.MAP,
        target_id=process_map.id,
        name="The handbook",
        url="https://example.com/handbook",
        uploaded_by=None,
    )

    assert len(await service.for_target(db_session, properties.MAP, process_map.id)) == 1


# ------------------------------------------------------------- removal


async def test_removing_an_attachment_takes_its_file_with_it(
    db_session, process_map, storage
):
    node = await _node(db_session, process_map.id)
    attachment = await _upload(db_session, node.id)
    path = service.path_for(attachment.stored_name)

    await service.remove(db_session, attachment)
    await db_session.flush()

    assert not path.exists()


async def test_the_sweep_clears_rows_whose_element_has_gone(
    db_session, process_map, storage
):
    node = await _node(db_session, process_map.id)
    attachment = await _upload(db_session, node.id)
    path = service.path_for(attachment.stored_name)
    await db_session.delete(node)
    await db_session.flush()

    result = await service.sweep(db_session)

    assert result.rows_removed == 1
    assert not path.exists()


async def test_the_sweep_clears_a_file_no_row_points_at(db_session, storage):
    stray = storage / "left-behind.bin"
    stray.write_bytes(b"rubbish")

    result = await service.sweep(db_session)

    assert result.files_removed == 1
    assert not stray.exists()


async def test_the_sweep_leaves_live_attachments_alone(db_session, process_map, storage):
    node = await _node(db_session, process_map.id)
    attachment = await _upload(db_session, node.id)

    result = await service.sweep(db_session)

    assert result == service.SweepResult(rows_removed=0, files_removed=0)
    assert service.path_for(attachment.stored_name).exists()
    assert await db_session.get(Attachment, attachment.id) is not None


async def test_a_dry_run_reports_without_deleting(db_session, process_map, storage):
    """How you find out whether the answer is "three files" or "everything"."""
    stray = storage / "left-behind.bin"
    stray.write_bytes(b"rubbish")

    result = await service.sweep(db_session, dry_run=True)

    assert result.files_removed == 1
    assert stray.exists()


# ------------------------------------------------------------ the job


async def test_the_sweep_is_runnable_as_a_job(db_session, process_map, storage, monkeypatch):
    """It is a job rather than a cascade — see app/cli.py for why."""
    from app import cli

    stray = storage / "left-behind.bin"
    stray.write_bytes(b"rubbish")

    class _Session:
        """The job's own session, pointed at this test's transaction."""

        async def __aenter__(self):
            return db_session

        async def __aexit__(self, *_):
            return False

    monkeypatch.setattr(cli, "async_session", lambda: _Session())
    monkeypatch.setattr(db_session, "commit", db_session.flush)

    removed = await cli.sweep_attachments(dry_run=False)

    assert removed == 1
    assert not stray.exists()


def test_the_job_refuses_a_command_it_does_not_have():
    from app import cli

    with pytest.raises(SystemExit):
        cli.main(["polish-the-database"])


# ------------------------------------------------------------- the numbers


@pytest.mark.parametrize(
    "size,expected",
    [
        (11, "11 bytes"),
        (5000, "5KB"),
        (1048479, "1.0MB"),
        (26 * 1024 * 1024, "26.0MB"),
    ],
)
def test_a_size_reads_as_something_a_person_can_act_on(size, expected):
    """Whole megabytes make a 5KB file "0MB" and a full quota "0MB used"."""
    assert service.human_size(size) == expected


async def test_the_refusal_says_how_much_room_is_left(db_session, process_map):
    node = await _node(db_session, process_map.id)
    await _upload(db_session, node.id, content=b"x" * (service.MEGABYTE - 200))

    with pytest.raises(service.QuotaExceeded) as refused:
        await _upload(db_session, node.id, content=b"x" * 5000)

    message = str(refused.value)
    assert "left" in message
    assert "5KB" in message, "and how big the thing being refused is"
