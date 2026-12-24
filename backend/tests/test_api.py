"""Run from the checkout with python -m pytest backend/tests. No external services."""

import asyncio
import base64
import io
from contextlib import suppress
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError
from sqlalchemy import event, select
from sqlalchemy.exc import OperationalError

from backend import radar, vision
from backend.database import DiscountOffer, Pantry
from backend.main import create_app

TOMATO = dict(name="番茄", quantity=2, unit="顆", expiry=None)
DEMO = {"X-Pantry-Mode": "demo"}
LIVE = "/api/offers?mode=live&lat=25.1755&lng=121.45"
URL = "https://feed.invalid/stock"
KEY = radar.feed_key(URL)


@pytest.fixture(autouse=True)
def no_external_services(monkeypatch):
    for name in ["KITCHEN_AI", "COOKIE_SECURE", "OFFERS_FEED_URL"]:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(f"sqlite:///{tmp_path / 'test.db'}")) as browser:
        yield browser


def test_only_confirmation_writes_and_quantity_is_decimal(client):
    response = client.get("/api/items")
    assert response.json() == []
    assert "HttpOnly" in response.headers["set-cookie"]
    assert response.headers["Cache-Control"] == "no-store"
    with client.app.state.sessions() as db:
        assert db.scalar(select(Pantry)) is None
    entry = {**TOMATO, "name": " 番茄 ", "unit": " 顆 ", "quantity": 2.125}
    resp = client.post("/api/items", json=entry)
    assert resp.status_code == 201
    item = resp.json()
    assert item == dict(TOMATO, id=item["id"], quantity=2.125)
    url = f"/api/items/{item['id']}"
    changed = dict(TOMATO, expiry="2028-02-29", quantity=1)
    assert client.put(url, json=changed).json() == dict(changed, id=item["id"])
    assert client.get("/api/items").json() == [dict(changed, id=item["id"])]
    assert client.delete(url).status_code == 204
    assert client.delete(url).status_code == 404
    assert client.get("/api/items").json() == []


@pytest.mark.parametrize("bad", [
    {"name": " "}, {"unit": ""}, {"quantity": 0}, {"quantity": -1}, {"quantity": 0.0001},
    {"quantity": "NaN"}, {"quantity": "Infinity"}, {"expiry": "2027-02-29"},
    {"expiry": "2026-01-01T00:00:00"}, {"pantry_key": "other"},
])
def test_batch_rejects_whole_invalid_list(client, bad):
    body = {"items": [TOMATO, {**TOMATO, **bad}]}
    res = client.post("/api/items/batch", json=body)
    assert res.status_code == 422 and isinstance(res.json()["detail"], str)
    assert client.get("/api/items").json() == []


def test_modes_browsers_and_restart_are_isolated(tmp_path):
    url = f"sqlite:///{tmp_path / 'restart.db'}"
    with TestClient(create_app(url)) as a:
        real = a.post("/api/items", json=TOMATO).json()
        token = a.cookies.get("pantry")
        assert a.get("/api/items", headers=DEMO).json() == []
        assert a.cookies.get("pantry_demo") != token
        batch = a.post("/api/items/batch", headers=DEMO, json={"items": [TOMATO, TOMATO]}).json()
        assert len(batch) == 2
        assert a.get("/api/items", headers=DEMO).json() == batch
        assert a.get("/api/items").json() == [real]
        assert a.delete(f"/api/items/{real['id']}", headers=DEMO).status_code == 404
        with a.app.state.sessions() as db:
            assert token not in set(db.scalars(select(Pantry.key)))
    with TestClient(create_app(url)) as b:
        assert b.get("/api/items").json() == []
        assert b.put(f"/api/items/{real['id']}", json=TOMATO).status_code == 404
        assert b.delete(f"/api/items/{real['id']}").status_code == 404
        b.cookies.clear()
        b.cookies.set("pantry_demo", token)
        assert b.get("/api/items", headers=DEMO).json() == []
        b.cookies.set("pantry", token)
        assert b.get("/api/items").json() == [real]


def test_demo_and_unconfigured_live(client):
    demo = client.get("/api/offers?mode=demo").json()
    assert "示範" in demo["source"] and len(demo["offers"]) >= 4
    assert any(row["name"] == "蘑菇" and row["price"] == 15 for row in demo["offers"])
    assert all(row["distance"] <= 500 for row in demo["offers"])
    assert client.get(LIVE).json()["offers"] == []
    assert client.get("/api/offers?mode=live").status_code == 422
    assert client.get("/api/offers?mode=live&lat=92&lng=0").status_code == 422


