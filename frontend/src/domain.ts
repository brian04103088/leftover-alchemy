export type Page = "home" | "fridge" | "radar" | "cook";
export type Mode = "demo" | "live";
export type Preference = "auto" | "quick" | "soup" | "light" | "protein";
export type Draft = {
  name: string;
  quantity: number;
  unit: string;
  expiry: string | null;
};
export type Item = Draft & { id: number };
export type Usage = Item & { planned: number | null };
export type Offer = {
  observedQuantity?: number | null;
  id: string;
  store: string;
  lat: number;
  lng: number;
  name: string;
  price: number;
  distance: number;
  validUntil: string;
  fetchedAt: string;
  observedAt?: string;
  personal?: boolean;
};
export type Recipe = {
  requestId: string;
  usage: Usage[];
  title: string;
  minutes: number;
  ingredients: string[];
  steps: string[];
  carbs: number | null;
  protein: number | null;
  source: string;
  note: string;
  rationale: string;
  style: string;
  agents: string[];
  checks: string[];
  purchaseTotal: number;
  usedFoods: string[];
  hasAlternative: boolean;
};
export type Health = {
  vision: boolean;
  provider: "local" | "gemini" | "ollama";
  planner: "local" | "qwen" | "gemini" | "ollama";
};
export type Point = { lat: number; lng: number };
export const campus = { lat: 25.1755, lng: 121.45 };
// Match the API on the exact radius, before rounding to displayed metres.
export const inRadius = (metres: number) => metres >= 0 && metres <= 500 + 1e-7;
export function distance(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const arc =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, arc)));
}
export const localStamp = (now = Date.now()) =>
  new Date(now + 8 * 3600000).toISOString().slice(0, 16);
export function lastValidMs(item: Offer) {
  return Math.min(
    Date.parse(item.validUntil) - 1,
    Date.parse(item.fetchedAt) + 600000,
    item.observedAt ? Date.parse(item.observedAt) + 600000 : Infinity,
  );
}
export function validMinutes(item: Offer, now = Date.now()) {
  return Math.max(0, Math.ceil((lastValidMs(item) - now) / 60000));
}

export async function api<T>(
  mode: Mode,
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = new AbortController();
  const cancel = () => timeout.abort();
  signal?.addEventListener("abort", cancel);
  const timer = setTimeout(cancel, 90000);
  try {
    const r = await fetch("/api/" + path, {
      method,
      headers: {
        "X-Pantry-Mode": mode,
        ...(data ? { "Content-Type": "application/json" } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      signal: timeout.signal,
    });
    if (r.status === 204) return undefined as T;
    const body = await r.json().catch(() => null);
    if (!r.ok || !body)
      throw Error(
        typeof body?.detail === "string"
          ? body.detail
          : r.status === 429
            ? "操作太頻繁了，請稍後再試。"
            : "服務暫時無法使用，請稍後重試。",
      );
    return body;
  } catch (e) {
    if (timeout.signal.aborted) throw Error("已中止連線，請重試。");
    if (e instanceof TypeError)
      throw Error("連不上廚房服務，請確認網路後重試。");
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
export const day = (offset = 0, now = Date.now()) =>
  new Date(now + 8 * 36e5 + offset * 864e5).toISOString().slice(0, 10);
export function daysLeft(expiry: string | null, today = day()) {
  return expiry ? (Date.parse(expiry) - Date.parse(today)) / 864e5 : Infinity;
}
export function expiryText(n: number) {
  if (n === Infinity) return "未設期限";
  if (n < 0) return "已過期";
  if (n === 0) return "今天到期";
  if (n === 1) return "明天到期";
  return "還有 " + n + " 天";
}
export function stillValid(o: Offer, now = Date.now()) {
  return (
    (!o.observedAt || Date.parse(o.observedAt) <= now) &&
    now <= lastValidMs(o) &&
    inRadius(o.distance)
  );
}
export const time = (value: string) =>
  new Date(value).toLocaleTimeString("zh-TW", {
    timeZone: "Asia/Taipei",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
export const examples = (): Draft[] => [
  { name: "番茄", quantity: 2, unit: "顆", expiry: day(1) },
  { name: "雞蛋", quantity: 3, unit: "顆", expiry: day(4) },
  { name: "白飯", quantity: 1, unit: "碗", expiry: day(0) },
  { name: "青蔥", quantity: 2, unit: "根", expiry: day(2) },
];
export const blank = (): Draft => ({
  name: "",
  quantity: 1,
  unit: "顆",
  expiry: null,
});
export const toggle = <T>(list: T[], item: T) =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
export function activePage(): Page | "preview" {
  const p = location.hash.slice(1);
  return p === "preview" || p === "fridge" || p === "cook" || p === "radar"
    ? p
    : "home";
}
export async function resizePhoto(file: File) {
  if (!file.type.startsWith("image/") || file.size > 25 * 1024 * 1024)
    throw Error("請選擇小於 25 MB 的照片。");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw Error("無法讀取這張照片，請試用 JPG 或 PNG。");
    });
    const scale = Math.min(
      1,
      1440 / Math.max(img.naturalHeight, img.naturalWidth),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}
