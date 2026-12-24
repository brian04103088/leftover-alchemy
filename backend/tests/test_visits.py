"""Private observations through the website API, using only temporary SQLite files."""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from backend import main, radar
from backend.database import Visit

LIVE = {"X-Pantry-Mode": "live"}
DEMO = {"X-Pantry-Mode": "demo"}
LOCATION = {"lat": 25.1755, "lng": 121.45}
NEARBY = "/api/offers?mode=live&lat=25.1755&lng=121.45"
VISITS = "/api/visits"
START = datetime(2026, 12, 17, 8, tzinfo=UTC)
SAMPLE = {
    **LOCATION, "store": " 測試小舖 ", "name": " 蘑菇 ", "price": 15,
    "validUntil": "2026-12-17T17:00:00+08:00", "minutesAgo": 0,
}


@pytest.fixture
def clock(monkeypatch):
    class Clock(datetime):
        instant = START

        @classmethod
        def now(cls, tz=None):
            return cls.instant.astimezone(tz) if tz else cls.instant.replace(tzinfo=None)

    monkeypatch.setattr(main, "datetime", Clock)
    monkeypatch.setattr(radar, "datetime", Clock)
    return Clock


@pytest.fixture
def client(tmp_path, monkeypatch, clock):
    # Drive cleanup explicitly to test both sides of the ten minute boundary.
    async def paused(*args):
        await asyncio.Event().wait()

    monkeypatch.setattr(radar, "cleanup_loop", paused)
    monkeypatch.setenv("KITCHEN_AI", "local")
    monkeypatch.delenv("COOKIE_SECURE", raising=False)
    monkeypatch.delenv("OFFERS_FEED_URL", raising=False)
    with TestClient(main.create_app(f"sqlite:///{tmp_path / 'visits.db'}")) as browser:
        yield browser


def record(client, **changes):
    response = client.post(VISITS, headers=LIVE, json={**SAMPLE, **changes})
    assert response.status_code == 201, response.text
    assert response.headers["Cache-Control"] == "no-store"
    return response.json()["id"]


def select_foods(client, *ids):
    items = [{"name": "白飯", "quantity": 1, "unit": "碗"},
             {"name": "雞蛋", "quantity": 3, "unit": "顆"}]
    response = client.post("/api/items/batch", headers=LIVE, json={"items": items})
    assert response.status_code == 201
    return dict(**LOCATION, mode="live", servings=1, offerIds=list(ids),
                itemIds=[x["id"] for x in response.json()])


def test_visits_cookie_owner_isolation_and_demo(client):
    # This may be the user's first action. No inventory is necessary.
    first = record(client)
    token = client.cookies.get("pantry")
    assert token and client.get("/api/items", headers=LIVE).json() == []
    assert client.post(VISITS, headers=DEMO, json=SAMPLE).status_code == 422
    assert client.post(VISITS, json=SAMPLE).status_code == 422
    demo = client.get("/api/offers?mode=demo", headers=DEMO).json()["offers"]
    assert demo and all(row["id"] != first and not row.get("personal") for row in demo)
    assert client.get(NEARBY, headers=DEMO).json()["offers"] == []
    assert client.delete(f"{VISITS}/{first}", headers=DEMO).status_code == 404

    # Another anonymous session cannot see, use or delete the first session's offer.
    client.cookies.clear()
    assert client.get(NEARBY, headers=LIVE).json()["offers"] == []
    second = record(client, name="豆腐")
    assert client.cookies.get("pantry") != token
    assert [o["id"] for o in client.get(NEARBY, headers=LIVE).json()["offers"]] == [second]
    meal = select_foods(client, first)
    assert client.post("/api/recipe", headers=LIVE, json=meal).status_code == 409
    assert client.delete(f"{VISITS}/{first}", headers=LIVE).status_code == 404

    client.cookies.clear()
    client.cookies.set("pantry", token)
    assert [o["id"] for o in client.get(NEARBY, headers=LIVE).json()["offers"]] == [first]