def snapshot_data(now):
    base = dict(storeId="s1", lat=25.1755, lng=121.45, store="測試小舖",
                price=20, validUntil=(now + timedelta(hours=1)).isoformat())
    return [
        dict(base, id="a", name="雞蛋"),
        dict(base, id="b", name="香菇", validUntil=(now - timedelta(minutes=1)).isoformat()),
        dict(base, id="c", name="小黃瓜", lat=25.2, storeId="s2"),
    ]


def test_snapshot_validation():
    data = snapshot_data(datetime.now(UTC))
    with pytest.raises(ValidationError):
        radar.Snapshot(offers=data + [data[0]])
    with pytest.raises(ValidationError):
        radar.Snapshot(offers=[data[0], {**data[1], "lat": 1}])
    with pytest.raises(ValidationError):
        radar.Snapshot(offers=[{**data[0], "validUntil": "2026-01-01T01:02:03"}])


def test_live_distance_expiry_stale_and_recipe(monkeypatch, tmp_path):
    from backend import kitchen

    async def idle(*args):
        await asyncio.Event().wait()

    monkeypatch.setattr(radar, "sync_loop", idle)
    monkeypatch.setenv("OFFERS_FEED_URL", URL)
    monkeypatch.setattr(kitchen, "generate_recipe", lambda items, offers, servings: {"used": offers})
    with TestClient(create_app(f"sqlite:///{tmp_path / 'live.db'}")) as c:
        sessions = c.app.state.sessions
        now = datetime.now(UTC)
        snapshot = radar.Snapshot(offers=snapshot_data(now), observedAt=now - timedelta(minutes=2))
        radar.replace_snapshot(sessions, KEY, snapshot, now)
        listing = c.get(LIVE).json()["offers"]
        assert [o["id"] for o in listing] == ["a"]
        assert listing[0]["observedAt"] == snapshot.observedAt.isoformat()
        assert listing[0]["fetchedAt"] == now.isoformat()
        inventory = c.post("/api/items", json=TOMATO).json()
        recipe = dict(mode="live", lat=25.1755, lng=121.45, offerIds=["a"],
                      itemIds=[inventory["id"]], servings=2)
        assert c.post("/api/recipe", json=recipe).json()["used"][0]["id"] == "a"
        for id_ in ["b", "c", "demo-tofu"]:
            assert c.post("/api/recipe", json=dict(recipe, offerIds=[id_])).status_code == 409
        late = radar.Snapshot(offers=snapshot_data(now), observedAt=now - timedelta(seconds=601))
        radar.replace_snapshot(sessions, KEY, late, now)
        assert c.get(LIVE).json()["offers"] == []
        assert c.post("/api/recipe", json=recipe).status_code == 409
        radar.replace_snapshot(sessions, KEY, snapshot, now - timedelta(seconds=601))
        assert c.get(LIVE).json()["offers"] == []
        assert c.post("/api/recipe", json=recipe).status_code == 409
        radar.replace_snapshot(sessions, KEY, radar.Snapshot(offers=[]), now)
        with sessions() as db:
            assert db.scalar(select(DiscountOffer)) is None


def test_failed_db_write_rolls_back_snapshot(client):
    sessions = client.app.state.sessions
    now = datetime.now(UTC)
    snapshot = radar.Snapshot(offers=snapshot_data(now))
    radar.replace_snapshot(sessions, KEY, snapshot, now)

    def fail_on_insert(conn, cursor, sql, params, context, many):
        if sql.startswith("INSERT INTO discount_offers"):
            raise OperationalError(sql, params, Exception("simulated failure"))

    with sessions() as db:
        engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", fail_on_insert)
    with pytest.raises(OperationalError):
        radar.replace_snapshot(sessions, KEY, snapshot, now + timedelta(minutes=1))
    event.remove(engine, "before_cursor_execute", fail_on_insert)
    with sessions() as db:
        assert len(list(db.scalars(select(DiscountOffer)))) == 3
        assert db.get(DiscountOffer, "a").fetched_at == now.replace(tzinfo=None)


def test_poll_keeps_cache_after_timeout(client, monkeypatch):
    sessions = client.app.state.sessions

    async def run():
        timeout_seen = asyncio.Event()
        calls = 0

        async def fetch(url):
            nonlocal calls
            calls += 1
            if calls == 1:
                return radar.Snapshot(offers=snapshot_data(datetime.now(UTC)))
            if calls == 2:
                raise httpx.ReadTimeout("simulated failure")
            timeout_seen.set()
            await asyncio.Event().wait()

        monkeypatch.setattr(radar, "fetch_snapshot", fetch)
        monkeypatch.setattr(radar, "POLL_SECONDS", 0)
        worker = asyncio.create_task(radar.sync_loop(sessions, URL))
        try:
            await asyncio.wait_for(timeout_seen.wait(), 5)
        finally:
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker

    asyncio.run(run())
    with sessions() as db:
        assert db.get(DiscountOffer, "a").name == "雞蛋"
        assert radar.nearby(db, URL + "/different", "live", *radar.CAMPUS)["offers"] == []


