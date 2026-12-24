import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Item, Offer, Usage } from "./domain";
import { prioritize } from "./priority";

vi.mock("./Scene", () => ({
  FoodIcon: () => null,
  Scene: () => null,
}));

import {
  Preview,
  describeObservation,
  formatClockDelta,
  formatTaipeiDateTime,
  formatUsageEstimate,
  listExpiredNames,
  observationTimes,
  previewTime,
  previewVersion,
  readPreviewUsageAmount,
  remainingStock,
  sampleItems,
  validateObservationDraft,
} from "./Preview";

const today = "2026-12-18";

describe("V5.1 台北跨日與固定效期", () => {
  const preset = { base: today, clock: "23:55", tomorrow: false };
  const tomorrow = "2026-12-19";
  it("同頁從 23:55 走到午夜，豆腐過期、番茄今天到期", () => {
    const stock = sampleItems(today, today);
    const before = previewTime(today + "T23:55", preset);
    const after = previewTime(tomorrow + "T00:00", preset);
    expect(prioritize(stock, before.today, []).first?.name).toBe("豆腐");
    expect(after).toEqual({ today: tomorrow, clock: "00:00" });
    expect(listExpiredNames(stock, after.today)).toEqual(["豆腐"]);
    const plan = prioritize(stock, after.today, []);
    expect(plan.first?.name).toBe("番茄");
    expect(plan.due.map((i) => i.name)).toEqual(["番茄"]);
    expect(plan.suggested.map((i) => i.name)).not.toContain("豆腐");
  });

  it("休眠兩天後依實際日期列出兩項過期，不滾動樣本", () => {
    const resumed = previewTime("2026-12-20T08:43", preset);
    expect(resumed).toEqual({ today: "2026-12-20", clock: "08:43" });
    expect(listExpiredNames(sampleItems(today, today), resumed.today)).toEqual([
      "豆腐",
      "番茄",
    ]);
  });

  it("手動切換翌日後遇到真實午夜，不重複加一天", () => {
    const next = { ...preset, clock: "00:05", tomorrow: true };
    expect(previewTime(today + "T23:59", next).today).toBe(tomorrow);
    expect(previewTime(tomorrow + "T00:05", next).today).toBe(tomorrow);
    expect(
      listExpiredNames(sampleItems(today, "2026-12-22"), tomorrow),
    ).toEqual([]);
  });

  it("跨年及閏日都按台北曆日推進", () => {
    for (const [base, next] of [
      ["2026-12-31", "2027-01-01"],
      ["2028-02-28", "2028-02-29"],
    ]) {
      expect(
        previewTime(base + "T23:55", { base, clock: "00:05", tomorrow: true })
          .today,
      ).toBe(next);
    }
  });
});

