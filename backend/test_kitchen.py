"""Offline tests for the recipe + vision provider boundary. No model key needed."""

import json
from unittest.mock import Mock

import pytest
import requests

from backend import kitchen


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    for name in ("KITCHEN_AI", "GEMINI_API_KEY", "OLLAMA_URL", "OLLAMA_MODEL"):
        monkeypatch.delenv(name, raising=False)
    fake = Mock(side_effect=AssertionError("Unexpected network access"))
    monkeypatch.setattr(kitchen.requests, "post", fake)
    return fake


def food(name, quantity=1, unit="份", expiry=None):
    return dict(id=1, name=name, quantity=quantity, unit=unit, expiry=expiry)


def test_stock_and_servings():
    items = [food("雞蛋", 2, "顆"), food("番茄", 100, "克")]
    dish = kitchen.generate_recipe(items, [], 2)
    assert dish["source"] == "本機食譜庫"
    assert dish["ingredients"] == ["雞蛋 2 顆", "番茄 100 克"]
    assert dish["carbs"] == 2.9
    assert dish["protein"] == 6.8
    assert "蛋" in dish["title"] and "番茄" in dish["title"]


def test_no_imaginary_ingredients():
    items = [food("白飯", 0.5, "碗"), food("牛奶", expiry="2002-01-01"), food("???")]
    dish = kitchen.generate_recipe(items, [dict(name="舒肥雞胸肉")], 1)
    assert dish["ingredients"] == ["白飯 75 克", "舒肥雞胸肉 110 克（即期品）"]
    assert "略過" in dish["note"]
    assert "雞蛋" not in "".join(dish["steps"])
    assert "全熟" in "".join(dish["steps"])


@pytest.mark.parametrize("items", [[], [food("雞蛋", 0)], [food("雞蛋", float("nan"))],
                                    [food("奶油蛋糕")], [food("番茄", expiry="2000-01-01")]])
def test_no_offer_only_meal(items):
    with pytest.raises(ValueError, match="冰箱"):
        kitchen.generate_recipe(items, [dict(name="豆腐")], 1)


@pytest.mark.parametrize("servings", [0, 5, 2.5, True])
def test_quantity_bounds(servings):
    with pytest.raises(ValueError):
        kitchen.generate_recipe([food("香蕉")], [], servings)


def test_food_table():
    for entry in kitchen.FOODS:
        dish = kitchen.generate_recipe([food(entry.name)], [], 1)
        assert dish["steps"] and dish["title"] and dish["minutes"] > 0, entry
        assert dish["protein"] >= 0 and dish["carbs"] >= 0, entry


def test_unconfigured_photo():
    with pytest.raises(RuntimeError, match="手動"):
        kitchen.recognize_photo(b"image")


def test_ollama(monkeypatch, offline):
    monkeypatch.setenv("KITCHEN_AI", "ollama")
    items = [food("蘋果"), food("Invalid"), food("番茄", -1), food("起司", 1, "bad")]
    offline.side_effect = None
    offline.return_value.json.return_value = {"message": {"content": json.dumps({"items": items})}}
    assert kitchen.recognize_photo(b"abc") == [dict(name="蘋果", quantity=1, unit="份")]
    assert offline.call_args.args[0] == "http://127.0.0.1:11434/api/chat"
    assert offline.call_args.kwargs["json"]["messages"][0]["images"] == ["YWJj"]


def test_gemini(monkeypatch, offline):
    monkeypatch.setenv("KITCHEN_AI", "gemini")
    with pytest.raises(RuntimeError):
        kitchen.recognize_photo(b"photo")
    monkeypatch.setenv("GEMINI_API_KEY", "test_key")
    offline.side_effect = None
    plan = json.dumps({"focus": "番茄", "style": "蛋花湯"})
    offline.return_value.json.return_value = {"candidates": [{"content": {"parts": [{"text": plan}]}}]}
    dish = kitchen.generate_recipe([food("番茄"), food("雞蛋")], [], 1)
    assert dish["title"] == "番茄蛋花湯"
    assert "Gemini" in dish["source"]
    assert "test_key" not in offline.call_args.args[0]
    assert offline.call_args.kwargs["headers"]["x-goog-api-key"] == "test_key"


def test_fallback(monkeypatch, offline):
    monkeypatch.setenv("KITCHEN_AI", "ollama")
    offline.side_effect = requests.Timeout("private data")
    with pytest.raises(RuntimeError, match="手動") as exc:
        kitchen.recognize_photo(b"photo")
    assert "private data" not in str(exc.value)
    dish = kitchen.generate_recipe([food("雞蛋")], [], 1)
    assert dish["source"] == "本機食譜庫"
    assert "private data" not in dish["note"]
    offline.side_effect = None
    offline.return_value.json.return_value = {"message": {"content": '{"style":"生食","focus":"雞胸肉"}'}}
    assert kitchen.generate_recipe([food("洋蔥")], [], 1)["source"] == "本機食譜庫"


@pytest.mark.parametrize("offer", ["蘑菇", "青江菜", "雞胸肉", "豆腐"])
def test_demo_offer_flows_through_to_dish(offer):
    inventory = [food("番茄", 2, "顆"), food("雞蛋", 3, "顆"),
                 food("白飯", 1, "碗"), food("青蔥", 2, "根")]
    result = kitchen.generate_recipe(inventory, [dict(name=offer)], 2)
    assert result["title"].startswith(offer)
    assert result["ingredients"][-1].startswith(offer)
    assert "即期品" in result["ingredients"][-1]
    assert offer in "".join(result["steps"])


def test_sweet_foods_separate():
    bowl = kitchen.generate_recipe([food("草莓"), food("優格")], [], 1)
    assert bowl["title"] == "草莓優格碗"
    combo = kitchen.generate_recipe([food("蘋果"), food("高麗菜")], [], 1)
    assert "蘋果" not in combo["title"]
    assert any("蘋果" in step and "另裝" in step for step in combo["steps"])