def test_recipe_checks_inventory_and_revalidates_offers(client, monkeypatch):
    from backend import kitchen

    def fake_recipe(items, offers, servings):
        return {"items": items, "offers": offers, "servings": servings}

    monkeypatch.setattr(kitchen, "generate_recipe", fake_recipe)
    api = "/api/recipe"
    body = dict(mode="live", itemIds=[], offerIds=[], servings=1)
    assert client.post(api, json=body).status_code == 422
    old = client.post("/api/items", json={**TOMATO, "expiry": "2000-01-01"}).json()
    assert client.post(api, json=dict(body, itemIds=[old["id"]])).status_code == 422
    item = client.post("/api/items", json=TOMATO).json()
    body["itemIds"] = [item["id"]]
    assert client.post(api, json=body).json() == dict(items=[item], offers=[], servings=1)
    assert client.post(api, json=body, headers=DEMO).status_code == 404
    assert client.post(api, json=dict(body, servings=5)).status_code == 422
    assert client.post(api, json=dict(body, itemIds=body["itemIds"] * 2)).status_code == 422
    body.update(mode="demo", offerIds=["demo-mushroom"])
    assert client.post(api, json=body).json()["offers"][0]["name"] == "蘑菇"
    assert client.post(api, json=dict(body, offerIds=["unknown"])).status_code == 409
    assert len(client.get("/api/items").json()) == 2


def test_scan_has_no_write_and_discards_metadata(client, monkeypatch):
    buf = io.BytesIO()
    source = Image.new("RGB", (200, 100), "red")
    exif = Image.Exif()
    exif[274] = 6
    exif[270] = "private metadata"
    source.save(buf, "JPEG", exif=exif)
    payload = {"image": base64.b64encode(buf.getvalue()).decode()}

    def predict(data):
        with Image.open(io.BytesIO(data)) as clean:
            assert clean.size == (100, 200)
            assert not clean.getexif()
        return [TOMATO]

    monkeypatch.setattr(vision, "available", lambda: True)
    monkeypatch.setattr(vision, "predict", predict)
    assert client.get("/api/health").json() == {"status": "ok", "vision": True,
                                                "provider": "local", "planner": "local"}
    assert client.post("/api/scan", json=payload).json() == {"items": [TOMATO]}
    assert client.get("/api/items").json() == []
    assert client.post("/api/scan", json={"image": "not-a-jpeg"}).status_code == 422
    assert client.post("/api/scan", json={"image": "a" * 8_388_609}).status_code == 413

    from backend import kitchen

    def fail(data):
        raise RuntimeError("credentials must not leak")

    monkeypatch.setattr(kitchen, "recognize_photo", fail)
    monkeypatch.setenv("KITCHEN_AI", "ollama")
    assert client.get("/api/health").json()["provider"] == "ollama"
    error = client.post("/api/scan", json=payload)
    assert error.status_code == 503 and "credentials" not in error.text


def test_feed_times_are_independent_of_repeat_downloads(client):
    sessions = client.app.state.sessions
    acquired = datetime(2026, 11, 27, 8, tzinfo=UTC)
    row = snapshot_data(acquired)[0]
    observed = "2026-11-27T15:51:00+08:00"
    batch = radar.Snapshot(offers=[dict(row, observedAt=observed)])

    def cached(now):
        with sessions() as db:
            return list(radar.cached_data(db, URL, now))

    radar.replace_snapshot(sessions, KEY, batch, acquired)
    boundary = acquired + timedelta(minutes=1)
    assert cached(boundary)[0][-1] == acquired
    assert not cached(boundary + timedelta(seconds=1))
    again = acquired + timedelta(minutes=3)
    radar.replace_snapshot(sessions, KEY, batch, again)
    assert not cached(again)

    # Either an old item or an old snapshot is enough to disqualify an offer.
    for old_batch, old_item in [(observed, None), (observed, again), (again, observed)]:
        stale = radar.Snapshot(observedAt=old_batch, offers=[dict(row, observedAt=old_item)])
        radar.replace_snapshot(sessions, KEY, stale, again)
        assert not cached(again)
    fresh = radar.Snapshot(observedAt=again, offers=[dict(row, observedAt=again)])
    radar.replace_snapshot(sessions, KEY, fresh, again)
    assert cached(again)[0][0] == "a"

    # Legacy feeds without an observation timestamp still use the fetch limit.
    radar.replace_snapshot(sessions, KEY, radar.Snapshot(offers=[row]), acquired)
    assert cached(acquired + timedelta(minutes=10))
    assert not cached(acquired + timedelta(seconds=601))


