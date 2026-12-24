"""Fixed-origin range checks. Use disposable SQLite and no upstream network."""
import asyncio
from datetime import UTC, datetime, timedelta
from math import asin, atan2, cos, degrees, radians, sin

from fastapi.testclient import TestClient
import pytest

from backend import radar
from backend.main import create_app

CENTER = (25.1755, 121.45)
METRES = (490, 499, 499.9, 500, 500.1, 501, 510)
FEED = "https://example.invalid/radius"
LIVE = {"X-Pantry-Mode": "live"}


def point(metres, bearing):
    # Spherical forward geodesic, independent of the inverse distance code.
    a, b = map(radians, CENTER)
    course, delta = radians(bearing), metres / 6_371_000
    x = asin(sin(a)*cos(delta) + cos(a)*sin(delta)*cos(course))
    y = b + atan2(sin(course)*sin(delta)*cos(a), cos(delta) - sin(a)*sin(x))
    return {"lat": degrees(x), "lng": degrees(y)}


async def idle(*args):
    await asyncio.Event().wait()


def check_range(client, bearing, private):
    bought = client.post("/api/items", headers=LIVE, json=dict(name="白飯", quantity=1, unit="碗")).json()
    now = datetime.now(UTC).replace(microsecond=0)
    rows = []
    ids = {}
    for m in METRES:
        row = dict(name="蘑菇", store=f"測試{m}m", price=12, **point(m, bearing),
                   validUntil=(now + timedelta(hours=1)).isoformat())
        if private:
            response = client.post("/api/visits", headers=LIVE, json={**row, "minutesAgo": 0})
            assert response.status_code == 201
            ids[m] = response.json()["id"]
        else:
            ids[m] = f"boundary-{m}"
            rows.append(dict(**row, id=ids[m], storeId=f"store-{m}"))
    if not private:
        radar.replace_snapshot(client.app.state.sessions, radar.feed_key(FEED),
                               radar.Snapshot(offers=rows, observedAt=now), now)
    query = dict(mode="live", lat=CENTER[0], lng=CENTER[1])
    response = client.get("/api/offers", params=query, headers=LIVE)
    assert response.status_code == 200
    available = {o["id"]:o["distance"] for o in response.json()["offers"]}
    assert available == {ids[m]: round(m) for m in METRES if m <= 500}
    for m in METRES:
        req = dict(**query, itemIds=[bought["id"]], offerIds=[ids[m]], servings=1)
        dish = client.post("/api/recipe", headers=LIVE, json=req)
        assert dish.status_code == (200 if m <= 500 else 409), (m, dish.json())
    print("origin", CENTER, "bearing", bearing, "private" if private else "feed",
          [(m, ids[m] in available) for m in METRES])


@pytest.mark.parametrize("bearing", [0, 45, 90, 180, 270])
@pytest.mark.parametrize("private", [True, False])
def test_radius_after_storage(tmp_path, monkeypatch, bearing, private):
    monkeypatch.setattr(radar, "sync_loop", idle)
    monkeypatch.setenv("OFFERS_FEED_URL", "" if private else FEED)
    monkeypatch.setenv("KITCHEN_AI", "local")
    monkeypatch.delenv("COOKIE_SECURE", raising=False)
    with TestClient(create_app(f"sqlite:///{tmp_path/'isolated.db'}")) as client:
        check_range(client, bearing, private)

