"""Consumption uses disposable databases, synthetic inventory and no online models."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.exc import OperationalError

from backend.database import ConsumptionReceipt
from backend.main import TAIPEI, create_app

LIVE = {"X-Pantry-Mode": "live"}
DEMO = {"X-Pantry-Mode": "demo"}
TOMATO = dict(name="番茄", unit="顆", quantity=2, expiry=None)
TOFU = dict(name="豆腐", unit="盒", quantity=1, expiry=None)


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setenv("KITCHEN_AI", "local")
    monkeypatch.setenv("OFFERS_FEED_URL", "")
    monkeypatch.delenv("COOKIE_SECURE", raising=False)


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'usage.db'}")) as browser:
        yield browser


def add(client, *items, headers=LIVE):
    result = client.post("/api/items/batch", headers=headers, json={"items": items})
    assert result.status_code == 201
    return result.json()


def payload(*lines, mode="live"):
    return {"requestId": str(uuid4()), "mode": mode, "items": list(lines)}


def confirm(client, body, headers=LIVE):
    return client.post("/api/consume", headers=headers, json=body)


def test_recipe_preserves_ids_and_skips_unrecognized_food_and_offers(client):
    today = datetime.now(TAIPEI).date().isoformat()
    rows = add(client, dict(TOFU, expiry=today), dict(TOFU, quantity=0.125),
               dict(TOMATO, name="未識別的食材"), dict(TOMATO, unit="自訂量杯"),
               dict(TOMATO, name="雞蛋", quantity=4), headers=DEMO)
    result = client.post("/api/recipe", headers=DEMO, json={
        "mode": "demo", "itemIds": [row["id"] for row in rows], "servings": 1,
        "preference": "protein", "offerIds": ["demo-mushroom"],
    })
    assert result.status_code == 200
    assert result.json()["usage"] == [
        dict(rows[0], planned=0.4), dict(rows[1], planned=0.125),
        dict(rows[3], planned=None), dict(rows[4], planned=3),
    ]
    assert any("蘑菇" in text for text in result.json()["ingredients"])
    assert client.get("/api/items", headers=DEMO).json() == rows
    with client.app.state.sessions() as db:
        assert db.scalar(select(ConsumptionReceipt)) is None


def test_recipe_actual_pack_size_and_metric_units(client):
    rows = add(client, dict(TOFU, name="豆腐（240g）"), dict(TOMATO, unit="公斤"),
               dict(TOMATO, name="白飯", unit="碗"), dict(TOMATO, name="青蔥", unit="根"))
    dish = client.post("/api/recipe", headers=LIVE, json={
        "mode": "live", "itemIds": [item["id"] for item in rows], "servings": 1,
    })
    assert dish.json()["usage"] == [dict(row, planned=planned)
                                    for row, planned in zip(rows, (0.5, 0.12, 1, 0.5))]


def test_partial_full_and_manual_deductions_commit_together(client):
    today = datetime.now(TAIPEI).date().isoformat()
    a, b, c, untouched = add(client, dict(TOMATO, expiry=today), TOFU,
                             dict(TOMATO, unit="自訂量杯", quantity=0.3), TOMATO)
    request = payload(dict(a, used=1.999), dict(b, used=1), dict(c, used=0.1))
    result = confirm(client, request)
    remaining = [dict(a, quantity=0.001), dict(c, quantity=0.2), untouched]
    assert result.status_code == 200
    assert result.json() == {"replayed": False, "items": remaining}
    assert client.get("/api/items").json() == remaining
    assert confirm(client, dict(request, requestId=str(uuid4()))).status_code == 404
    assert client.get("/api/items").json() == remaining


def test_replay_survives_restart_deleted_items_and_new_inventory(tmp_path):
    url = f"sqlite:///{tmp_path / 'retry.db'}"
    with TestClient(create_app(url)) as first:
        a, b = add(first, TOMATO, TOFU)
        token = first.cookies.get("pantry")
        body = payload(dict(a, used=1), dict(b, used=1))
        assert confirm(first, body).json() == {"replayed": False, "items": [dict(a, quantity=1)]}
    with TestClient(create_app(url)) as restarted:
        restarted.cookies.set("pantry", token)
        extra, = add(restarted, TOFU)
        remaining = [dict(a, quantity=1), extra]
        retry = dict(body, items=[dict(b, used=1.0), dict(a, used=1.0)])
        assert confirm(restarted, retry).json() == {"replayed": True, "items": remaining}
        altered = dict(body, items=[dict(a, quantity=1, used=0.5)])
        assert confirm(restarted, altered).status_code == 409
        assert restarted.get("/api/items").json() == remaining


@pytest.mark.parametrize("change", [
    {"name": "嫩豆腐"}, {"unit": "克"}, {"quantity": 0.5}, {"expiry": "2038-12-01"},
])
def test_concurrent_edit_invalidates_entire_snapshot(client, change):
    a, b = add(client, TOMATO, TOFU)
    request = payload(dict(a, used=0.5), dict(b, used=0.2))
    edited = client.put(f"/api/items/{b['id']}", json={**TOFU, **change})
    assert edited.status_code == 200
    result = confirm(client, request)
    assert result.status_code == 409
    if "unit" in change:
        assert "單位" in result.json()["detail"]
    assert client.get("/api/items").json() == [a, edited.json()]


def test_insufficient_stock_rolls_back_and_can_be_corrected(client):
    a, b = add(client, TOMATO, TOFU)
    body = payload(dict(a, used=2), dict(b, used=1.001))
    assert confirm(client, body).status_code == 409
    assert client.get("/api/items").json() == [a, b]
    body["items"][1]["used"] = 1
    assert confirm(client, body).json() == {"replayed": False, "items": []}


def test_expired_stock_rejected_even_with_matching_snapshot(client):
    a, b = add(client, TOMATO, dict(TOFU, expiry="2001-01-01"))
    result = confirm(client, payload(dict(a, used=2), dict(b, used=1)))
    assert result.status_code == 409 and "過期" in result.json()["detail"]
    assert client.get("/api/items").json() == [a, b]


@pytest.mark.parametrize("bad", [
    {"used": 0}, {"used": -1}, {"used": 0.0001}, {"used": True}, {"used": "NaN"},
    {"used": 10_000_000}, {"quantity": 0.0001}, {"quantity": False}, {"expiry": 0},
    {"expiry": "2027-02-29"}, {"id": True}, {"planned": 0.5},
])
def test_reject_invalid_line(client, bad):
    a, b = add(client, TOMATO, TOFU)
    body = payload(dict(a, used=0.1), {**b, "used": 0.5, **bad})
    assert confirm(client, body).status_code == 422
    assert client.get("/api/items").json() == [a, b]


def test_duplicate_item_invalid_key_and_empty_batch_are_rejected(client):
    a, = add(client, TOMATO)
    line = dict(a, used=0.1)
    for body in [payload(), payload(line, line), dict(payload(line), requestId="invalid"),
                 dict(payload(line), pantry_key="injected")]:
        assert confirm(client, body).status_code == 422
    assert client.get("/api/items").json() == [a]


def test_scope_enforced_for_body_header_cookie_and_rows(client):
    live, = add(client, TOMATO)
    demo, = add(client, TOFU, headers=DEMO)
    body = payload(dict(live, used=0.5))
    assert confirm(client, body, DEMO).status_code == 422
    assert confirm(client, body, {}).status_code == 422
    assert confirm(client, dict(body, mode="demo"), DEMO).status_code == 404
    mixed = payload(dict(live, used=1), dict(demo, used=0.3))
    assert confirm(client, mixed).status_code == 404
    assert client.get("/api/items").json() == [live]
    assert client.get("/api/items", headers=DEMO).json() == [demo]
    assert confirm(client, body).status_code == 200
    # The same request ID belongs to a separate receipt namespace in demo mode.
    other = dict(body, mode="demo", items=[dict(demo, used=1)])
    assert confirm(client, other, DEMO).json() == {"replayed": False, "items": []}
    token = client.cookies.get("pantry")
    client.cookies.clear()
    client.cookies.set("pantry_demo", token)
    assert confirm(client, dict(body, mode="demo"), DEMO).status_code == 404
    foreign, = add(client, TOMATO)
    assert confirm(client, body).status_code == 404
    assert client.get("/api/items").json() == [foreign]


def test_database_failure_rolls_back_receipt_and_all_amounts(client):
    a, b = add(client, TOMATO, TOFU)
    body = payload(dict(a, used=0.1), dict(b, used=1))
    with client.app.state.sessions() as db:
        engine = db.get_bind()

    def fail_on_delete(conn, cursor, sql, params, context, many):
        if sql.startswith("DELETE FROM inventory_items"):
            raise OperationalError(sql, params, Exception("simulated failure"))

    event.listen(engine, "before_cursor_execute", fail_on_delete)
    try:
        assert confirm(client, body).status_code == 503
    finally:
        event.remove(engine, "before_cursor_execute", fail_on_delete)
    assert client.get("/api/items").json() == [a, b]
    with client.app.state.sessions() as db:
        assert db.scalar(select(ConsumptionReceipt)) is None
    assert confirm(client, body).json() == {"replayed": False, "items": [dict(a, quantity=1.9)]}


def check_race(client, same_key):
    """Also usable with a fresh TestClient against a disposable MySQL schema."""
    a, b = add(client, TOMATO, TOFU)
    first = payload(dict(a, used=0.5), dict(b, used=0.25))
    second = first if same_key else dict(first, requestId=str(uuid4()))
    gate = Barrier(2, timeout=10)

    def submit(body):
        gate.wait()
        return confirm(client, body)

    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(submit, (first, second)))
    remaining = [dict(a, quantity=1.5), dict(b, quantity=0.75)]
    assert sorted(r.status_code for r in results) == ([200, 200] if same_key else [200, 409])
    succeeded = [r.json() for r in results if r.status_code == 200]
    assert sum(not r["replayed"] for r in succeeded) == 1
    assert all(r["items"] == remaining for r in succeeded)
    assert client.get("/api/items", headers=LIVE).json() == remaining


@pytest.mark.parametrize("same_key", [True, False])
def test_racing_confirmations(client, same_key):
    check_race(client, same_key)


@pytest.mark.parametrize("same_key", [True, False])
def test_racing_confirmations_in_memory(same_key):
    with TestClient(create_app("sqlite://")) as browser:
        check_race(browser, same_key)