describe("V5.1 唯讀預覽：台北觀察時間、非即時庫存與效期規則", () => {
  const baseOffer: Offer = {
    id: "0",
    store: "學園店",
    name: "蘑菇",
    price: 15,
    distance: 115,
    lat: 0,
    lng: 0,
    observedQuantity: 2,
    observedAt: "2026-12-18T18:03:00+08:00",
    fetchedAt: "2026-12-18T18:03:00+08:00",
    validUntil: "2026-12-18T19:10:00+08:00",
  };

  it("顯示台北日期、24 小時制時間與距模擬時鐘分鐘差", () => {
    expect(formatTaipeiDateTime("2026-12-18T18:03:00+08:00")).toBe(
      "2026-12-18 18:03",
    );
    const now1805 = Date.parse("2026-12-18T18:05:00+08:00");
    expect(
      formatClockDelta(Date.parse("2026-12-18T18:03:00+08:00"), now1805),
    ).toBe("距模擬時間 2 分鐘前");
    expect(formatClockDelta(now1805, now1805)).toBe("與模擬時間相同");
    expect(
      formatClockDelta(Date.parse("2026-12-18T18:10:00+08:00"), now1805),
    ).toBe("模擬時間後 5 分鐘");
  });

  it("明示非即時庫存，並區分有效、已停售與逾 10 分鐘已逾時", () => {
    const at1805 = describeObservation(
      baseOffer,
      Date.parse("2026-12-18T18:05:00+08:00"),
    );
    expect(at1805.valid).toBe(true);
    expect(at1805.metaText).toContain("非即時庫存");
    expect(at1805.observedText).toBe(
      "觀察時間：2026-12-18 18:03（距模擬時間 2 分鐘前 · 台北時間 UTC+8）",
    );
    expect(at1805.untilText).toContain("尚餘 8 分鐘有效");

    const greens: Offer = {
      ...baseOffer,
      store: "日光店",
      name: "青江菜",
      observedAt: "2026-12-18T18:02:00+08:00",
      fetchedAt: "2026-12-18T18:02:00+08:00",
      validUntil: "2026-12-18T18:07:00+08:00",
    };
    const at1808 = describeObservation(
      greens,
      Date.parse("2026-12-18T18:08:00+08:00"),
    );
    expect(at1808.valid).toBe(false);
    expect(at1808.closed).toBe(true);
    expect(at1808.statusLabel).toBe("已停售");
    expect(at1808.untilText).toContain("已停售");

    const at1816 = describeObservation(
      baseOffer,
      Date.parse("2026-12-18T18:16:00+08:00"),
    );
    expect(at1816.valid).toBe(false);
    expect(at1816.stale).toBe(true);
    expect(at1816.statusLabel).toBe("已逾時");
    expect(at1816.observedText).toContain("距模擬時間 13 分鐘前");
    expect(at1816.untilText).toContain("逾 10 分鐘已逾時");
  });

  it("列出已過期食材名稱，且初始唯讀預覽呈現版本與今天到期規則", () => {
    const items: Item[] = [
      { id: 1, name: "豆腐", quantity: 1, unit: "盒", expiry: "2026-12-17" },
      { id: 2, name: "番茄", quantity: 2, unit: "顆", expiry: "2026-12-18" },
    ];
    expect(listExpiredNames(items, today)).toEqual(["豆腐"]);
    expect(
      listExpiredNames([{ ...items[0], expiry: "2026-12-18" }], today),
    ).toEqual([]);

    const html = renderToStaticMarkup(
      createElement(Preview, { initialPaused: true }),
    );
    expect(html).toContain(previewVersion + " · 唯讀體驗");
    expect(html).toContain("今天到期規則（台北時間 UTC+8）");
    expect(html).toContain("豆腐：今天到期");
  });
});

