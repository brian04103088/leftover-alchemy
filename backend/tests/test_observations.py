"""Offline tests for team observations. Fixtures live only in pytest's temporary directory."""

import asyncio
from contextlib import suppress
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from backend import radar
from backend.database import open_database
from backend.main import create_app

SOURCE = "local:observations"
HEADER = "id,storeId,store,lat,lng,name,price,validUntil,observedAt\r\n"
LINE = 'a,s1,"測試,店",25.1755,121.45,豆腐,15,2025-01-01T17:00:00+08:00,2025-01-01T16:00:00+08:00\r\n'
WHEN = datetime(2025, 1, 1, 8, tzinfo=UTC)


@pytest.fixture
def path(tmp_path, monkeypatch):
    data = tmp_path / "data"
    data.mkdir()
    monkeypatch.setattr(radar, "OBSERVATION_DIR", data)
    return data / "observations.csv"


@pytest.fixture
def sessions(tmp_path):
    engine = open_database(f"sqlite:///{tmp_path / 'observations.db'}")
    try:
        yield sessionmaker(engine)
    finally:
        engine.dispose()


def read():
    return asyncio.run(radar.fetch_snapshot(SOURCE))


@pytest.mark.parametrize("encoding", ["utf-8", "utf-8-sig"])
def test_local_snapshot_and_expiry(path, sessions, encoding):
    def cached(now):
        with sessions() as db:
            return list(radar.cached_data(db, SOURCE, now))

    path.write_bytes((HEADER + LINE).encode(encoding))
    snapshot = read()
    first, = snapshot.offers
    assert first.observedAt == WHEN and first.validUntil == WHEN + timedelta(hours=1)
    assert first.price == 15 and first.store == "測試,店"
    key = radar.feed_key(SOURCE)
    radar.replace_snapshot(sessions, key, snapshot, WHEN)
    assert len(cached(WHEN)) == 1
    # Polls refresh the cache time only. The age of the observation persists.
    radar.replace_snapshot(sessions, key, read(), WHEN + timedelta(minutes=9))
    assert len(cached(WHEN + timedelta(minutes=10))) == 1
    assert not cached(WHEN + timedelta(seconds=601))
    with sessions() as db:
        assert not list(radar.cached_data(db, "https://feed.invalid", WHEN + timedelta(minutes=9)))
    path.write_bytes(HEADER.encode())
    radar.replace_snapshot(sessions, key, read(), WHEN + timedelta(minutes=9))
    assert not cached(WHEN + timedelta(minutes=9))


@pytest.mark.parametrize("body", [
    "", HEADER[:-2] + ",extra\n", HEADER.replace("id,storeId", "storeId,id"),
    HEADER + LINE + "\n", HEADER + LINE.strip() + ",extra", HEADER + LINE.split(",2025")[0],
    HEADER + LINE.replace("豆腐", ""), HEADER + LINE.replace("豆腐", "   "),
    HEADER + LINE.replace("豆腐", "豆\0腐"), HEADER + LINE.replace('"測試,店"', '"沒結束'),
    HEADER + LINE + LINE, HEADER + LINE + LINE.replace("a,s1", "b,s1").replace("121.45", "120"),
    HEADER + LINE.replace("25.1755", "-91"), HEADER + LINE.replace("121.45", "180.01"),
    HEADER + LINE.replace("25.1755", "nan"), HEADER + LINE.replace("121.45", "1e2"),
    HEADER + LINE.replace(",15,", ",-1,"), HEADER + LINE.replace(",15,", ",15.0,"),
    HEADER + LINE.replace(",15,", ",10000001,"), HEADER + LINE.replace(",15,", ",1_5,"),
    HEADER + LINE.replace("2025-01-01T16:00:00+08:00", ""),
    HEADER + LINE.replace("2025-01-01T16:00:00+08:00", "1735718400"),
    HEADER + LINE.replace("16:00:00+08:00", "16:00:00"),
    HEADER + LINE.replace("17:00:00+08:00", "17:00:00"),
    HEADER + LINE.replace("17:00:00+08:00", "16:00:00+08:00"),
    HEADER + LINE.replace("2025-01-01", "2025-02-29"),
    HEADER + LINE.replace("2025", "2999"),
], ids=lambda text: f"bad-{len(text)}")
def test_bad_file_rejected_as_a_whole(path, body):
    path.write_bytes(body.encode())
    with pytest.raises(ValueError):
        read()


