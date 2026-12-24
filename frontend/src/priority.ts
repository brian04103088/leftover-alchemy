import { daysLeft, type Item } from "./domain";
import rules from "./foodRules.json";

export const diets = {
  meat: "肉類與海鮮",
  egg: "蛋類",
  milk: "乳品",
  soy: "黃豆",
} as const;
export type Avoid = keyof typeof diets;
const foods = new Map<string, { family: string; tags: string[] }>();
for (const [names, family, tags] of rules.foods as [
  string,
  string,
  string[],
][]) {
  for (const alias of names.split(" ")) foods.set(alias, { family, tags });
}
const pack = new RegExp(rules.pack);
const prefix = new RegExp(rules.prefix);
function identify(name: string) {
  const key = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s/g, "")
    .replace(pack, "");
  return foods.get(key) ?? foods.get(key.replace(prefix, ""));
}
export function allowed(name: string, avoid: Avoid[]) {
  if (!avoid.length) return true;
  const food = identify(name);
  return !!food && !avoid.some((id) => food.tags.includes(id));
}

const rank = (family: string) =>
  ["tofu", "egg", "meat"].includes(family)
    ? 0
    : ["veg", "mushroom", "root"].includes(family)
      ? 1
      : ["rice", "grain", "bread", "noodle"].includes(family)
        ? 2
        : family === "aroma"
          ? 4
          : 3;

// A missing date can be considered manually but cannot establish urgency.
export function prioritize(items: Item[], today: string, avoid: Avoid[]) {
  const valid = items.filter(
    (i) =>
      Number.isFinite(i.quantity) &&
      i.quantity > 0 &&
      daysLeft(i.expiry, today) >= 0,
  );
  const candidates = valid
    .filter((i) => i.expiry && allowed(i.name, avoid) && identify(i.name))
    .sort(
      (a, b) =>
        daysLeft(a.expiry, today) - daysLeft(b.expiry, today) ||
        rank(identify(a.name)!.family) - rank(identify(b.name)!.family) ||
        a.id - b.id,
    );
  const first: Item | undefined = candidates[0];
  const sameDay = candidates.filter((i) => i.expiry === first?.expiry);
  const left = first ? daysLeft(first.expiry, today) : Infinity;
  const reason = !first
    ? !valid.length
      ? "目前沒有可用庫存，先把食材放進冰箱。"
      : "沒有符合條件且效期明確的食材。可補上日期或調整飲食條件。"
    : (left === 0
        ? "今天到期"
        : left === 1
          ? "明天到期"
          : "效期最近，還有 " + left + " 天") +
      (sameDay.length > 1
        ? rank(identify(first.name)!.family) === 0
          ? "，同日到期的食材中，先選它當主菜。"
          : "，同日到期先挑能搭配的食材。"
        : "，建議這餐先用，其他食材可以留到下一餐。");
  return {
    first,
    reason,
    suggested: candidates.slice(0, 4),
    due: valid.filter((i) => i.expiry === today),
    expired: items.filter((i) => daysLeft(i.expiry, today) < 0).length,
    unknown: valid.filter((i) => !i.expiry).length,
    excluded: valid.filter(
      (i) => i.expiry && (!identify(i.name) || !allowed(i.name, avoid)),
    ).length,
  };
}
export const version = "V5.1";
export function newRequestId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  return Array.from(
    b,
    (v, i) =>
      ([4, 6, 8, 10].includes(i) ? "-" : "") + v.toString(16).padStart(2, "0"),
  ).join("");
}