describe("V5.1 唯讀預覽：門市現場觀察表單驗證", () => {
  const validDraft = {
    store: 0,
    name: "板豆腐",
    price: "25",
    count: "2",
    seen: "18:04",
    until: "19:00",
  };

  it("合法草稿無錯誤", () => {
    expect(validateObservationDraft(validDraft, today, "18:05")).toEqual({});
  });

  const overnight = {
    ...validDraft,
    seenDate: today,
    seen: "23:55",
    nextDay: true,
    until: "00:05",
  };
  const nextDate = "2026-12-19";
  const offer: Offer = {
    id: "0",
    store: "學園店",
    name: "板豆腐",
    price: 25,
    distance: 115,
    lat: 0,
    lng: 0,
    ...observationTimes(overnight, today),
  };
  const tenMinutes = Date.parse(nextDate + "T00:05:00+08:00");

  it("選翌日才允許 23:55 到 00:05，保存兩個確切日期", () => {
    expect(validateObservationDraft(overnight, today, "23:55")).toEqual({});
    expect(offer.observedAt).toBe("2026-12-18T23:55:00+08:00");
    expect(offer.validUntil).toBe("2026-12-19T00:05:00+08:00");
    expect(
      validateObservationDraft({ ...overnight, nextDay: false }, today, "23:55")
        .until,
    ).toContain("必須晚於");
    expect(
      validateObservationDraft(
        { ...overnight, nextDay: false, until: "23:55" },
        today,
        "23:55",
      ).until,
    ).toContain("必須晚於");
  });

  it("到達販售截止即停售，即使剛好是第 10 分鐘", () => {
    expect(describeObservation(offer, tenMinutes - 1).valid).toBe(true);
    expect(describeObservation(offer, tenMinutes)).toMatchObject({
      closed: true,
      valid: false,
      statusLabel: "已停售",
    });
    expect(
      validateObservationDraft(overnight, nextDate, "00:05").until,
    ).toContain("需晚於目前");
  });

  it("跨日草稿保留原日期，10 分鐘可用，超過才逾時", () => {
    const draft = { ...overnight, until: "00:30" };
    const later = { ...offer, ...observationTimes(draft, nextDate) };
    expect(validateObservationDraft(draft, nextDate, "00:05")).toEqual({});
    expect(validateObservationDraft(draft, nextDate, "00:06").seen).toContain(
      "超過 10 分鐘",
    );
    const edge = describeObservation(later, tenMinutes);
    expect(edge.valid).toBe(true);
    expect(edge.observedText).toContain(
      "2026-12-18 23:55（距模擬時間 10 分鐘前",
    );
    expect(edge.untilText).not.toContain("尚餘 0 分鐘");
    expect(describeObservation(later, tenMinutes + 1)).toMatchObject({
      valid: false,
      statusLabel: "已逾時",
    });
  });

  it("未來日期、空白時間和不存在的 24:00 不可提交", () => {
    expect(
      validateObservationDraft(
        { ...overnight, seenDate: nextDate },
        today,
        "23:55",
      ).seen,
    ).toContain("不可晚於");
    expect(
      validateObservationDraft(
        { ...overnight, seen: "", until: "24:00" },
        today,
        "23:55",
      ),
    ).toMatchObject({
      seen: "請填寫看到時間。",
      until: "請填寫販售截止時間。",
    });
  });

  it("攔截空白品項、負價格、不合法數量與販售截止早於看到時間", () => {
    const errors = validateObservationDraft(
      {
        store: 0,
        name: "   ",
        price: "-10",
        count: "0",
        seen: "18:05",
        until: "17:00",
      },
      today,
      "18:05",
    );
    expect(errors.name).toMatch(/品項/);
    expect(errors.price).toMatch(/負數/);
    expect(errors.count).toMatch(/至少為 1/);
    expect(errors.until).toBe("販售截止時間必須晚於看到時間（18:05）。");
  });

  it("攔截非整數或空白金額／件數、未來觀察時間與已逾時觀察時間", () => {
    expect(
      validateObservationDraft(
        { ...validDraft, price: "", count: "1.5" },
        today,
        "18:05",
      ),
    ).toMatchObject({
      price: expect.stringContaining("折後價"),
      count: expect.stringContaining("正整數"),
    });

    expect(
      validateObservationDraft(validDraft, today, "18:05", {
        price: true,
        count: true,
      }),
    ).toMatchObject({
      price: expect.stringContaining("整數"),
      count: expect.stringContaining("正整數"),
    });

    expect(
      validateObservationDraft({ ...validDraft, seen: "18:10" }, today, "18:05")
        .seen,
    ).toContain("不可晚於模擬時間");

    expect(
      validateObservationDraft({ ...validDraft, seen: "17:50" }, today, "18:05")
        .seen,
    ).toContain("超過 10 分鐘");
  });
});

describe("V5.1 唯讀預覽：實際用量即時試算與庫存不變", () => {
  const tofu: Usage = {
    id: 1,
    name: "豆腐",
    quantity: 1,
    unit: "盒",
    expiry: today,
    planned: 0.4,
  };

  it("輸入有效用量時即時計算模擬用量與試算剩餘，不改動原庫存物件", () => {
    const snapshot = { ...tofu };
    expect(readPreviewUsageAmount("0.4", tofu, today)).toBe(0.4);
    expect(formatUsageEstimate(tofu, 0.4)).toBe(
      "模擬用量 0.4 盒 · 試算剩餘 0.6 盒",
    );
    expect(readPreviewUsageAmount("0.5", tofu, today)).toBe(0.5);
    expect(formatUsageEstimate(tofu, 0.5)).toBe(
      "模擬用量 0.5 盒 · 試算剩餘 0.5 盒",
    );
    expect(readPreviewUsageAmount("0", tofu, today)).toBe(0);
    expect(remainingStock(tofu, 0.125)).toBe(0.875);
    expect(tofu).toEqual(snapshot);
  });

  it("攔截空白、負數、文字、超過三位小數、超過庫存與過期食材", () => {
    expect(readPreviewUsageAmount("", tofu, today)).toMatch(/請填寫用量/);
    expect(readPreviewUsageAmount("-1", tofu, today)).toMatch(/0 或正數/);
    expect(readPreviewUsageAmount("abc", tofu, today)).toMatch(/0 或正數/);
    expect(readPreviewUsageAmount("0.1234", tofu, today)).toMatch(/三位小數/);
    expect(readPreviewUsageAmount("5", tofu, today)).toBe(
      "用量超過庫存，最多 1 盒。",
    );
    expect(
      readPreviewUsageAmount("0.2", { ...tofu, expiry: "2026-12-17" }, today),
    ).toMatch(/已過期/);
  });
});
