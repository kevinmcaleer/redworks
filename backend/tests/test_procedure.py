"""The procedure: what it says first, and the instructions inside each step."""
from tests.conftest import requires_db

pytestmark = requires_db

PROCEDURE = {
    "purpose": "Pay only correct invoices",
    "when": "An invoice has been entered",
    "needs": "Display access in SAP",
    "owner": "Finance manager",
    "check_by": "2027-06-01",
    "start_kind": "message",
    "start_name": "Invoice arrives",
    "start_party": "Supplier",
    "end_name": "Supplier paid",
}
WRITTEN = {
    "instructions": [{"id": "i1", "text": "Type ME23N", "warning": "No number?"}],
    "done_when": "The supplier matches",
}


async def _save(client, map_id, version=1, data=WRITTEN, **more) -> dict:
    step = {"local_id": "a", "label": "Find the order", "data": data}
    saved = await client.put(
        f"/api/maps/{map_id}/discovery",
        json={
            "version": version,
            "milestones": [{"name": "Match", "activities": [step]}],
            **more,
        },
    )
    assert saved.status_code == 200, saved.text
    return saved.json()


async def _read(client, map_id, query="") -> dict:
    return (await client.get(f"/api/maps/{map_id}/discovery{query}")).json()


def _step_data(outline) -> dict:
    return outline["milestones"][0]["activities"][0]["data"]


async def test_a_process_starts_with_nothing_said(client, process_map):
    said = (await _read(client, process_map.id))["procedure"]
    assert said.pop("check_by") is None
    assert said == dict.fromkeys(PROCEDURE.keys() - {"check_by"}, "")


async def test_it_is_kept_and_a_save_may_leave_it_out(client, process_map):
    saved = await _save(client, process_map.id, procedure=PROCEDURE)
    assert saved["procedure"] == PROCEDURE

    await _save(client, process_map.id, version=saved["version"])

    outline = await _read(client, process_map.id)
    assert outline["procedure"] == PROCEDURE
    assert _step_data(outline) == WRITTEN


async def test_a_version_keeps_its_own(client, process_map):
    await _save(client, process_map.id, procedure=PROCEDURE)
    base = f"/api/maps/{process_map.id}/snapshots"
    version = (await client.post(base, json={"name": "v1"})).json()
    await client.post(f"{base}/{version['id']}/publish")
    now = (await _read(client, process_map.id))["version"]
    await _save(client, process_map.id, version=now, data={}, procedure={})

    published = await _read(client, process_map.id, "?published=true")
    assert published["procedure"] == PROCEDURE
    assert _step_data(published) == WRITTEN

    restored = await client.post(f"{base}/{version['id']}/restore")
    assert restored.is_success, restored.text
    assert (await _read(client, process_map.id))["procedure"] == PROCEDURE


async def test_a_future_state_starts_with_the_same_procedure(client, process_map):
    await _save(client, process_map.id, procedure=PROCEDURE)
    future = (await client.post(f"/api/maps/{process_map.id}/future-state")).json()
    copied = await _read(client, future["id"])
    assert copied["procedure"] == PROCEDURE
    assert _step_data(copied)["instructions"] == WRITTEN["instructions"]
