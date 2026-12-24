"""SQLAlchemy tables shared by local SQLite and the MySQL deployment."""

from datetime import date, datetime
from decimal import Decimal
import os
from pathlib import Path

from sqlalchemy import (
    CheckConstraint, DateTime, ForeignKey, Numeric, String, create_engine, event, inspect
)
from sqlalchemy.engine import Engine, URL, make_url
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.pool import QueuePool


class Base(DeclarativeBase):
    pass


# Preserve case-sensitive IDs and the full set of Chinese characters on MySQL.
TABLE = {"mysql_engine": "InnoDB", "mysql_charset": "utf8mb4", "mysql_collate": "utf8mb4_bin"}


class Pantry(Base):
    __tablename__ = "pantries"
    __table_args__ = TABLE
    key: Mapped[str] = mapped_column(String(64), primary_key=True)


class InventoryItem(Base):
    __tablename__ = "inventory_items"
    __table_args__ = (CheckConstraint("quantity > 0"), {**TABLE, "sqlite_autoincrement": True})
    id: Mapped[int] = mapped_column(primary_key=True)
    pantry_key: Mapped[str] = mapped_column(ForeignKey("pantries.key"), index=True)
    name: Mapped[str] = mapped_column(String(60))
    quantity: Mapped[Decimal] = mapped_column(Numeric(10, 3))
    unit: Mapped[str] = mapped_column(String(16))
    expiry: Mapped[date | None]


class ConsumptionReceipt(Base):
    """A committed deduction is unique to a pantry (including its mode)."""
    __tablename__ = "consumption_receipts"
    __table_args__ = TABLE
    pantry_key: Mapped[str] = mapped_column(ForeignKey("pantries.key"), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    payload_hash: Mapped[str] = mapped_column(String(64))


class Store(Base):
    __tablename__ = "stores"
    __table_args__ = TABLE
    id: Mapped[str] = mapped_column(String(96), primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    lat: Mapped[float] = mapped_column(Numeric(16, 13, asdecimal=False))
    lng: Mapped[float] = mapped_column(Numeric(16, 13, asdecimal=False))


class DiscountOffer(Base):
    __tablename__ = "discount_offers"
    __table_args__ = TABLE
    id: Mapped[str] = mapped_column(String(96), primary_key=True)
    store_id: Mapped[str] = mapped_column(ForeignKey("stores.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    price: Mapped[int]
    # UTC without offset for compatibility with MySQL DATETIME.
    valid_until: Mapped[datetime] = mapped_column(DateTime)
    fetched_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    observed_at: Mapped[datetime | None] = mapped_column(DateTime)
    observed_quantity: Mapped[int | None]
    feed_key: Mapped[str] = mapped_column(String(64))


class Visit(Base):
    """Private short-lived store observations, separate from the shared feed."""
    __tablename__ = "private_offers"
    __table_args__ = TABLE
    id: Mapped[str] = mapped_column(String(48), primary_key=True)
    pantry_key: Mapped[str] = mapped_column(String(64), index=True)
    store: Mapped[str] = mapped_column(String(100))
    lat: Mapped[float] = mapped_column(Numeric(16, 13, asdecimal=False))
    lng: Mapped[float] = mapped_column(Numeric(16, 13, asdecimal=False))
    name: Mapped[str] = mapped_column(String(100))
    price: Mapped[int]
    observed_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    observed_quantity: Mapped[int | None]
    valid_until: Mapped[datetime] = mapped_column(DateTime)


def resolve_database_url(url: str | URL | None = None) -> str | URL | None:
    """Resolve explicit URL, DATABASE_URL, or department DB_* env vars."""
    if url:
        return url
    explicit = os.getenv("DATABASE_URL", "").strip()
    if explicit:
        return explicit
    host = os.getenv("DB_HOST", "").strip()
    user = os.getenv("DB_USER", "").strip()
    name = os.getenv("DB_NAME", "").strip()
    password = os.getenv("DB_PASSWORD")
    port_raw = os.getenv("DB_PORT", "").strip()
    if not any((host, user, name, password, port_raw)):
        return None
    missing = [k for k, v in (("DB_HOST", host), ("DB_USER", user), ("DB_NAME", name)) if not v]
    if missing:
        raise ValueError(f"資料庫環境變數不完整，缺少：{', '.join(missing)}")
    port = int(port_raw) if port_raw else 3306
    return URL.create(
        "mysql+pymysql",
        username=user,
        password=password or "",
        host=host,
        port=port,
        database=name,
        query={"charset": "utf8mb4"},
    )


def open_database(url: str | URL | None) -> Engine:
    resolved = resolve_database_url(url)
    if not resolved:
        folder = Path(__file__).parent / "data"
        folder.mkdir(exist_ok=True)
        resolved = f"sqlite:///{folder / 'fridge.db'}"
    config = make_url(resolved)
    options = {}
    if config.get_backend_name() == "sqlite":
        options["connect_args"] = {"check_same_thread": False, "timeout": 10}
        if config.database in (None, "", ":memory:"):
            # A memory database needs a single persistent connection. Lend it
            # exclusively so concurrent requests cannot share a transaction.
            options.update(poolclass=QueuePool, pool_size=1, max_overflow=0)
    else:
        options.update(pool_pre_ping=True, pool_recycle=1800)
    engine = create_engine(config, **options)

    if config.get_backend_name() == "sqlite":
        @event.listens_for(engine, "connect")
        def enable_foreign_keys(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    # Older local databases already contain the offer cache. create_all only
    # creates missing tables, so upgrade that cache without resetting pantries.
    with engine.begin() as db:
        # Widen just the two known legacy coordinate columns. Seven places
        # shift a point several millimetres before the radius test on MySQL.
        if engine.dialect.name == "mysql":
            for table in ("stores", "private_offers"):
                types = {col["name"]: col["type"] for col in inspect(db).get_columns(table)}
                if all((types[col].precision, types[col].scale) == (10, 7) for col in ("lat", "lng")):
                    db.exec_driver_sql(
                        f"ALTER TABLE {table} MODIFY lat DECIMAL(16,13) NOT NULL, "
                        "MODIFY lng DECIMAL(16,13) NOT NULL"
                    )
        columns = {c["name"] for c in inspect(db).get_columns("discount_offers")}
        if "observed_at" not in columns:
            db.exec_driver_sql("ALTER TABLE discount_offers ADD COLUMN observed_at DATETIME NULL")
        # Older versions didn't count items. Keep those counts unknown.
        for table in ("private_offers", "discount_offers"):
            if "observed_quantity" not in {col["name"] for col in inspect(db).get_columns(table)}:
                db.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN observed_quantity INTEGER NULL")
    return engine
