"""Black-box preference and collaboration checks. All model responses are local test doubles."""

import json
from unittest.mock import Mock

import pytest
import requests

from backend import kitchen


@pytest.fixture(autouse=True)
def network(monkeypatch):
    monkeypatch.setenv("KITCHEN_AI", "local")
    request = Mock(side_effect=AssertionError("Unexpected external request"))
    monkeypatch.setattr(kitchen.requests, "post", request)
    return request


def item(name, amount=1, unit="份", expiry=None):
    return {"name": name, "quantity": amount, "unit": unit, "expiry": expiry}


DEMO = [item("番茄", 2, "顆"), item("青蔥", 2, "根"), item("白飯", 1, "碗"), item("雞蛋", 3, "顆")]
EXTRA = [{"name": "蘑菇"}]


def test_demo_profiles(network):
    original, quick, soup, light, protein = [
        kitchen.generate_recipe(DEMO, EXTRA, 1, preference=preference)
        for preference in ("auto", "quick", "soup", "light", "protein")
    ]
    assert original["title"] == "蘑菇蛋炒飯"
    assert original["protein"] == 20.2 and original["carbs"] == 71
    assert quick["minutes"] < original["minutes"]
    assert quick["style"] == "蓋飯"
    assert soup["style"] == "湯飯" and "300 毫升水" in "".join(soup["steps"])
    assert light["style"] == "清燴飯" and "油" not in "".join(light["steps"])
    assert protein["protein"] > original["protein"]
    assert "雞蛋 3 顆" in protein["ingredients"] and "雞蛋 2 顆" in original["ingredients"]
    assert all(d["agents"] == [] and d["rationale"] and len(d["checks"]) in range(2, 5)
               for d in (original, quick, soup, light, protein))
    network.assert_not_called()


@pytest.mark.parametrize("bad", ["raw", None, ["protein"], True, 7])
def test_preference_rejected(bad):
    with pytest.raises(ValueError, match="偏好"):
        kitchen.generate_recipe(DEMO, [], 1, preference=bad)


def test_stock_limits_precede_preferences():
    dish = kitchen.generate_recipe([item("雞胸肉", 45, "克")], [], 2, "protein")
    assert dish["ingredients"] == ["雞胸肉 45 克"]
    assert dish["protein"] == 5.0
    assert "維持原用量" in dish["rationale"]
    dish = kitchen.generate_recipe([item("番茄")], [{"name": "雞胸肉"}], 1, "protein")
    assert "雞胸肉 110 克（即期品）" in dish["ingredients"]
    assert "包裝重量" in dish["rationale"]
    dish = kitchen.generate_recipe([item("雞肉", 115, "克")], [], 1, "protein")
    assert dish["ingredients"] == ["雞肉 115 克"]
    assert dish["protein"] == 25.8


def test_unsuitable_preferences_are_explained():
    stock = [item("香蕉")]
    assert "沒有合適的湯品" in kitchen.generate_recipe(stock, [], 1, "soup")["rationale"]
    assert "沒有選到" in kitchen.generate_recipe(stock, [], 1, "protein")["rationale"]
    assert "改用一般" in kitchen.generate_recipe([item("蒜頭")], [], 1, "light")["rationale"]
    assert "煮飯時間" in kitchen.generate_recipe([item("生米")], [], 1, "quick")["rationale"]


def test_expiry_and_unknown_food():
    inputs = [item("番茄", expiry="2055-01-01"), item("雞胸肉", expiry="2000-03-03"), item("未知品項")]
    dish = kitchen.generate_recipe(inputs, [], 1)
    assert "番茄" in dish["rationale"]
    assert "略過 2 項" in "".join(dish["checks"])
    assert "雞胸肉" not in "".join(dish["ingredients"])
    assert "已核對冰箱食材的保存期限" in dish["checks"]


@pytest.mark.parametrize("preference", ["quick", "light", "soup", "protein", "auto"])
def test_every_catalogue_entry_can_be_cooked(preference):
    for food in kitchen.FOODS:
        dish = kitchen.generate_recipe([item(food.name)], [], 1, preference)
        assert dish["steps"] and dish["rationale"] and dish["style"]
        assert len(dish["ingredients"]) == 1
        assert dish["ingredients"][0].startswith(food.name)
        assert dish["minutes"] > 0 and dish["protein"] >= 0 and dish["carbs"] >= 0