def test_file_limits_and_encoding(path):
    path.write_bytes(b"\xff")
    with pytest.raises(ValueError):
        read()
    path.write_bytes(b" " * 2_000_001)
    with pytest.raises(ValueError, match="過大"):
        read()
    path.write_bytes((HEADER + "".join(str(i) + LINE for i in range(5001))).encode())
    with pytest.raises(ValueError, match="過多"):
        read()


def test_no_other_local_source_or_link(path):
    elsewhere = path.parent.parent / "elsewhere.csv"
    elsewhere.write_bytes((HEADER + LINE).encode())
    for url in [str(elsewhere), elsewhere.as_uri(), "local:elsewhere", SOURCE + "/../elsewhere"]:
        with pytest.raises(ValueError):
            asyncio.run(radar.fetch_snapshot(url))
    with pytest.raises(ValueError):
        read()
    try:
        path.symlink_to(elsewhere)
    except OSError:
        pytest.skip("Creating symlinks is not available")
    with pytest.raises(ValueError):
        read()
    path.unlink()
    path.parent.rmdir()
    outside = path.parent.parent / "out"
    outside.mkdir()
    elsewhere.rename(outside / path.name)
    path.parent.symlink_to(outside, target_is_directory=True)
    with pytest.raises(ValueError):
        read()


def current_file():
    now = datetime.now(UTC).replace(microsecond=0)
    return (HEADER + f"a,s1,測試門市,25.1755,121.45,豆腐,15,{(now + timedelta(hours=1)).isoformat()},"
            f"{now.isoformat()}\n").encode()


def test_failed_read_preserves_cache_and_recovers(path, sessions, monkeypatch):
    path.write_bytes(current_file())
    original = radar.fetch_snapshot

    async def run():
        polls = 0
        complete = asyncio.Event()

        async def feed(url):
            nonlocal polls
            polls += 1
            with sessions() as db:
                ids = [row["id"] for row in radar.nearby(db, SOURCE, "live", *radar.CAMPUS)["offers"]]
            if polls == 2:
                assert ids == ["a"]
                path.write_bytes(b"broken")
            if polls == 3:
                assert ids == ["a"]
                path.unlink()
            if polls == 4:
                assert ids == ["a"]
                path.write_bytes(current_file().replace(b"a,s1", b"b,s1"))
            if polls == 5:
                assert ids == ["b"]
                complete.set()
                await asyncio.Event().wait()
            return await original(url)

        monkeypatch.setattr(radar, "fetch_snapshot", feed)
        monkeypatch.setattr(radar, "POLL_SECONDS", 0)
        worker = asyncio.create_task(radar.sync_loop(sessions, SOURCE))
        try:
            await asyncio.wait_for(complete.wait(), 5)
        finally:
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker

    asyncio.run(run())


def test_app_reports_team_source_and_keeps_demo_separate(path, tmp_path, monkeypatch):
    async def idle(*_):
        await asyncio.Event().wait()

    monkeypatch.setattr(radar, "sync_loop", idle)
    monkeypatch.setenv("OFFERS_FEED_URL", SOURCE)
    path.write_bytes(current_file())
    with TestClient(create_app(f"sqlite:///{tmp_path / 'api.db'}")) as c:
        radar.replace_snapshot(c.app.state.sessions, radar.feed_key(SOURCE), read(), datetime.now(UTC))
        result = c.get("/api/offers?mode=live&lat=25.1755&lng=121.45").json()
        assert "團隊實地觀察" in result["source"] and "非店家官方即時庫存" in result["source"]
        assert [r["id"] for r in result["offers"]] == ["a"]
        assert result["offers"][0]["observedAt"]
        demo = c.get("/api/offers?mode=demo").json()
        assert "示範" in demo["source"] and all(r["id"] != "a" for r in demo["offers"])
