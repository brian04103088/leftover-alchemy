"""HTTP interface for the anonymous fridge, nearby offers and kitchen services."""

import asyncio
import base64
import binascii
import hashlib
import io
import os
import re
import secrets
from contextlib import asynccontextmanager, suppress
from datetime import UTC, date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from PIL import Image, ImageOps
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from . import radar
from .diet import Avoid, allowed
from .consumption import ConsumptionInput, consume
from .database import InventoryItem, Pantry, Visit, open_database

TAIPEI = timezone(timedelta(hours=8))
MAX_IMAGE = 6 * 1024 * 1024


class ItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=60)
    quantity: Decimal = Field(gt=0, max_digits=10, decimal_places=3)
    unit: str = Field(min_length=1, max_length=16)
    expiry: date | None = None

    @field_validator("expiry", mode="before")
    @classmethod
    def validate_expiry(cls, value):
        if value is not None and not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", str(value)):
            raise ValueError("效期請使用 YYYY-MM-DD 格式。")
        return value

    @field_validator("expiry")
    @classmethod
    def supported_date(cls, value):
        if value and value.year < 1000:
            raise ValueError("效期年份無效。")
        return value


class Batch(BaseModel):
    items: list[ItemInput] = Field(min_length=1, max_length=50)


class RecipeInput(BaseModel):
    mode: radar.Mode
    center: Literal["campus"] | None = None
    avoid: list[Avoid] = Field(default_factory=list, max_length=4)
    preference: Literal["auto", "quick", "soup", "light", "protein"] = "auto"
    variant: int = Field(default=0, ge=0, le=1_000_000, strict=True)
    previousStyle: str | None = Field(default=None, min_length=1, max_length=64)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    itemIds: list[Annotated[int, Field(strict=True, ge=1, le=2_147_483_647)]] = Field(
        min_length=1, max_length=50
    )
    offerIds: list[Annotated[str, Field(min_length=1, max_length=96)]] = Field(
        default_factory=list, max_length=50
    )
    servings: int = Field(ge=1, le=4, strict=True)

    @model_validator(mode="after")
    def unique_ids(self):
        if len(set(self.itemIds)) != len(self.itemIds) or len(set(self.offerIds)) != len(self.offerIds):
            raise ValueError("請勿重複選取食材。")
        return self


class VisitFields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=100)
    price: int = Field(ge=0, le=10_000_000, strict=True)
    validUntil: AwareDatetime

    @field_validator("validUntil", "observedAt", mode="before", check_fields=False)
    @classmethod
    def check_timestamp(cls, value):
        if (not isinstance(value, str) or not radar.TIMESTAMP.fullmatch(value)
                or not 1000 <= int(value[:4]) <= 9998):
            raise ValueError("請填寫含時區的 ISO 時間。")
        return value


class VisitInput(VisitFields):
    storeId: str = Field(min_length=1, max_length=96)
    observedAt: AwareDatetime
    observedQuantity: int = Field(ge=1, le=radar.MAX_OBSERVED_QUANTITY, strict=True)


class LegacyVisitInput(VisitFields):
    """V4 browsers supplied store coordinates and a relative observation time."""
    store: str = Field(min_length=1, max_length=100)
    lat: float = Field(ge=-90, le=90, strict=True)
    lng: float = Field(ge=-180, le=180, strict=True)
    minutesAgo: int = Field(ge=0, le=9, strict=True)
    observedQuantity: int | None = Field(default=None, ge=1, le=radar.MAX_OBSERVED_QUANTITY, strict=True)


class ScanInput(BaseModel):
    image: str = Field(min_length=1)


