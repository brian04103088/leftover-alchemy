"""Exercise real recipes and rotation without contacting a model or database."""

from copy import deepcopy
from unittest.mock import Mock

import pytest

from backend import kitchen


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setenv("KITCHEN_AI", "local")
    monkeypatch.setattr(kitchen.requests, "post", Mock(side_effect=AssertionError("unexpected network")))


def stock(*names):
    return [dict(name=name, quantity=1, unit="份") for name in names]


DEMO = stock("番茄", "青蔥", "白飯") + [dict(name="雞蛋", quantity=3, unit="顆")]
OFFERS = [dict(name="蘑菇", price=15)]


@pytest.mark.parametrize("preference,first", [
    ("auto", "炒飯"), ("quick", "蓋飯"), ("soup", "湯飯"),
    ("light", "清燴飯"), ("protein", "炒飯"),
])
def test_demo_rotates_within_preference_and_stock(preference, first):
    before = deepcopy((DEMO, OFFERS))
    original = kitchen.generate_recipe(DEMO, OFFERS, 1, preference)
    assert original["style"] == first
    previous = original
    for variant in range(1, 10):
        dish = kitchen.generate_recipe(DEMO, OFFERS, 1, preference, variant=variant,
                                       previous_style=previous["style"])
        assert dish["hasAlternative"] is True
        for field in ("title", "style", "steps"):
            assert dish[field] != previous[field]
        for field in ("ingredients", "usedFoods", "protein", "carbs"):
            assert dish[field] == original[field]
        assert dish["purchaseTotal"] == 15
        if preference == "quick":
            assert dish["minutes"] <= original["minutes"] + 4
        elif preference == "light":
            assert "油" not in "".join(dish["steps"])
        elif preference == "soup":
            assert "湯" in dish["style"] and "300 毫升水" in "".join(dish["steps"])
        elif preference == "protein":
            assert "雞蛋 3 顆" in dish["ingredients"]
        previous = dish
    assert (DEMO, OFFERS) == before


def test_rice_cycle_and_unknown_previous_style():
    rotations = [kitchen.generate_recipe(DEMO, OFFERS, 1, variant=i) for i in range(7)]
    assert [dish["style"] for dish in rotations] == [
        "炒飯", "湯飯", "蓋飯", "清燴飯", "鹹粥", "清湯配飯", "炒飯",
    ]
    assert len({tuple(dish["steps"]) for dish in rotations}) == 6
    assert kitchen.generate_recipe(DEMO, OFFERS, 1, variant=1, previous_style="其他") == rotations[1]
    assert kitchen.generate_recipe(DEMO, OFFERS, 1, previous_style="炒飯") == rotations[0]


@pytest.mark.parametrize("bad", [-1, 1.5, True, "2", None])
def test_bad_rotation(bad):
    with pytest.raises(ValueError, match="非負整數"):
        kitchen.generate_recipe(DEMO, [], 1, variant=bad)


def test_qwen_first_choice_guides_next_dish_even_during_fallback(monkeypatch):
    monkeypatch.setenv("KITCHEN_AI", "qwen")
    model = Mock(side_effect=[{"focus": "蘑菇"}, {"style": "湯飯"}, {"decision": "採用"},
                              {"focus": "蘑菇"}, {"style": "湯飯"}])
    monkeypatch.setattr(kitchen, "_model_json", model)
    first = kitchen.generate_recipe(DEMO, OFFERS, 1)
    assert len(first["agents"]) == 3
    assert (first["title"], first["minutes"], first["purchaseTotal"]) == ("蘑菇湯飯", 17, 15)
    new = kitchen.generate_recipe(DEMO, OFFERS, 1, variant=1, previous_style=first["style"])
    assert new["style"] == "蓋飯" and "改用本機" in new["note"] and not new["agents"]
    assert model.call_args.args[1]["properties"]["style"]["enum"] == ["蓋飯"]


@pytest.mark.parametrize("names,style,action", [
    (("高麗菜", "米粉", "香菇"), "炒麵", "挑鬆"),
    (("白米", "豆腐", "青江菜"), "鹹粥", "米粒開花"),
    (("雞蛋", "金針菇"), "蒸蛋", "150 毫升水"),
    (("吐司", "起司", "火腿"), "熱壓三明治", "輕壓"),
    (("冬瓜", "豬肉"), "煨湯", "小滾"),
    (("蘋果", "優格"), "水果優格杯", "交錯疊入"),
    (("饅頭",), "香煎饅頭丁", "切成小丁"),
])
def test_local_methods_have_distinct_actions(names, style, action):
    choices = [kitchen.generate_recipe(stock(*names), [], 1, variant=i) for i in range(6)]
    dish = next(c for c in choices if c["style"] == style)
    assert dish["hasAlternative"] is True
    assert action in "".join(dish["steps"])
    assert all(name in "".join(dish["steps"]) for name in names)


def test_no_fake_alternative():
    dish = kitchen.generate_recipe(stock("香蕉"), [], 1, "soup")
    assert dish["hasAlternative"] is False
    assert "沒有合適的湯品" in dish["rationale"]
    assert kitchen.generate_recipe(stock("香蕉"), [], 1, "soup", 3, dish["style"]) == dish


def test_single_food_labels_reach_instructions():
    for food in kitchen.FOODS:
        for variant in range(6):
            dish = kitchen.generate_recipe(stock(food.name), [], 1, variant=variant)
            assert food.name in "".join(dish["steps"])
            if not dish["hasAlternative"]:
                break


@pytest.mark.parametrize("names,preference", [
    (("麵條",), "quick"), (("冬粉",), "auto"), (("豆腐", "白飯"), "protein"),
    (("白米", "青菜"), "quick"), (("糙米", "豆腐"), "quick"),
])
def test_rotations_without_previous_style_are_distinct(names, preference):
    seen = {}
    previous = None
    for variant in range(7):
        dish = kitchen.generate_recipe(stock(*names), [], 1, preference, variant=variant)
        assert dish["hasAlternative"] and dish["style"] != previous
        steps = tuple(dish["steps"])
        assert seen.setdefault(steps, dish["style"]) == dish["style"]
        previous = dish["style"]


def test_pack_weight_caps_estimate_and_explicit_quantity_wins():
    items = [dict(name="嫩豆腐（80g）", quantity=0.5, unit="盒"),
             dict(name="雞肉150克", quantity=45, unit="克")]
    offers = [dict(name="蘑菇-100g", price=25)]
    dish = kitchen.generate_recipe(items, offers, 3, "protein", variant=2)
    assert dish["ingredients"] == [
        "嫩豆腐（80g） 40 克", "雞肉150克 45 克", "蘑菇-100g 100 克（即期品）",
    ]
    assert dish["purchaseTotal"] == 25


def test_sides_stay_out_of_the_pan():
    dish = kitchen.generate_recipe(stock("蘋果", "雞蛋", "番茄"), [], 1)
    assert "蘋果" not in dish["title"] + dish["rationale"]
    assert all("另裝" in step for step in dish["steps"] if "蘋果" in step)
    assert "番茄" in dish["rationale"]
