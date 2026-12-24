"""Explicit, all-or-none inventory changes after cooking."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import json
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import ConsumptionReceipt, InventoryItem, Pantry

Amount = Annotated[Decimal, Field(gt=0, max_digits=10, decimal_places=3, allow_inf_nan=False)]


class UseLine(BaseModel):
    """The original item snapshot plus the amount explicitly confirmed."""
    model_config = ConfigDict(extra="forbid")
    id: int = Field(ge=1, le=2_147_483_647, strict=True)
    name: str = Field(min_length=1, max_length=60)
    quantity: Amount
    unit: str = Field(min_length=1, max_length=16)
    expiry: date | None
    used: Amount

    @field_validator("quantity", "used", mode="before")
    @classmethod
    def numeric_amount(cls, value):
        if type(value) not in (int, float, Decimal):
            raise ValueError("用量須為數字。")
        return value

    @field_validator("expiry", mode="before")
    @classmethod
    def calendar_date(cls, value):
        if value is not None and (not isinstance(value, str) or len(value) != 10
                                  or value[4] != "-" or value[7] != "-"):
            raise ValueError("效期請使用 YYYY-MM-DD 日期。")
        return value


class ConsumptionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["demo", "live"]
    requestId: UUID
    items: list[UseLine] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def unique_ids(self):
        if len({item.id for item in self.items}) != len(self.items):
            raise ValueError("同一筆冰箱食材只能填寫一次。")
        return self

    def fingerprint(self) -> str:
        # Compare semantic values, including the snapshot. Reordering lines or
        # sending "1" as 1.0 must not make an otherwise identical retry fail.
        lines = [
            (row.id, row.name, format(row.quantity, ".3f"), row.unit,
             row.expiry.isoformat() if row.expiry else None, format(row.used, ".3f"))
            for row in sorted(self.items, key=lambda line: line.id)
        ]
        return hashlib.sha256(json.dumps(lines, separators=(",", ":")).encode()).hexdigest()


def consume(db: Session, key: str, body: ConsumptionInput) -> bool:
    """Run as the first operation in a single transaction. True means replay."""
    # SQLite has no SELECT FOR UPDATE. Acquire its writer lock before reading
    # the receipt or the current amounts. InnoDB locks the pantry first, then
    # the relevant rows, so distinct retry keys for the same pantry serialize.
    if db.get_bind().dialect.name == "sqlite":
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
    if db.get(Pantry, key, with_for_update=True) is None:
        raise HTTPException(404, "找不到這次料理的冰箱食材。")
    request_id = str(body.requestId)
    digest = body.fingerprint()
    receipt = db.get(ConsumptionReceipt, (key, request_id))
    if receipt:
        if receipt.payload_hash != digest:
            raise HTTPException(409, "這次料理已確認過其他用量，請重新查看冰箱。")
        return True

    stmt = select(InventoryItem).where(
        InventoryItem.pantry_key == key,
        InventoryItem.id.in_([line.id for line in body.items]),
    ).order_by(InventoryItem.id).with_for_update()
    current = {row.id: row for row in db.scalars(stmt)}
    if len(current) != len(body.items):
        raise HTTPException(404, "找不到這次料理的冰箱食材，請重新整理。")
    today = datetime.now(timezone(timedelta(hours=8))).date()
    for line in body.items:
        row = current[line.id]
        if row.unit != line.unit:
            raise HTTPException(409, "食材單位已變更，請重新核對。這次未扣除任何食材。")
        if row.name != line.name or row.expiry != line.expiry or row.quantity != line.quantity:
            raise HTTPException(409, "冰箱資料已變更，請重新核對。這次未扣除任何食材。")
        if row.expiry and row.expiry < today:
            raise HTTPException(409, "食材已過期，這次未扣除任何食材。")
        if line.used > row.quantity:
            raise HTTPException(409, "實際用量超出庫存，這次未扣除任何食材。")

    for line in body.items:
        row = current[line.id]
        if line.used == row.quantity:
            db.delete(row)
        else:
            row.quantity -= line.used
    db.add(ConsumptionReceipt(pantry_key=key, request_id=request_id, payload_hash=digest))
    db.flush()
    return False
