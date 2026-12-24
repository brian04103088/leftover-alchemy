"""Trace the demo HTTP endpoints on a disposable SQLite engine only."""

import base64
from contextlib import contextmanager
from datetime import datetime, timedelta
from hashlib import sha256
from io import BytesIO
from tempfile import TemporaryDirectory

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import event, select

from backend import radar, vision
from backend.database import Base
from backend.main import TAIPEI, create_app


@pytest.fixture
def demo(monkeypatch):
    # Exclude unrelated scheduled DELETEs and never start a remote feed or model.
    async def no_cleanup(sessions):
        pass

    monkeypatch.setattr(radar, "cleanup_loop", no_cleanup)
    monkeypatch.setenv("KITCHEN_AI", "local")
    monkeypatch.setenv("OFFERS_FEED_URL", "")
    monkeypatch.setenv("COOKIE_SECURE", "0")
    with TemporaryDirectory() as folder:
        app = create_app(f"sqlite:///{folder}/demo.db")
        with TestClient(app, headers={"X-Pantry-Mode": "demo"}) as client:
            with app.state.sessions() as db:
                engine = db.get_bind()
            assert engine.dialect.name == "sqlite"
            yield client, engine


@contextmanager
def trace(engine):
    """Scope to a single request, never recording SQL, values or cookie keys."""
    operations = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        verb = statement.lstrip().split(None, 1)[0].upper()
        clause = getattr(context.compiled, "statement", None)
        table = getattr(clause, "table", None)
        if verb == "SELECT" and hasattr(clause, "get_final_froms"):
            tables = clause.get_final_froms()
            table = tables[0] if len(tables) == 1 else None
        operations.append((verb, getattr(table, "name", None)))

    event.listen(engine, "before_cursor_execute", capture)
    try:
        yield operations
    finally:
        event.remove(engine, "before_cursor_execute", capture)


def snapshot(engine):
    # Include every column in primary-key order. Only counts and hashes may
    # appear in assertion output, including if a future endpoint mutates a row.
    result = {}
    with engine.connect() as conn:
        for table in Base.metadata.sorted_tables:
            rows = conn.execute(select(table).order_by(*table.primary_key.columns)).all()
            result[table.name] = (len(rows), sha256(repr(rows).encode()).hexdigest())
    return result


def test_demo_batch_writes_once_then_read_and_recipe_do_not_write(demo):
    client, engine = demo
    with trace(engine) as first:
        inventory = client.get("/api/items")
    assert inventory.status_code == 200 and inventory.json() == []
    assert first == [("SELECT", "inventory_items")]
    assert all(count == 0 for count, _ in snapshot(engine).values())

    today = datetime.now(TAIPEI).date()
    entries = [
        dict(name=name, quantity=quantity, unit=unit, expiry=(today + timedelta(days=days)).isoformat())
        for name, quantity, unit, days in (
            ("番茄", 2, "顆", 1), ("雞蛋", 3, "顆", 4),
            ("白飯", 1, "碗", 0), ("青蔥", 2, "根", 2),
        )
    ]
    with trace(engine) as batch:
        response = client.post("/api/items/batch", json={"items": entries})
    assert response.status_code == 201
    stock = response.json()
    assert len(stock) == len({item["id"] for item in stock}) == 4
    assert set(batch) == {("INSERT", "pantries"), ("INSERT", "inventory_items")}
    saved = snapshot(engine)
    assert saved["pantries"][0] == 1 and saved["inventory_items"][0] == 4
    assert all(count == 0 for name, (count, _) in saved.items()
               if name not in {"pantries", "inventory_items"})

    with trace(engine) as reads:
        for _ in range(2):
            response = client.get("/api/items")
            assert response.status_code == 200 and response.json() == stock
    assert reads == [("SELECT", "inventory_items")] * 2
    assert snapshot(engine) == saved

    request = dict(mode="demo", servings=1, offerIds=["demo-mushroom"],
                   itemIds=[item["id"] for item in stock])
    with trace(engine) as recipe:
        response = client.post("/api/recipe", json=request)
    assert response.status_code == 200
    assert any("蘑菇" in part for part in response.json()["ingredients"])
    assert recipe and all(verb == "SELECT" for verb, _ in recipe)
    assert ("SELECT", "inventory_items") in recipe
    assert snapshot(engine) == saved


def test_demo_photo_candidate_does_not_create_pantry_or_inventory(demo, monkeypatch):
    client, engine = demo
    candidate = dict(name="番茄", quantity=1, unit="顆")
    monkeypatch.setattr(vision, "predict", lambda data: [candidate])
    image = BytesIO()
    Image.new("RGB", (64, 64), "red").save(image, "JPEG")
    body = {"image": base64.b64encode(image.getvalue()).decode("ascii")}

    before = snapshot(engine)
    with trace(engine) as scan:
        result = client.post("/api/scan", json=body)
    assert result.status_code == 200 and result.json() == {"items": [candidate]}
    assert all(verb == "SELECT" for verb, _ in scan)
    assert snapshot(engine) == before
    assert client.get("/api/items").json() == []
