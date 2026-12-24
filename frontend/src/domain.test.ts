import { describe, expect, it } from "vitest";
import stores from "./campusStores.json";
import {
  campus,
  distance,
  inRadius,
  localStamp,
  validMinutes,
  day,
  daysLeft,
  expiryText,
  stillValid,
  toggle,
  type Offer,
} from "./domain";
describe("台北冰箱", () => {
  it("台灣午夜換日", () => {
    const now = Date.parse("2026-12-16T16:00:00Z");
    expect(day(0, now - 1)).toBe("2026-12-16");
    expect(day(0, now)).toBe("2026-12-17");
    expect(day(1, now)).toBe("2026-12-18");
  });
  it("可區分未設期限、過期和當天", () => {
    expect(expiryText(daysLeft(null))).toBe("未設期限");
    expect(expiryText(daysLeft("2027-01-05", "2027-01-06"))).toBe("已過期");
    expect(expiryText(daysLeft("2027-01-06", "2027-01-06"))).toBe("今天到期");
  });
  it("點擊即期品兩次可取消", () =>
    expect(toggle(toggle<string>([], "a"), "a")).toEqual([]));
});
describe("附近品項", () => {
  const now = Date.parse("2026-12-16T18:44:00+08:00");
  const time = (diff: number) => new Date(now + diff).toISOString();
  const o: Offer = {
    distance: 500,
    fetchedAt: time(-600000),
    validUntil: time(1),
    lat: 25,
    lng: 121,
    id: "b",
    name: "雞蛋",
    store: "淡江",
    price: 15,
  };
  it("邊界含500公尺和10分鐘", () => expect(stillValid(o, now)).toBe(true));
  it("以最早失效時間計算剩餘分鐘", () => {
    expect(
      validMinutes(
        {
          ...o,
          fetchedAt: time(0),
          observedAt: time(-540000),
          validUntil: time(300000),
        },
        now,
      ),
    ).toBe(1);
    expect(
      validMinutes({ ...o, fetchedAt: time(0), validUntil: time(65000) }, now),
    ).toBe(2);
    expect(validMinutes({ ...o, validUntil: time(-1000) }, now)).toBe(0);
  });
  it("台北販售日期可跨日", () =>
    expect(localStamp(Date.parse("2026-12-17T16:12:00Z"))).toBe(
      "2026-12-18T00:12",
    ));
  it("實際門市有唯一編號及地址，皆位於 500 公尺內", () => {
    expect(stores.length).toBe(13);
    expect(new Set(stores.map((o) => o.id)).size).toBe(stores.length);
    expect(new Set(stores.map((o) => o.address)).size).toBe(stores.length);
    for (const place of stores)
      expect(inRadius(distance(campus, place))).toBe(true);
  });
  for (const target of [490, 499, 499.9, 500, 500.1, 501, 510]) {
    it("依實際距離篩選 " + target + "m", () => {
      const metres = distance(campus, {
        ...campus,
        lat: campus.lat + ((target / 6371000) * 180) / Math.PI,
      });
      expect(metres).toBeCloseTo(target, 7);
      expect(inRadius(metres)).toBe(target <= 500);
    });
  }
  for (const invalid of [
    { distance: 501 },
    { validUntil: time(0) },
    { observedAt: time(-600001) },
    { observedAt: time(1) },
    { fetchedAt: time(-600001) },
  ]) {
    it("排除" + JSON.stringify(invalid), () =>
      expect(stillValid({ ...o, ...invalid }, now)).toBe(false),
    );
  }
});

import proof from "./storeAudit.json";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

describe("門市查核與來源", () => {
  it("每一家都能回溯店名證據，不含即時庫存欄位", () => {
    expect(Object.keys(proof.signs).sort()).toEqual(
      stores.map((s) => s.id).sort(),
    );
    for (const shop of stores) {
      expect(Object.keys(shop).sort()).toEqual([
        "address",
        "id",
        "lat",
        "lng",
        "store",
      ]);
      const kind = proof.signs[shop.id as keyof typeof proof.signs];
      expect(kind === "atm" || kind === "family").toBe(true);
      expect(proof.sources[kind as keyof typeof proof.sources]).toMatch(
        /^https:\/\//,
      );
    }
  });
  it("門市更新後必須同步核對原始資料", () => {
    const bytes = readFileSync(new URL("./campusStores.json", import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      proof.files.bundled,
    );
  });
});