def test_distance_sorting_timestamps_and_no_cookie_overwrite(client):
    assert "set-cookie" not in client.get(NEARBY, headers=LIVE).headers
    nearby = record(client, lat=25.175, lng=121.451, minutesAgo=9)
    here = record(client, price=0)
    far = record(client, lat=25.2)
    response = client.get(NEARBY, headers=LIVE)
    rows = response.json()["offers"]
    assert [row["id"] for row in rows] == [here, nearby]
    assert rows[0]["distance"] == 0 and rows[0]["price"] == 0
    row = rows[1]
    assert row["distance"] == 115 and row["personal"] is True
    assert row["store"] == "測試小舖" and row["name"] == "蘑菇" and row["price"] == 15
    assert "pantry_key" not in row and "pantry" not in row
    assert datetime.fromisoformat(row["observedAt"]) == START - timedelta(minutes=9)
    assert datetime.fromisoformat(row["validUntil"]) == START + timedelta(hours=1)
    assert client.post("/api/recipe", headers=LIVE, json=select_foods(client, far)).status_code == 409


def test_recipe_rechecks_position_and_deletion(client):
    observation = record(client)
    meal = select_foods(client, observation)
    assert client.get("/api/offers?mode=live", headers=LIVE).status_code == 422
    for missing in ("lat", "lng"):
        incomplete = {k: v for k, v in meal.items() if k != missing}
        assert client.post("/api/recipe", headers=LIVE, json=incomplete).status_code == 422
    response = client.post("/api/recipe", headers=LIVE, json=meal)
    assert response.status_code == 200
    assert "蘑菇" in "".join(response.json()["ingredients"])
    url = f"{VISITS}/{observation}"
    assert client.delete(url, headers=LIVE).status_code == 204
    assert client.delete(url, headers=LIVE).status_code == 404
    assert client.get(NEARBY, headers=LIVE).json()["offers"] == []
    assert client.post("/api/recipe", headers=LIVE, json=meal).status_code == 409
    pantry = {"mode": "live", "servings": 1, "itemIds": meal["itemIds"]}
    assert client.post("/api/recipe", headers=LIVE, json=pantry).status_code == 200


def test_preferences_reach_local_planner_with_real_api(client):
    meal = select_foods(client, record(client))

    def cook(pref):
        response = client.post("/api/recipe", headers=LIVE, json={**meal, "preference": pref})
        assert response.status_code == 200, response.text
        return response.json()

    automatic = cook("auto")
    assert cook("soup")["style"] == "湯飯"
    assert cook("quick")["minutes"] < automatic["minutes"]
    assert cook("light")["style"] == "清燴飯"
    assert cook("protein")["protein"] > automatic["protein"]
    bad = client.post("/api/recipe", headers=LIVE, json={**meal, "preference": "other"})
    assert bad.status_code == 422


def test_expiration_and_cleanup_without_refreshing_the_observation(client, clock):
    elapsed = record(client, minutesAgo=9)
    expiring = record(client, validUntil=(START + timedelta(minutes=1)).isoformat())
    keep = record(client)
    sessions = client.app.state.sessions
    meal = select_foods(client, elapsed)
    clock.instant += timedelta(minutes=1)
    rows = client.get(NEARBY, headers=LIVE).json()["offers"]
    # An observation exactly ten minutes old is valid, the end of sale is exclusive.
    assert {r["id"] for r in rows} == {elapsed, keep}
    assert client.post("/api/recipe", headers=LIVE, json=meal).status_code == 200
    assert client.post("/api/recipe", headers=LIVE,
                       json={**meal, "offerIds": [expiring]}).status_code == 409
    radar.discard_old_visits(sessions)
    with sessions() as db:
        assert set(db.scalars(select(Visit.id))) == {elapsed, keep}
    clock.instant += timedelta(seconds=1)
    assert client.post("/api/recipe", headers=LIVE, json=meal).status_code == 409
    radar.discard_old_visits(sessions)
    with sessions() as db:
        assert list(db.scalars(select(Visit.id))) == [keep]


def test_capacity_counts_only_active_personal_visits(client, clock):
    record(client, minutesAgo=9)
    for _ in range(49):
        record(client)
    assert client.post(VISITS, headers=LIVE, json=SAMPLE).status_code == 429
    clock.instant += timedelta(seconds=61)
    record(client)
    assert len(client.get(NEARBY, headers=LIVE).json()["offers"]) == 50


