"""The map and the recipe endpoint always use the same radius and freshness checks."""

import asyncio
import csv
import hashlib
import io
import json
import logging
import os
import re
import stat
from datetime import UTC, datetime, timedelta
from functools import cache
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
from typing import Literal

import httpx
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import delete, or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from .database import DiscountOffer, Store, Visit

Mode = Literal["demo", "live"]
CAMPUS = (25.1755, 121.4500)
RADIUS_M = 500
# A hundred nanometres covers coordinate storage and trigonometry error only.
# Never compare the rounded integer distance shown in the list.
DISTANCE_EPSILON_M = 1e-7
MAX_AGE = timedelta(minutes=10)
POLL_SECONDS = 180
MAX_BYTES = 2_000_000
MAX_OFFERS = 5000
MAX_OBSERVED_QUANTITY = 99999
OBSERVATION_URL = "local:observations"
OBSERVATION_DIR = Path(__file__).resolve().parent / "data"
CSV_HEADER = ("id", "storeId", "store", "lat", "lng", "name", "price", "validUntil", "observedAt")
COUNTED_HEADER = (*CSV_HEADER, "observedQuantity")
COORDINATE = re.compile(r"[+-]?[0-9]{1,3}(?:\.[0-9]+)?")
TIMESTAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}"
    r"(?:\.[0-9]{1,6})?(?:Z|[+-][0-9]{2}:[0-9]{2})"
)
log = logging.getLogger(__name__)


@cache
def _campus_directory() -> dict[str, dict]:
    # Load the same public doorplate points as the browser. A new observation
    # only needs the store ID, never the user's location or arbitrary coordinates.
    path = Path(__file__).resolve().parents[1] / "frontend" / "src" / "campusStores.json"
    return {row["id"]: row for row in json.loads(path.read_text(encoding="utf-8"))}


def campus_store(store_id: str) -> tuple[str, float, float] | None:
    row = _campus_directory().get(store_id)
    if row is not None:
        return row["store"], row["lat"], row["lng"]
    return None