def test_feed_parser_supports_offsets_and_checks_payload_size(monkeypatch):
    from httpx import AsyncClient, MockTransport, Response

    now = datetime.now(UTC)
    content = {"offers": snapshot_data(now), "observedAt": now.isoformat()}

    def respond(request):
        assert request.method == "GET"
        if request.url.path == "/oversized":
            return Response(200, content=b" " * 2_000_001)
        return Response(200, json=content)

    def mock_client(**kw):
        return AsyncClient(transport=MockTransport(respond), **kw)

    monkeypatch.setattr(radar.httpx, "AsyncClient", mock_client)
    data = asyncio.run(radar.fetch_snapshot(URL))
    assert data.observedAt == now and data.offers[0].name == "雞蛋"
    content["offers"][0]["observedAt"] = "2026-01-01T01:02:03"
    with pytest.raises(ValidationError):
        asyncio.run(radar.fetch_snapshot(URL))
    with pytest.raises(ValueError, match="來源資料過大"):
        asyncio.run(radar.fetch_snapshot("https://feed.invalid/oversized"))


def test_existing_database_gains_observed_timestamp(tmp_path):
    from sqlalchemy import inspect
    from backend.database import open_database

    url = f"sqlite:///{tmp_path / 'old.db'}"
    with TestClient(create_app(url)) as c:
        item = c.post("/api/items", json=TOMATO).json()
        token = c.cookies.get("pantry")
    engine = open_database(url)
    with engine.begin() as db:
        db.exec_driver_sql("ALTER TABLE discount_offers DROP COLUMN observed_at")
    engine.dispose()
    with TestClient(create_app(url)) as c:
        c.cookies.set("pantry", token)
        assert c.get("/api/items").json() == [item]
        with c.app.state.sessions() as db:
            cols = inspect(db.get_bind()).get_columns("discount_offers")
            assert "observed_at" in {col["name"] for col in cols}


def test_demo_end_to_end_offline_recipe(client):
    entries = [TOMATO, dict(name="雞蛋", quantity=2, unit="顆")]
    stock = client.post("/api/items/batch", headers=DEMO, json={"items": entries}).json()
    offers = client.get("/api/offers?mode=demo", headers=DEMO).json()["offers"]
    selected = next(o["id"] for o in offers if o["name"] == "蘑菇")
    request = dict(itemIds=[row["id"] for row in stock], mode="demo", offerIds=[selected], servings=1)
    response = client.post("/api/recipe", headers=DEMO, json=request)
    assert response.status_code == 200
    dish = response.json()
    assert dish["title"] and dish["minutes"] > 0 and dish["steps"]
    assert dish["carbs"] > 0 and dish["protein"] > 0
    assert any("蘑菇" in line for line in dish["ingredients"])
    assert client.get("/api/items", headers=DEMO).json() == stock
    assert client.get("/api/items").json() == []


@pytest.mark.parametrize("change", [
    {"variant": -1}, {"variant": True}, {"variant": 2.2}, {"variant": 1_000_001},
    {"previousStyle": ""}, {"previousStyle": "湯" * 65},
])
def test_invalid_recipe_rotation_is_rejected(client, change):
    row = client.post("/api/items", json=TOMATO).json()
    data = dict(mode="demo", servings=1, itemIds=[row["id"]], **change)
    assert client.post("/api/recipe", json=data).status_code == 422


def test_api_change_meal_with_same_ingredients_and_cookie(client):
    batch = [TOMATO, dict(name="白飯", quantity=2, unit="碗"), dict(name="雞蛋", quantity=2, unit="顆")]
    rows = client.post("/api/items/batch", headers=DEMO, json={"items": batch}).json()
    payload = dict(mode="demo", servings=1, itemIds=[r["id"] for r in rows], offerIds=["demo-mushroom"])
    first = client.post("/api/recipe", headers=DEMO, json=payload).json()
    assert first["hasAlternative"] and first["purchaseTotal"] == 15
    payload.update(variant=1, previousStyle=first["style"])
    assert client.post("/api/recipe", json=payload).status_code == 404
    new = client.post("/api/recipe", headers=DEMO, json=payload).json()
    assert first["style"] != new["style"] and first["steps"] != new["steps"]
    assert first["usedFoods"] == new["usedFoods"]
    assert client.get("/api/items", headers=DEMO).json() == rows
