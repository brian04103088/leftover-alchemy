import { describe, it, expect } from "vitest";
import { allowed, prioritize, newRequestId, type Avoid } from "./priority";
import type { Item } from "./domain";
const today = "2026-12-17";
const tofu: Item = {
  id: 1,
  name: "豆腐",
  expiry: today,
  quantity: 1,
  unit: "盒",
};
const tomato: Item = {
  id: 2,
  name: "番茄",
  expiry: "2026-12-18",
  quantity: 2,
  unit: "顆",
};
describe("今晚先救哪一樣", () => {
  it("改日期後立即重排與說明", () => {
    expect(prioritize([tomato, tofu], today, []).first).toEqual(tofu);
    const changed = prioritize(
      [tomato, { ...tofu, expiry: "2026-12-20" }],
      today,
      [],
    );
    expect(changed.first).toEqual(tomato);
    expect(changed.reason).toMatch(/明天/);
  });
  it("過期、效期不明、無法配餐、缺貨都不會當成優先使用", () => {
    const plan = prioritize(
      [
        { ...tofu, expiry: "2026-12-16" },
        { ...tomato, expiry: null },
        { ...tofu, name: "陌生品項" },
        { ...tomato, quantity: 0 },
      ],
      today,
      [],
    );
    expect([
      plan.expired,
      plan.unknown,
      plan.excluded,
      plan.suggested.length,
    ]).toEqual([1, 1, 1, 0]);
    expect(plan.first).toBeUndefined();
  });
  it("同日到期先用主菜，切換飲食條件仍顯示真實到期數", () => {
    const rice = { ...tomato, name: "白飯", expiry: today };
    expect(prioritize([rice, tofu], today, []).first).toEqual(tofu);
    const p = prioritize([rice, tofu], today, ["soy"]);
    expect(p.first).toEqual(rice);
    expect(p.due.length).toBe(2);
    expect(p.excluded).toBe(1);
  });
  it.each([
    ["雞蛋豆腐", "egg"],
    ["嫩豆腐", "soy"],
    ["鮮乳", "milk"],
    ["低溫舒肥雞胸肉 100g", "meat"],
    ["鹽烤鮭魚", "meat"],
    ["三明治", "meat"],
    ["未知", "egg"],
  ])("過濾 %s", (name, diet) =>
    expect(allowed(name, [diet as Avoid])).toBe(false),
  );
  it("不依單個字猜測食材", () => {
    expect(allowed("牛番茄", ["meat"])).toBe(true);
    expect(allowed("豆漿", ["milk"])).toBe(true);
  });
  it("不同料理使用不同確認碼", () => {
    const id = newRequestId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(id).not.toBe(newRequestId());
  });
});
