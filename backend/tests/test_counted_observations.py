"""All data in this file is synthetic and lives in temporary files only."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import inspect
from sqlalchemy.orm import sessionmaker

from backend import radar
from backend.database import DiscountOffer, Store, Visit, open_database

NOW = datetime(2026, 12, 17, 8, tzinfo=UTC)
HEADER = "id,storeId,store,lat,lng,name,price,validUntil,observedAt,observedQuantity"
ROWS = (
    "test1,a,測試甲,25.1755,121.45,測試蘑菇,15,2026-12-17T16:22:00+08:00,2026-12-17T15:51:00+08:00,2",
    "test2,b,測試乙,25.1765,121.45,測試青菜,18,2026-12-17T16:01:00+08:00,2026-12-17T16:00:00+08:00,5",
    "test3,c,測試丙,25.1775,121.45,測試豆腐,12,2026-12-17T16:55:00+08:00,2026-12-17T16:00:00+08:00,1",
)


@pytest.fixture
def source(tmp_path, monkeypatch):
    class Clock(datetime):
        instant = NOW

        @classmethod
        def now(cls, tz=None):
            return cls.instant.astimezone(tz) if tz else cls.instant.replace(tzinfo=None)

    monkeypatch.setattr(radar, "datetime", Clock)
    monkeypatch.setattr(radar, "OBSERVATION_DIR", tmp_path)
    file = tmp_path / "observations.csv"
    file.write_text("\n".join((HEADER, *ROWS)), encoding="utf-8")
    return file, Clock


def test_three_store_counts_timestamps_freshness_and_demo_isolation(tmp_path, source):
    file, clock = source
    url = radar.OBSERVATION_URL
    engine = open_database(f"sqlite:///{tmp_path / 'shared.db'}")
    sessions = sessionmaker(engine)

    def sync():
        snapshot = radar._read_observations()
        radar.replace_snapshot(sessions, radar.feed_key(url), snapshot, clock.instant)

    def read(mode="live", feed=url):
        with sessions() as db:
            return radar.nearby(db, feed, mode, *radar.CAMPUS)["offers"]

    try:
        sync()
        offers = read()
        assert [(o["store"], o["observedQuantity"]) for o in offers] == [
            ("測試甲", 2), ("測試乙", 5), ("測試丙", 1),
        ]
        assert all(not o.get("personal") for o in offers)
        assert read(feed="") == []
        demo = read(mode="demo")
        assert len({o["store"] for o in demo}) == 3
        assert len(demo) == 4 and all(o["id"].startswith("demo-") for o in demo)
        assert all(o["observedAt"] == o["fetchedAt"] and o["observedQuantity"] > 0 for o in demo)
        # B expired exactly at its sale deadline. A is exactly ten minutes old.
        clock.instant += timedelta(minutes=1)
        sync()
        assert [o["id"] for o in read()] == ["test1", "test3"]
        clock.instant += timedelta(seconds=1)
        sync()
        assert [o["id"] for o in read()] == ["test3"]
        # A legacy header deliberately omits count, even when the prior feed knew it.
        file.write_text("\n".join(line.rsplit(",", 1)[0] for line in (HEADER, ROWS[2])), encoding="utf-8")
        sync()
        item, = read()
        assert item["id"] == "test3" and item.get("observedQuantity") is None
    finally:
        engine.dispose()


@pytest.mark.parametrize("invalid", ["", "0", "-1", "100000", "2.5", "2e1", "四", "NaN"])
def test_invalid_count_rejects_whole_csv(source, invalid):
    file, _ = source
    bad = ROWS[1].rsplit(",", 1)[0] + "," + invalid
    file.write_text("\n".join((HEADER, ROWS[0], bad, ROWS[2])), encoding="utf-8")
    with pytest.raises(ValueError):
        radar._read_observations()


def test_counted_json_requires_timestamp(source):
    item = radar._read_observations().offers[0].model_dump(exclude={"observedAt"})
    with pytest.raises(ValueError):
        radar.Snapshot(offers=[item])
    assert radar.Snapshot(offers=[item], observedAt=NOW).offers[0].observedQuantity == 2


def test_upgrade_preserves_unknown_counts_and_existing_observations(tmp_path):
    url = f"sqlite:///{tmp_path / 'v4.db'}"
    engine = open_database(url)
    point = dict(lat=25.1755, lng=121.45)
    observed = NOW.replace(tzinfo=None)
    details = dict(name="測試商品", price=12, observed_at=observed,
                   valid_until=observed + timedelta(minutes=4))
    try:
        with sessionmaker(engine).begin() as db:
            db.add(Store(id="test", name="測試甲", **point))
            db.flush()
            db.add(DiscountOffer(id="a", store_id="test", fetched_at=observed,
                                 feed_key="test-feed", **details))
            db.add(Visit(id="b", store="測試乙", pantry_key="test-key", **point, **details))
        with engine.begin() as db:
            for table in ("private_offers", "discount_offers"):
                db.exec_driver_sql(f"ALTER TABLE {table} DROP COLUMN observed_quantity")
    finally:
        engine.dispose()
    for _ in range(2):
        engine = open_database(url)
        try:
            with sessionmaker(engine)() as db:
                for model, key in [(DiscountOffer, "a"), (Visit, "b")]:
                    columns = inspect(engine).get_columns(model.__tablename__)
                    assert sum(c["name"] == "observed_quantity" for c in columns) == 1
                    row = db.get(model, key)
                    assert row.name == "測試商品" and row.observed_quantity is None
        finally:
            engine.dispose()
