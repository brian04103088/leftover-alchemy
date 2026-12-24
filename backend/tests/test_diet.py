import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from backend.diet import allowed, catalog
from backend.main import create_app


def test_matching_offline_catalog():
    path = Path(__file__).resolve().parents[2] / "frontend/src/foodRules.json"
    assert json.loads(path.read_text(encoding="utf8")) == catalog()


@pytest.mark.parametrize("name,tag", [
    ("雞蛋豆腐", "egg"), ("雞蛋豆腐", "soy"), ("低脂鮮乳", "milk"),
    ("鮭魚", "meat"), ("低溫舒肥雞胸肉 100g", "meat"), ("未知品項", "egg"),
])
def test_constraints(name, tag):
    assert allowed(name, [])
    assert not allowed(name, [tag])


def test_diet_on_both_offers_and_inventory(tmp_path, monkeypatch):
    monkeypatch.delenv("OFFERS_FEED_URL", raising=False)
    monkeypatch.setenv("KITCHEN_AI", "local")
    headers = {"X-Pantry-Mode": "demo"}
    with TestClient(create_app(f"sqlite:///{tmp_path / 'test.db'}")) as c:
        assert c.get("/api/offers?mode=live&center=campus").json()["offers"] == []
        item = c.post("/api/items", headers=headers, json={
            "name": "豆腐", "unit": "盒", "quantity": 1,
        }).json()
        body = dict(mode="demo", servings=1, itemIds=[item["id"]], offerIds=["demo-chicken"])
        for rule in ("soy", "meat", "unknown"):
            assert c.post("/api/recipe", headers=headers, json=dict(body, avoid=[rule])).status_code == 422
        response = c.post("/api/recipe", headers=headers, json=dict(body, avoid=["milk", "egg"]))
        assert response.status_code == 200
        assert response.json()["usage"] == [dict(item, planned=0.4)]
        assert c.get("/api/items", headers=headers).json() == [item]