def make_jpeg(value: str) -> bytes:
    """Bound pixel count before decoding, orient and remove metadata before inference."""
    if len(value) > (MAX_IMAGE * 4 // 3):
        raise HTTPException(413, "照片過大，請選擇 6 MiB 以內的 JPEG。")
    try:
        raw = base64.b64decode(value, validate=True)
        with Image.open(io.BytesIO(raw), formats=("JPEG",)) as photo:
            if photo.width * photo.height > 24_000_000:
                raise HTTPException(413, "照片解析度過高，請先縮小照片。")
            photo.thumbnail((1600, 1600))
            clean = ImageOps.exif_transpose(photo).convert("RGB")
            buf = io.BytesIO()
            clean.save(buf, "JPEG", quality=90)
            return buf.getvalue()
    except (binascii.Error, OSError, ValueError, Image.DecompressionBombError, SyntaxError):
        raise HTTPException(422, "無法讀取照片，請重新選擇 JPEG 檔。") from None


def provider() -> str:
    setting = os.getenv("KITCHEN_AI", "").strip().lower()
    return setting if setting in ("gemini", "ollama") else "local"


def pantry_key(request: Request, response: Response) -> str:
    name = "pantry_demo" if request.headers.get("X-Pantry-Mode") == "demo" else "pantry"
    token = request.cookies.get(name, "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        token = secrets.token_urlsafe(32)
        secure = request.url.scheme == "https" or os.getenv("COOKIE_SECURE") == "1"
        response.set_cookie(name, token, max_age=365 * 86400, httponly=True, secure=secure,
                            samesite="lax", path="/api")
    # Even a copied token in the other cookie cannot switch pantry modes.
    return hashlib.sha256(f"{name}:{token}".encode()).hexdigest()


Key = Annotated[str, Depends(pantry_key)]


def item_data(row: InventoryItem) -> dict:
    return dict(id=row.id, name=row.name, quantity=float(row.quantity), unit=row.unit,
                expiry=row.expiry.isoformat() if row.expiry else None)


def owned_item(db: Session, key: str, item_id: int) -> InventoryItem:
    row = None
    if 0 < item_id <= 2_147_483_647:
        row = db.scalar(select(InventoryItem).filter_by(id=item_id, pantry_key=key))
    if row is None:
        raise HTTPException(404, "找不到這項冰箱食材。")
    return row


def insert_items(db: Session, key: str, inputs: list[ItemInput]) -> list[dict]:
    # First confirmed entry creates the pantry. Concurrent first inserts are idempotent.
    if db.get_bind().dialect.name == "sqlite":
        from sqlalchemy.dialects.sqlite import insert
        db.execute(insert(Pantry).values(key=key).on_conflict_do_nothing())
    else:
        from sqlalchemy.dialects.mysql import insert
        db.execute(insert(Pantry).values(key=key).on_duplicate_key_update(key=key))
    rows = [InventoryItem(pantry_key=key, **entry.model_dump()) for entry in inputs]
    db.add_all(rows)
    db.flush()
    return [item_data(row) for row in rows]


def create_app(database_url: str | None = None) -> FastAPI:
    if database_url is None:
        try:
            from dotenv import load_dotenv
        except ImportError:
            pass
        else:
            load_dotenv(override=False)
    feed = os.getenv("OFFERS_FEED_URL", "").strip()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        engine = open_database(database_url)
        app.state.sessions = sessionmaker(engine)
        workers = [asyncio.create_task(radar.cleanup_loop(app.state.sessions))]
        if feed:
            workers.append(asyncio.create_task(radar.sync_loop(app.state.sessions, feed)))
        try:
            yield
        finally:
            for worker in workers:
                worker.cancel()
                with suppress(asyncio.CancelledError):
                    await worker
            engine.dispose()

    app = FastAPI(title="剩食鍊金術", lifespan=lifespan)

    @app.middleware("http")
    async def private_responses(request: Request, call_next):
        result = await call_next(request)
        result.headers["Cache-Control"] = "no-store"
        return result

    @app.exception_handler(RequestValidationError)
    async def invalid_input(request: Request, exc: RequestValidationError):
        message = "輸入資料格式有誤，請檢查後重試。"
        path = request.url.path
        if path.startswith("/api/items"):
            message = "請填寫食材名稱、單位及大於零的數量（最多三位小數），效期請使用有效日期。"
        elif path == "/api/consume":
            message = "請核對料理確認碼、食材及用量。每項限填一次，用量須大於零且最多三位小數。"
        elif path == "/api/recipe":
            message = "請選擇至少一項冰箱食材及 1 至 4 人份，且不要重複選取。"
        elif path == "/api/offers":
            message = "請確認雷達模式及經緯度。"
        elif path == "/api/visits":
            message = "請檢查門市、品項、整數價格、觀察件數、看到的時間與販售期限。"
        elif path == "/api/scan":
            message = "請提供 JPEG 照片。"
        return JSONResponse({"detail": message}, status_code=422)

    @app.exception_handler(SQLAlchemyError)
    async def storage_error(request: Request, exc: SQLAlchemyError):
        return JSONResponse({"detail": "資料庫暫時無法使用，請稍後重試。"}, status_code=503)

    @app.get("/api/health")
    def health():
        with app.state.sessions() as db:
            db.execute(text("SELECT 1"))
        selected = provider()
        if selected == "local":
            from .vision import available
            ready = available()
        else:
            ready = True
        return {"status": "ok", "vision": ready, "provider": selected,
                "planner": "qwen" if os.getenv("KITCHEN_AI") == "qwen" else selected}

    @app.get("/api/items")
    def inventory(key: Key):
        with app.state.sessions() as db:
            stmt = select(InventoryItem).filter_by(pantry_key=key).order_by(InventoryItem.id)
            return [item_data(row) for row in db.scalars(stmt)]

    @app.post("/api/items", status_code=201)
    def create_item(body: ItemInput, key: Key):
        with app.state.sessions.begin() as db:
            return insert_items(db, key, [body])[0]

    @app.post("/api/items/batch", status_code=201)
    def create_batch(body: Batch, key: Key):
        with app.state.sessions.begin() as db:
            return insert_items(db, key, body.items)

    @app.post("/api/consume")
    def confirm_usage(body: ConsumptionInput, request: Request, key: Key):
        if request.headers.get("X-Pantry-Mode") != body.mode:
            raise HTTPException(422, "使用模式不符，請回到原本的冰箱確認用量。")
        with app.state.sessions.begin() as db:
            replayed = consume(db, key, body)
            stmt = select(InventoryItem).filter_by(pantry_key=key).order_by(InventoryItem.id)
            return {"replayed": replayed, "items": [item_data(row) for row in db.scalars(stmt)]}

    @app.put("/api/items/{item_id}")
    def edit_item(item_id: int, body: ItemInput, key: Key):
        with app.state.sessions.begin() as db:
            row = owned_item(db, key, item_id)
            for name, value in body.model_dump().items():
                setattr(row, name, value)
            return item_data(row)

    @app.delete("/api/items/{item_id}", status_code=204)
    def delete_item(item_id: int, key: Key):
        with app.state.sessions.begin() as db:
            db.delete(owned_item(db, key, item_id))
        return Response(status_code=204)

    @app.post("/api/visits", status_code=201)
    def observe(body: VisitInput | LegacyVisitInput, request: Request, key: Key):
        if request.headers.get("X-Pantry-Mode") != "live":
            raise HTTPException(422, "請在個人模式記錄現場商品。")
        now = datetime.now(UTC).replace(tzinfo=None)
        expires = body.validUntil.astimezone(UTC).replace(tzinfo=None, microsecond=0)
        if expires <= now:
            raise HTTPException(422, "這項商品的販售時間已結束。")
        if isinstance(body, VisitInput):
            store_point = radar.campus_store(body.storeId)
            if store_point is None:
                raise HTTPException(422, "找不到這家門市，請重新選擇。")
            store, lat, lng = store_point
            observed = body.observedAt.astimezone(UTC).replace(tzinfo=None)
            if observed > now or observed.replace(microsecond=0) < now - radar.MAX_AGE:
                raise HTTPException(422, "請確認看到商品的時間，僅能記錄過去 10 分鐘內的觀察。")
        else:
            store, lat, lng = body.store, body.lat, body.lng
            observed = now - timedelta(minutes=body.minutesAgo)
        visit_id = "visit-" + secrets.token_hex(16)
        with app.state.sessions.begin() as db:
            count = db.scalar(select(func.count()).select_from(Visit).where(
                Visit.pantry_key == key, Visit.observed_at >= now - radar.MAX_AGE, Visit.valid_until > now
            ))
            if count >= 50:
                raise HTTPException(429, "現場紀錄已達 50 筆，請先移除不需要的品項。")
            db.add(Visit(id=visit_id, pantry_key=key, store=store, name=body.name,
                         lat=lat, lng=lng, price=body.price, observed_quantity=body.observedQuantity,
                         observed_at=observed.replace(microsecond=0),
                         valid_until=expires))
        return {"id": visit_id}

    @app.delete("/api/visits/{visit_id}", status_code=204)
    def forget(visit_id: str, key: Key):
        with app.state.sessions.begin() as db:
            result = db.execute(delete(Visit).where(Visit.pantry_key == key, Visit.id == visit_id))
            if not result.rowcount:
                raise HTTPException(404, "這項紀錄已不在清單中。")
        return Response(status_code=204)

    @app.get("/api/offers")
    def offers(request: Request, mode: radar.Mode, center: Literal["campus"] | None = None,
               lat: float | None = Query(None, ge=-90, le=90),
               lng: float | None = Query(None, ge=-180, le=180)):
        if center == "campus":
            lat, lng = radar.CAMPUS
        with app.state.sessions() as db:
            try:
                # Reading offers must not issue a second cookie while the pantry is opening.
                key = pantry_key(request, Response()) if mode == "live" else None
                return radar.nearby(db, feed, mode, lat, lng, key)
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from None

    @app.post("/api/recipe")
    def recipe(body: RecipeInput, key: Key):
        from .kitchen import generate_recipe

        with app.state.sessions() as db:
            stmt = select(InventoryItem).where(
                InventoryItem.pantry_key == key, InventoryItem.id.in_(body.itemIds)
            )
            grouped = {row.id: row for row in db.scalars(stmt)}
            if len(grouped) != len(body.itemIds):
                raise HTTPException(404, "所選食材已變更，請重新確認冰箱。")
            today = datetime.now(TAIPEI).date()
            if any(row.expiry and row.expiry < today for row in grouped.values()):
                raise HTTPException(422, "所選食材已過期，請改選其他食材。")
            items = [item_data(grouped[i]) for i in body.itemIds]
            selected = []
            if body.offerIds:
                try:
                    point = radar.CAMPUS if body.center == "campus" else (body.lat, body.lng)
                    result = radar.nearby(db, feed, body.mode, *point, key)
                except ValueError as exc:
                    raise HTTPException(422, str(exc)) from None
                valid = {r["id"]: r for r in result["offers"]}
                if not all(i in valid for i in body.offerIds):
                    raise HTTPException(409, "附近品項已變更或失效，請重新選擇。")
                selected = [valid[i] for i in body.offerIds]

        if not all(allowed(row["name"], body.avoid) for row in items + selected):
            raise HTTPException(422, "食材不符合飲食條件或成分未確認，請重新選擇。")
        # Release the database connection before potentially slow model calls.
        try:
            options = {} if body.preference == "auto" else {"preference": body.preference}
            if body.variant:
                options.update(variant=body.variant, previous_style=body.previousStyle)
            return generate_recipe(items, selected, body.servings, **options)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        except RuntimeError:
            raise HTTPException(503, "暫時無法產生食譜，請稍後重試。") from None

    @app.post("/api/scan")
    def scan(body: ScanInput):
        data = make_jpeg(body.image)
        if provider() == "local":
            from .vision import predict as recognize_photo
        else:
            from .kitchen import recognize_photo
        try:
            return {"items": recognize_photo(data)}
        except RuntimeError:
            raise HTTPException(503, "目前無法辨識照片，請改用手動登錄或稍後重試。") from None

    return app


app = create_app()
