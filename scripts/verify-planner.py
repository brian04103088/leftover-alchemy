"""Run with Docker Compose exec -T api python - < scripts/verify-planner.py (AI版)."""
import os
from backend.kitchen import generate_recipe

if os.environ.get("KITCHEN_AI") != "qwen":
    raise SystemExit("請先使用 --ai 啟動本機 Qwen 容器。")

inventory = [dict(name=name, quantity=qty, unit=unit) for name, qty, unit in [
    ("白飯", 1, "碗"), ("番茄", 2, "顆"), ("青蔥", 2, "根"), ("雞蛋", 3, "顆")
]]
samples = [{"name": "蘑菇", "price": 15}]
for taste in ("auto", "quick", "soup", "light", "protein"):
    first = generate_recipe(inventory, samples, 1, taste)
    assert first["hasAlternative"]
    other = generate_recipe(inventory, samples, 1, taste, variant=1, previous_style=first["style"])
    for dish in [first, other]:
        assert dish["agents"] == ["食材搭配", "料理規劃", "配餐複核"], dish["note"]
        assert dish["purchaseTotal"] == 15 and "蘑菇" in dish["usedFoods"]
    assert first["style"] != other["style"]
    assert first["ingredients"] == other["ingredients"]
    print(taste, first["title"], first["minutes"], "→", other["title"], other["minutes"], "PASS", flush=True)