class FeedOffer(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    id: str = Field(min_length=1, max_length=96)
    storeId: str = Field(min_length=1, max_length=96)
    store: str = Field(min_length=1, max_length=100)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    name: str = Field(min_length=1, max_length=100)
    price: int = Field(ge=0, le=10_000_000, strict=True)
    validUntil: AwareDatetime
    observedAt: AwareDatetime | None = None
    observedQuantity: int | None = Field(default=None, ge=1, le=MAX_OBSERVED_QUANTITY, strict=True)


class Snapshot(BaseModel):
    observedAt: AwareDatetime | None = None
    offers: list[FeedOffer] = Field(max_length=MAX_OFFERS)

    @model_validator(mode="after")
    def consistent_ids(self):
        stores = {}
        ids = set()
        for row in self.offers:
            if row.observedQuantity is not None and not (row.observedAt or self.observedAt):
                raise ValueError("有觀察數量時必須提供觀察時間")
            location = (row.store, row.lat, row.lng)
            if row.id in ids or stores.setdefault(row.storeId, location) != location:
                raise ValueError("重複品項或門市資料不一致")
            ids.add(row.id)
        return self


def feed_key(url: str) -> str:
    return hashlib.sha256(url.encode()).hexdigest()


def _observation_bytes() -> bytes:
    """Only the fixed file in the local data directory or its read-only Docker mount."""
    path = OBSERVATION_DIR / "observations.csv"
    if os.name == "posix":
        # Pin the directory and disallow symlinks at both levels. Never wait on a FIFO.
        directory = os.open(OBSERVATION_DIR, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            data = os.fdopen(os.open(path.name, flags, dir_fd=directory), "rb")
        finally:
            os.close(directory)
    else:
        if path.resolve(strict=True) != path or not path.is_file():
            raise ValueError("請提供固定位置的觀察檔")
        data = path.open("rb")
    with data:
        if not stat.S_ISREG(os.fstat(data.fileno()).st_mode):
            raise ValueError("請提供一般 CSV 檔案")
        buf = data.read(MAX_BYTES + 1)
    if len(buf) > MAX_BYTES:
        raise ValueError("來源資料過大")
    return buf


def _read_observations() -> Snapshot:
    try:
        text = _observation_bytes().decode("utf-8-sig")
        rows = csv.reader(io.StringIO(text, newline=""), strict=True)
        header = tuple(next(rows, ()))
        if header not in (CSV_HEADER, COUNTED_HEADER):
            raise ValueError("觀察檔表頭不符")
        offers = []
        now = datetime.now(UTC)
        for fields in rows:
            if len(offers) >= MAX_OFFERS:
                raise ValueError("觀察品項過多")
            if len(fields) != len(header) or any(
                not value.strip() or any(char in value for char in "\0\r\n") for value in fields
            ):
                raise ValueError("觀察檔欄位不符")
            row = dict(zip(header, fields, strict=True))
            if not all(COORDINATE.fullmatch(row[key]) for key in ("lat", "lng")):
                raise ValueError("請提供十進位座標")
            if not re.fullmatch(r"[0-9]{1,8}", row["price"]):
                raise ValueError("請提供整數售價")
            if "observedQuantity" in row:
                if not re.fullmatch(r"[0-9]{1,5}", row["observedQuantity"]):
                    raise ValueError("請提供當時看到的件數")
                row["observedQuantity"] = int(row["observedQuantity"])
            # Reject numeric epochs and naive datetimes even if a parser could infer UTC.
            if not all(TIMESTAMP.fullmatch(row[key]) for key in ("validUntil", "observedAt")):
                raise ValueError("觀察時間與販售期限須包含時區")
            offer = FeedOffer.model_validate({**row, "price": int(row["price"])})
            if not offer.observedAt:
                raise ValueError("缺少觀察時間")
            observed = offer.observedAt.astimezone(UTC)
            expiry = offer.validUntil.astimezone(UTC)
            if observed.year < 1000 or observed > now or expiry <= observed:
                raise ValueError("請核對觀察時間與販售期限")
            offers.append(offer)
        return Snapshot(offers=offers)
    except (OSError, csv.Error, OverflowError) as exc:
        raise ValueError("觀察檔讀取失敗") from exc


async def fetch_snapshot(url: str) -> Snapshot:
    if url == OBSERVATION_URL:
        return await asyncio.to_thread(_read_observations)
    if not url.lower().startswith(("https://", "http://")):
        raise ValueError("無效的即期品來源")
    async with httpx.AsyncClient(timeout=6) as client:
        async with client.stream("GET", url, headers={"Accept": "application/json"}) as res:
            res.raise_for_status()
            buf = bytearray()
            async for chunk in res.aiter_bytes():
                if len(buf) + len(chunk) > MAX_BYTES:
                    raise ValueError("來源資料過大")
                buf.extend(chunk)
    return Snapshot.model_validate_json(bytes(buf))


def replace_snapshot(sessions: sessionmaker, key: str, snapshot: Snapshot, now: datetime):
    """Replace the complete feed atomically, including removal of sold-out items."""
    stores = {}
    products = []
    for row in snapshot.offers:
        if row.storeId not in stores:
            stores[row.storeId] = Store(id=row.storeId, name=row.store, lat=row.lat, lng=row.lng)
        # A new download need not be a new observation. A stale batch timestamp
        # also limits every row, even if a row reports a newer timestamp.
        observed = min((t for t in (row.observedAt, snapshot.observedAt) if t), default=None)
        products.append(DiscountOffer(
            id=row.id, store_id=row.storeId, name=row.name, price=row.price,
            valid_until=row.validUntil.astimezone(UTC).replace(tzinfo=None),
            observed_at=observed.astimezone(UTC).replace(tzinfo=None) if observed else None,
            observed_quantity=row.observedQuantity,
            fetched_at=now.astimezone(UTC).replace(tzinfo=None), feed_key=key,
        ))
    with sessions.begin() as db:
        db.execute(delete(DiscountOffer))
        db.execute(delete(Store))
        db.add_all(stores.values())
        db.flush()
        db.add_all(products)


async def sync_loop(sessions: sessionmaker, url: str):
    key = feed_key(url)
    while True:
        try:
            data = await asyncio.wait_for(fetch_snapshot(url), timeout=15)
            await asyncio.to_thread(replace_snapshot, sessions, key, data, datetime.now(UTC))
        except (httpx.HTTPError, httpx.InvalidURL, ValueError, TimeoutError, SQLAlchemyError) as exc:
            # Log only the type. The URL, body or SQL parameters can contain private data.
            log.warning("即期品同步失敗，保留前次快取 (%s)", type(exc).__name__)
        await asyncio.sleep(POLL_SECONDS)


def distance_m(lat: float, lng: float, x: float, y: float) -> float:
    a = sin(radians(x - lat) / 2) ** 2
    a += cos(radians(lat)) * cos(radians(x)) * sin(radians(y - lng) / 2) ** 2
    return 12_742_000 * asin(sqrt(min(1, a)))


def demo_data(now: datetime):
    # This separate fixture cannot be returned by a live query, even after sync failure.
    rows = (
        ("demo-mushroom", "示範門市・學園店", 25.1750, 121.4510, "蘑菇", 15, 65, 2),
        ("demo-bokchoy", "示範門市・學園店", 25.1750, 121.4510, "青江菜", 18, 80, 3),
        ("demo-chicken", "示範門市・書香店", 25.1770, 121.4481, "雞胸肉", 39, 115, 1),
        ("demo-tofu", "示範門市・日光店", 25.1727, 121.4487, "豆腐", 12, 95, 4),
    )
    # Stable simulated timestamps within each 5-minute demo slot.
    slot = now.replace(minute=now.minute // 5 * 5, second=0, microsecond=0)
    for id_, store, lat, lng, name, price, minutes, count in rows:
        yield id_, store, lat, lng, name, price, slot + timedelta(minutes=minutes), count, slot, slot


def cached_data(db: Session, url: str, now: datetime):
    current = now.astimezone(UTC).replace(tzinfo=None)
    stmt = select(DiscountOffer, Store).join(Store).where(
        DiscountOffer.feed_key == feed_key(url),
        DiscountOffer.fetched_at.between(current - MAX_AGE, current),
        or_(
            DiscountOffer.observed_at.is_(None),
            DiscountOffer.observed_at.between(current - MAX_AGE, DiscountOffer.fetched_at),
        ),
        DiscountOffer.valid_until > current,
    )
    for item, store in db.execute(stmt):
        observed = item.observed_at.replace(tzinfo=UTC) if item.observed_at else None
        yield (item.id, store.name, float(store.lat), float(store.lng), item.name, item.price,
               item.valid_until.replace(tzinfo=UTC), item.observed_quantity, observed,
               item.fetched_at.replace(tzinfo=UTC))


def discard_old_visits(sessions: sessionmaker):
    now = datetime.now(UTC).replace(tzinfo=None)
    with sessions.begin() as db:
        db.execute(delete(Visit).where(or_(Visit.observed_at < now - MAX_AGE, Visit.valid_until <= now)))


async def cleanup_loop(sessions: sessionmaker):
    while True:
        try:
            await asyncio.to_thread(discard_old_visits, sessions)
        except SQLAlchemyError:
            log.warning("暫時無法清理已失效的個人紀錄")
        await asyncio.sleep(60)


def nearby(db: Session, url: str, mode: Mode, lat: float | None, lng: float | None,
           key: str | None = None) -> dict:
    now = datetime.now(UTC)
    if mode == "demo":
        lat, lng = CAMPUS
        rows = demo_data(now)
        source = "淡江校園示範資料，門市與商品均為虛構"
    elif lat is None or lng is None:
        raise ValueError("請先開啟定位，再搜尋附近即期品。")
    elif not url:
        rows = ()
        source = "尚未設定即期品來源"
    else:
        rows = cached_data(db, url, now)
        source = ("團隊實地觀察，非店家官方即時庫存" if url == OBSERVATION_URL
                  else "即期品來源同步資料")

    offers = []
    for id_, store, x, y, name, price, expiry, count, observed, fetched in rows:
        distance = distance_m(lat, lng, x, y)
        if distance <= RADIUS_M + DISTANCE_EPSILON_M:
            offer = dict(
                id=id_, store=store, lat=x, lng=y, name=name, price=price,
                distance=round(distance), validUntil=expiry.isoformat(), fetchedAt=fetched.isoformat(),
            )
            if observed:
                offer["observedAt"] = observed.isoformat()
                if count is not None:
                    offer["observedQuantity"] = count
            offers.append(offer)
    if key and mode == "live":
        current = now.replace(tzinfo=None)
        active = select(Visit).where(
            Visit.pantry_key == key,
            Visit.observed_at.between(current - MAX_AGE, current),
            Visit.valid_until > current,
        )
        for row in db.scalars(active):
            x, y = float(row.lat), float(row.lng)
            distance = distance_m(lat, lng, x, y)
            if distance <= RADIUS_M + DISTANCE_EPSILON_M:
                observed = row.observed_at.replace(tzinfo=UTC).isoformat()
                offers.append(dict(
                    id=row.id, store=row.store, lat=x, lng=y, name=row.name, price=row.price,
                    distance=round(distance), validUntil=row.valid_until.replace(tzinfo=UTC).isoformat(),
                    fetchedAt=observed, observedAt=observed, observedQuantity=row.observed_quantity,
                    personal=True,
                ))
        if offers and all(o.get("personal") for o in offers):
            source = "我的現場紀錄，只有自己看得見。"
    offers.sort(key=lambda o: (o["distance"], o["validUntil"], o["id"]))
    return {"offers": offers, "source": source}
