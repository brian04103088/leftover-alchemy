"""Food preferences for the pantry and the kitchen. Never certify allergens."""
import json
from pathlib import Path
from typing import Literal
from .kitchen import FOODS, _lookup, PACK_SIZE

Avoid = Literal["meat", "egg", "milk", "soy"]


def exclusions(food) -> list[str]:
    tags = []
    if food.family == "meat" or food.name in {"泡菜", "飯糰", "三明治", "泡麵"}:
        tags.append("meat")
    if food.family == "egg" or food.name in {"雞蛋豆腐", "水煮蛋", "茶葉蛋", "滷蛋",
                                             "三明治", "飯糰", "吐司", "油麵", "拉麵", "泡麵"}:
        tags.append("egg")
    if food.family in {"cheese", "yogurt"} or food.name in {"牛奶", "三明治", "吐司", "泡麵"}:
        tags.append("milk")
    if food.family == "tofu" or food.name in {"毛豆仁", "五香豆干", "豆漿", "飯糰", "三明治", "泡麵"}:
        tags.append("soy")
    return tags


def allowed(name: str, avoid: list[Avoid]) -> bool:
    if not avoid:
        return True
    food = _lookup(name)
    return food is not None and set(avoid).isdisjoint(exclusions(food))


def catalog():
    from .kitchen import PREFIX
    return {"pack": PACK_SIZE.pattern, "prefix": PREFIX.pattern,
            "foods": [[f.aliases, f.family, exclusions(f)] for f in FOODS]}


if __name__ == "__main__":
    output = Path(__file__).resolve().parents[1] / "frontend" / "src" / "foodRules.json"
    output.write_text(json.dumps(catalog(), ensure_ascii=False, indent=2) + "\n", encoding="utf8")