@pytest.mark.parametrize("change", [
    {"store": " "}, {"name": ""}, {"store": "店" * 101}, {"name": "菜" * 101},
    {"lat": 90.1}, {"lng": -181}, {"price": -1}, {"price": 2.5}, {"price": True},
    {"lat": False}, {"lng": True}, {"lat": "25.17"}, {"lng": "121.45"},
    {"price": 10_000_001}, {"minutesAgo": 10}, {"minutesAgo": -1}, {"minutesAgo": "1"},
    {"minutesAgo": False}, {"validUntil": True}, {"validUntil": 3333333333},
    {"validUntil": "0001-01-01T00:00:00+08:00"}, {"validUntil": "9999-12-31T23:59:59-08:00"},
    {"validUntil": "2026-12-17T19:30:00+24:00"}, {"validUntil": "2026-12-17T19:30:00+0800"},
    {"validUntil": START.isoformat()}, {"validUntil": "2026-12-17T19:30:00"},
    {"validUntil": "not a date"}, {"pantry_key": "stranger"}, {"id": "visit-123"},
])
def test_invalid_visit_never_persists(client, change):
    response = client.post(VISITS, headers=LIVE, json={**SAMPLE, **change})
    assert response.status_code == 422 and response.json()["detail"]
    with client.app.state.sessions() as db:
        assert db.scalar(select(Visit)) is None


# Synthetic counts and times, kept in each test's dedicated temporary database.
COUNTED = dict(storeId="gcis-84703882", name="測試豆腐", price=20, observedQuantity=3,
               observedAt="2026-12-17T15:59:47+08:00", validUntil="2026-12-17T17:00:00+08:00")


def test_counted_visit_store_reference_and_exact_time(client, clock):
    assert client.post(VISITS, headers=DEMO, json=COUNTED).status_code == 422
    response = client.post(VISITS, headers=LIVE, json=COUNTED)
    assert response.status_code == 201
    token = client.cookies.get("pantry")
    row, = client.get(NEARBY, headers=LIVE).json()["offers"]
    assert row["id"] == response.json()["id"] and row["observedQuantity"] == 3
    assert row["store"] == "7-ELEVEN 淡大門市" and row["personal"]
    assert (row["lat"], row["lng"]) == pytest.approx((25.1770967, 121.4492387))
    assert datetime.fromisoformat(row["observedAt"]) == START - timedelta(seconds=13)
    assert "pantry_key" not in row
    assert client.get("/api/offers?mode=live&lat=25&lng=121", headers=LIVE).json()["offers"] == []
    client.cookies.clear()
    assert client.get(NEARBY, headers=LIVE).json()["offers"] == []
    client.cookies.set("pantry", token)
    clock.instant += timedelta(seconds=587)
    assert client.get(NEARBY, headers=LIVE).json()["offers"] == [row]
    clock.instant += timedelta(seconds=1)
    assert client.get(NEARBY, headers=LIVE).json()["offers"] == []


def test_counted_sale_deadline_and_legacy_unknown(client, clock):
    old = record(client)
    sale_end = (START + timedelta(seconds=6)).isoformat()
    new = client.post(VISITS, headers=LIVE, json={**COUNTED, "validUntil": sale_end})
    assert new.status_code == 201
    rows = {o["id"]: o for o in client.get(NEARBY, headers=LIVE).json()["offers"]}
    assert rows[old]["observedQuantity"] is None
    assert rows[new.json()["id"]]["observedQuantity"] == 3
    clock.instant += timedelta(seconds=6)
    assert client.get(NEARBY, headers=LIVE).json()["offers"] == [rows[old]]
    meal = select_foods(client, new.json()["id"])
    assert client.post("/api/recipe", headers=LIVE, json=meal).status_code == 409


@pytest.mark.parametrize("change", [
    {"storeId": "unknown"}, {"storeId": ""}, {"store": "另一家店"}, LOCATION,
    {"minutesAgo": 0}, {"observedAt": None}, {"observedAt": "2026-12-17T15:59:00"},
    {"observedAt": "2026-12-17T15:49:59+08:00"}, {"observedAt": "2026-12-17T16:00:01+08:00"},
    {"observedAt": "2026-12-17T16:00:00.100+08:00"}, {"observedAt": 1797494400},
    {"observedQuantity": None}, {"observedQuantity": -1}, {"observedQuantity": 0},
    {"observedQuantity": 0.5}, {"observedQuantity": "1"}, {"observedQuantity": True},
    {"observedQuantity": 100000}, {"validUntil": START.isoformat()},
])
def test_invalid_counted_visit_is_rejected(client, change):
    assert client.post(VISITS, headers=LIVE, json={**COUNTED, **change}).status_code == 422
    assert client.get(NEARBY, headers=LIVE).json()["offers"] == []


def test_counted_visit_requires_all_fields(client):
    for field in COUNTED:
        incomplete = {k: v for k, v in COUNTED.items() if k != field}
        assert client.post(VISITS, headers=LIVE, json=incomplete).status_code == 422
    assert client.get(NEARBY, headers=LIVE).json()["offers"] == []