def ollama(monkeypatch, network, *replies):
    monkeypatch.setenv("KITCHEN_AI", "ollama")
    messages = []
    for answer in replies:
        if isinstance(answer, Exception):
            messages.append(answer)
        else:
            mock = Mock()
            mock.json.return_value = {"message": {"content": json.dumps(answer)}}
            messages.append(mock)
    network.side_effect = messages


def test_review_feedback_is_followed_and_rechecked(monkeypatch, network):
    ollama(monkeypatch, network,
           {"focus": "蘑菇"}, {"style": "湯飯"}, {"decision": "縮短烹調時間"},
           {"style": "炒飯"}, {"decision": "採用"})
    selected = [{"name": "蘑菇", "store": "測試店", "lat": 25.175, "id": "private-key"}]
    result = kitchen.generate_recipe(DEMO, selected, 1)
    assert "Ollama" in result["source"] and result["agents"] == ["食材搭配", "料理規劃", "配餐複核"]
    assert result["title"] == "蘑菇蛋炒飯"
    assert network.call_count == 5
    prompts = [r.kwargs["json"]["messages"][0]["content"] for r in network.call_args_list]
    assert "縮短烹調時間" in prompts[3] and "炒飯" in prompts[4]
    for value in ("測試店", "25.175", "private-key"):
        assert value not in "".join(prompts)


def test_ollama_can_choose_soup(monkeypatch, network):
    ollama(monkeypatch, network, {"focus": "番茄"}, {"style": "蛋花湯"}, {"decision": "採用"})
    dish = kitchen.generate_recipe([item("番茄"), item("雞蛋")], [], 2, "soup")
    assert dish["title"] == "番茄蛋花湯" and "600 毫升水" in "".join(dish["steps"])
    assert network.call_count == 3 and len(dish["agents"]) == 3


@pytest.mark.parametrize("answers", [
    [{"focus": "鮭魚"}],
    [{"focus": "蘑菇"}, {"style": "生食"}],
    [{"focus": "蘑菇"}, {"style": "炒飯", "ingredients": ["鮭魚"]}],
    [{"focus": "蘑菇"}, {"style": "湯飯"}, {"decision": "退回食譜庫"}],
    [{"focus": "蘑菇"}, {"style": "湯飯"}, {"decision": "改用更合適的烹調方式"},
     {"style": "炒飯"}, {"decision": "改用更合適的烹調方式"}],
    [{"focus": "蘑菇"}, {"style": "湯飯"}, requests.Timeout("private-key")],
])
def test_failed_or_invented_results_do_not_reach_user(monkeypatch, network, answers):
    ollama(monkeypatch, network, *answers)
    result = kitchen.generate_recipe(DEMO, EXTRA, 1)
    assert result["source"] == "本機食譜庫" and not result["agents"]
    assert "改用本機" in result["note"]
    assert "鮭魚" not in str(result) and "private-key" not in str(result)
    assert result["title"] == "蘑菇蛋炒飯"


def test_only_included_offers_are_billed():
    result = kitchen.generate_recipe(DEMO, [{"name":"蘑菇","price":15},
                                             {"name":"未收錄食品","price":95}], 1)
    assert result["purchaseTotal"] == 15
    assert "蘑菇" in result["usedFoods"] and "未收錄食品" not in result["usedFoods"]


def test_qwen_falls_back_without_changing_vision(monkeypatch, network):
    from backend.main import provider
    monkeypatch.setenv("KITCHEN_AI", "qwen")
    network.side_effect = requests.ConnectionError("planner offline")
    result = kitchen.generate_recipe(DEMO, EXTRA, 1)
    assert provider() == "local"
    assert result["agents"] == [] and result["source"] == "本機食譜庫"
    assert "改用本機" in result["note"]
    assert network.call_args.args[0].startswith("http://planner:8080/")
