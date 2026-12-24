import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock3,
  Eye,
  Pause,
  Play,
  RotateCcw,
  ShoppingBag,
} from "lucide-react";
import {
  day,
  daysLeft,
  localStamp,
  stillValid,
  time,
  validMinutes,
  type Item,
  type Offer,
  type Usage,
} from "./domain";
import { prioritize, allowed, type Avoid } from "./priority";
import { FoodIcon, Scene } from "./Scene";
import { Tonight } from "./Tonight";
import "./usage.css";

export const previewVersion = "V5.1";

const taipeiAt = (date: string, clock: string) =>
  date + "T" + clock + ":00+08:00";
const shiftDay = (date: string, offset: number) =>
  day(offset, Date.parse(taipeiAt(date, "00:00")));

// A preset belongs to the device's Taipei day when selected. On a real
// rollover (including a suspended tab), resume the actual Taipei minute.
type Preset = { base: string; clock: string; tomorrow: boolean };
export function previewTime(wall: string, preset: Preset) {
  const deviceDay = wall.slice(0, 10);
  if (preset.base !== deviceDay) {
    return { today: deviceDay, clock: wall.slice(11, 16) };
  }
  return {
    today: preset.tomorrow ? shiftDay(deviceDay, 1) : deviceDay,
    clock: preset.clock,
  };
}

function useTaipeiMinute() {
  const [wall, setWall] = useState(() => localStamp());
  useEffect(() => {
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      setWall(localStamp(now));
      timer = window.setTimeout(sync, 60000 - (now % 60000));
    };
    sync();
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return wall;
}

const presets = ["18:05", "18:08", "18:16", "23:55", "00:05", "00:06"];
const stores = [
  {
    store: "學園店",
    name: "蘑菇",
    price: 15,
    distance: 115,
    observedQuantity: 2,
    seen: "18:03",
    until: "19:10",
  },
  {
    store: "書香店",
    name: "雞胸肉",
    price: 39,
    distance: 254,
    observedQuantity: 1,
    seen: "18:00",
    until: "19:20",
  },
  {
    store: "日光店",
    name: "青江菜",
    price: 18,
    distance: 338,
    observedQuantity: 3,
    seen: "18:02",
    until: "18:07",
  },
];
function sampleOffers(date: string): Offer[] {
  return stores.map(({ seen, until, ...store }, i) => ({
    ...store,
    id: String(i),
    lat: 0,
    lng: 0,
    observedAt: taipeiAt(date, seen),
    fetchedAt: taipeiAt(date, seen),
    validUntil: taipeiAt(date, until),
  }));
}

export function sampleItems(
  startDay: string,
  tofuExpiry: string | null,
): Item[] {
  return [
    { id: 1, name: "豆腐", quantity: 1, unit: "盒", expiry: tofuExpiry },
    {
      id: 2,
      name: "番茄",
      quantity: 2,
      unit: "顆",
      expiry: shiftDay(startDay, 1),
    },
    {
      id: 3,
      name: "白飯",
      quantity: 1,
      unit: "碗",
      expiry: shiftDay(startDay, 2),
    },
    {
      id: 4,
      name: "雞蛋",
      quantity: 3,
      unit: "顆",
      expiry: shiftDay(startDay, 3),
    },
  ];
}

const timeline = ["效期優先", "看附近", "核對用量"];
const titles = ["從冰箱挑主角", "看看附近的紀錄", "這餐用了多少？"];
const tips = [
  "改動豆腐的效期，看看今晚要先用誰。",
  "這三家都是虛構門市。試著推進時間，看看哪些紀錄會失效。",
  "調整實際用量，試算冰箱還剩多少。",
];

export function listExpiredNames(items: Item[], today: string): string[] {
  return items.filter((i) => daysLeft(i.expiry, today) < 0).map((i) => i.name);
}

export function formatTaipeiDateTime(iso: string): string {
  const ms = Date.parse(iso);
  return day(0, ms) + " " + time(iso);
}

export function formatClockDelta(targetMs: number, nowMs: number): string {
  const diffMinutes = Math.round((nowMs - targetMs) / 60000);
  if (diffMinutes === 0) return "與模擬時間相同";
  if (diffMinutes > 0) return "距模擬時間 " + diffMinutes + " 分鐘前";
  return "模擬時間後 " + Math.abs(diffMinutes) + " 分鐘";
}

export function describeObservation(o: Offer, nowMs: number) {
  const observedIso = o.observedAt ?? o.fetchedAt;
  const observedMs = Date.parse(observedIso);
  const untilMs = Date.parse(o.validUntil);
  const future = observedMs > nowMs;
  const closed = untilMs <= nowMs;
  const stale = !future && nowMs - observedMs > 600000;
  const valid = stillValid(o, nowMs);
  const statusLabel = future
    ? "尚未觀察"
    : closed
      ? "已停售"
      : !valid || stale
        ? "已逾時"
        : "可搭配";
  const metaText =
    "虛構門市・" +
    o.store +
    " · " +
    o.distance +
    " m · 當時看到 " +
    (o.observedQuantity ?? 0) +
    " 件 · 非即時庫存";
  const observedText =
    "觀察時間：" +
    formatTaipeiDateTime(observedIso) +
    "（" +
    formatClockDelta(observedMs, nowMs) +
    " · 台北時間 UTC+8）";
  const untilDetail = future
    ? "尚未觀察"
    : closed
      ? "已停售"
      : stale || !valid
        ? "逾 10 分鐘已逾時"
        : validMinutes(o, nowMs) === 0
          ? "觀察滿 10 分鐘，現在仍有效"
          : "尚餘 " + validMinutes(o, nowMs) + " 分鐘有效";
  const untilText =
    "販售截止：" +
    formatTaipeiDateTime(o.validUntil) +
    "（台北時間 UTC+8 · " +
    untilDetail +
    "）· 非即時庫存";
  return {
    future,
    closed,
    stale,
    valid,
    statusLabel,
    metaText,
    observedText,
    untilText,
  };
}

export type ObservationDraft = {
  store: number;
  name: string;
  price: string;
  count: string;
  seenDate?: string;
  nextDay?: boolean;
  seen: string;
  until: string;
};
export type ObservationField = "name" | "price" | "count" | "seen" | "until";
export type ObservationErrors = Partial<Record<ObservationField, string>>;

// Both validation and saving must interpret the two date controls identically.
export function observationTimes(draft: ObservationDraft, today: string) {
  const seenDate = draft.seenDate ?? today;
  const untilDate = draft.nextDay ? shiftDay(seenDate, 1) : seenDate;
  const observedAt = taipeiAt(seenDate, draft.seen);
  return {
    observedAt,
    fetchedAt: observedAt,
    validUntil: taipeiAt(untilDate, draft.until),
  };
}

export function validateObservationDraft(
  draft: ObservationDraft,
  today: string,
  clock: string,
  badInput: Partial<Record<ObservationField, boolean>> = {},
): ObservationErrors {
  const now = Date.parse(taipeiAt(today, clock));
  const { observedAt, validUntil } = observationTimes(draft, today);
  const seenMs = Date.parse(observedAt);
  const untilMs = Date.parse(validUntil);
  const errors: ObservationErrors = {};

  const trimmedName = draft.name.trim();
  if (!trimmedName) {
    errors.name = "請填寫品項名稱。";
  } else if (trimmedName.length > 60) {
    errors.name = "品項名稱最多 60 字。";
  }

  const rawPrice = draft.price.trim();
  if (badInput.price) {
    errors.price = "折後價請填 0 以上的整數。";
  } else if (!rawPrice) {
    errors.price = "請填寫折後價。";
  } else if (!/^-?\d+(?:\.\d+)?$/.test(rawPrice)) {
    errors.price = "折後價請填 0 以上的整數。";
  } else {
    const price = Number(rawPrice);
    if (price < 0) {
      errors.price = "折後價不可為負數，請填 0 以上的金額。";
    } else if (!Number.isInteger(price) || price > 10000000) {
      errors.price = "折後價請填 0 到 10,000,000 的整數。";
    }
  }

  const rawCount = draft.count.trim();
  if (badInput.count) {
    errors.count = "當時看到件數請填 1 以上的正整數。";
  } else if (!rawCount) {
    errors.count = "請填寫當時看到的件數。";
  } else if (!/^-?\d+(?:\.\d+)?$/.test(rawCount)) {
    errors.count = "當時看到件數請填 1 以上的正整數。";
  } else {
    const count = Number(rawCount);
    if (count < 1) {
      errors.count = "件數至少為 1 件，不可填 0 或負數。";
    } else if (!Number.isInteger(count) || count > 99999) {
      errors.count = "件數請填 1 到 99,999 的正整數。";
    }
  }

  const validClock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const seenOk = validClock.test(draft.seen) && Number.isFinite(seenMs);
  if (!seenOk) {
    errors.seen = "請填寫看到時間。";
  } else {
    if (seenMs > now) {
      errors.seen = "看到時間不可晚於模擬時間（" + clock + "）。";
    } else if (now - seenMs > 600000) {
      errors.seen = "看到時間距模擬時間（" + clock + "）超過 10 分鐘，已逾時。";
    }
  }

  const untilOk = validClock.test(draft.until) && Number.isFinite(untilMs);
  if (!untilOk) {
    errors.until = "請填寫販售截止時間。";
  } else if (seenOk && untilMs <= seenMs) {
    errors.until = "販售截止時間必須晚於看到時間（" + draft.seen + "）。";
  } else if (untilMs <= now) {
    errors.until = "販售截止時間需晚於目前模擬時間（" + clock + "）。";
  }

  return errors;
}

export function readPreviewUsageAmount(
  text: string,
  item: Usage,
  today = day(),
): number | string {
  const raw = text.trim();
  if (!raw) return "請填寫用量，沒用到請填 0。";
  if (!/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(raw))
    return "請填 0 或正數，最多三位小數。";
  const used = Number(raw);
  if (used > 0 && item.expiry && item.expiry < today)
    return "已過期，請先重新核對冰箱。";
  if (used > item.quantity)
    return "用量超過庫存，最多 " + item.quantity + " " + item.unit + "。";
  return used;
}

export function remainingStock(item: Item, used: number): number {
  return (Math.round(item.quantity * 1000) - Math.round(used * 1000)) / 1000;
}

export function formatUsageEstimate(item: Item, used: number): string {
  return (
    "模擬用量 " +
    used +
    " " +
    item.unit +
    " · 試算剩餘 " +
    remainingStock(item, used) +
    " " +
    item.unit
  );
}

type PreviewActualUse = Item & { used: number };

// Keep actions in normal document flow. Reveal them only as far as the
// current field (or the start of the list) can stay on screen.
function revealActions(group: HTMLElement | null, anchor?: HTMLElement | null) {
  if (
    !group ||
    !window.matchMedia("(max-width: 840px), (pointer: coarse)").matches
  )
    return;
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const bottom = top + (viewport?.height ?? window.innerHeight);
  const gap = parseFloat(getComputedStyle(group).scrollMarginBottom) || 0;
  const overflow = group.getBoundingClientRect().bottom + gap - bottom;
  const room = (anchor ?? group).getBoundingClientRect().top - top - 12;
  if (overflow > 1 && room > 0)
    window.scrollBy(0, Math.ceil(Math.min(overflow, room)));
}

function PreviewUsageReview({
  usage,
  today,
  onCancel,
}: {
  usage: Usage[];
  today: string;
  onCancel: () => void;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<PreviewActualUse[]>();
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = actions.current;
    const review = bar?.closest<HTMLElement>(".usage-review");
    if (!review || !bar) return;
    let frame = 0;
    const align = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        const editing =
          field instanceof HTMLInputElement && review.contains(field);
        const start = editing
          ? field
          : review.querySelector<HTMLElement>(".usage-line");
        revealActions(bar, start ?? review);
      });
    };
    const resize = () => {
      if (review.contains(document.activeElement)) align();
    };
    align();
    review.addEventListener("focusin", align);
    review.addEventListener("focusout", align);
    window.visualViewport?.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      review.removeEventListener("focusin", align);
      review.removeEventListener("focusout", align);
      window.visualViewport?.removeEventListener("resize", resize);
    };
  }, [usage.length, !!result]);
  useEffect(() => {
    // Recheck the dated summary, retaining the typed amounts by item ID.
    setResult(undefined);
    setError("");
  }, [today]);
  const complete = !!result;
  const rows = usage.map((item) => {
    const text = draft[item.id] ?? String(item.planned ?? "");
    return { item, text, amount: readPreviewUsageAmount(text, item, today) };
  });

  function cancelReview() {
    setDraft({});
    setChecked(false);
    setError("");
    setResult(undefined);
    onCancel();
  }

  function submit() {
    if (complete) return;
    setChecked(true);
    setError("");
    const changes: PreviewActualUse[] = [];
    for (const { item, amount } of rows) {
      if (typeof amount === "string") {
        document.getElementById(id + "-" + item.id)?.focus();
        return;
      }
      if (amount > 0) {
        const { id: itemId, name, unit, quantity, expiry } = item;
        changes.push({
          id: itemId,
          name,
          unit,
          quantity,
          expiry,
          used: amount,
        });
      }
    }
    if (changes.length === 0) {
      setError("所有用量都為 0，未扣除任何食材。");
      requestAnimationFrame(() => alert.current?.focus());
      return;
    }
    setResult(changes);
    requestAnimationFrame(() => heading.current?.focus());
  }

  return (
    <section
      className="usage-review"
      aria-labelledby={id}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancelReview();
        }
      }}
    >
      <h3 id={id} ref={heading} tabIndex={-1}>
        {complete ? (
          <CheckCircle2 aria-hidden />
        ) : (
          <ClipboardCheck aria-hidden />
        )}
        {complete ? "試算完成" : "核對實際用量"}
      </h3>
      {complete ? (
        <>
          <p className="usage-summary" role="status">
            下方為模擬剩餘量，冰箱沒有變動。按「返回範例」或 Esc 可還原。
          </p>
          {result.map((item) => (
            <div className="usage-record" key={item.id}>
              <b>{item.name}</b>
              <span>
                模擬用量 {item.used} {item.unit}
              </span>
              <span>
                試算剩餘 {remainingStock(item, item.used)} {item.unit}
              </span>
            </div>
          ))}
        </>
      ) : (
        <>
          <p className="usage-summary">沒用到請填 0。試算不會更動冰箱。</p>
          {rows.map(({ item, text, amount }, index) => {
            const field = id + "-" + item.id;
            const duplicate = rows.some(
              (row) => row.item.id !== item.id && row.item.name === item.name,
            );
            const invalid =
              typeof amount === "string" &&
              (checked || draft[item.id] !== undefined);
            const validAmount = typeof amount === "number" ? amount : null;
            const label = item.name + "實際用量（" + item.unit + "）";
            const describedBy = [
              field + "-plan",
              validAmount !== null ? field + "-estimate" : "",
              invalid ? field + "-error" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <div className="usage-line" key={item.id}>
                <div className="usage-food">
                  <FoodIcon name={item.name} size={36} />
                  <div>
                    <b>{item.name}</b>
                    {duplicate && (
                      <small>
                        第 {index + 1} 筆 · {item.expiry ?? "未填效期"}
                      </small>
                    )}
                    <small className="usage-plan" id={field + "-plan"}>
                      <span>
                        庫存 {item.quantity} {item.unit}
                      </span>
                      <br />
                      {item.planned === null
                        ? "無法換算，請手填"
                        : "預計 " + item.planned + " " + item.unit}
                    </small>
                  </div>
                </div>
                <label htmlFor={field}>
                  <span className="usage-label">實際用量</span>
                  <span className="usage-control">
                    <input
                      id={field}
                      name="used"
                      type="text"
                      inputMode="decimal"
                      enterKeyHint="done"
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing)
                          e.currentTarget.blur();
                      }}
                      autoComplete="off"
                      placeholder="手填"
                      aria-label={
                        duplicate ? label + " 第" + (index + 1) + "筆" : label
                      }
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      value={text}
                      onChange={(e) => {
                        setDraft({ ...draft, [item.id]: e.target.value });
                        setError("");
                      }}
                    />
                    {item.unit}
                  </span>
                </label>
                {validAmount !== null && (
                  <p className="usage-estimate" id={field + "-estimate"}>
                    {formatUsageEstimate(item, validAmount)}
                  </p>
                )}
                {invalid && (
                  <p
                    className="usage-warning"
                    id={field + "-error"}
                    role="alert"
                  >
                    {amount}
                  </p>
                )}
              </div>
            );
          })}
          {error && (
            <p className="error" ref={alert} tabIndex={-1} role="alert">
              {error}
            </p>
          )}
        </>
      )}
      <div className="usage-actions" ref={actions}>
        <button
          type="button"
          className={complete ? "primary grow" : "outline"}
          onClick={cancelReview}
        >
          {complete ? "返回範例" : "取消試算"}
        </button>
        {!complete && (
          <button type="button" className="primary grow" onClick={submit}>
            試算剩餘量
          </button>
        )}
      </div>
    </section>
  );
}

export function Preview({ initialPaused }: { initialPaused: boolean }) {
  const formId = useId();
  const [paused, pause] = useState(initialPaused);
  const [step, setStep] = useState(0);
  const wall = useTaipeiMinute();
  const deviceDay = wall.slice(0, 10);
  const [startDay, setStartDay] = useState(deviceDay);
  const [expiry, setExpiry] = useState<string | null>(startDay);
  const [avoid, setAvoid] = useState<Avoid[]>([]);
  const [preset, setPreset] = useState<Preset>({
    base: deviceDay,
    clock: "18:05",
    tomorrow: false,
  });
  const { today, clock } = previewTime(wall, preset);
  const [store, setStore] = useState(0);
  const [picked, setPicked] = useState<number>();
  const [previewOffers, setObservations] = useState(() =>
    sampleOffers(startDay),
  );
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<ObservationDraft>(() => ({
    store: 0,
    name: stores[0].name,
    price: String(stores[0].price),
    count: String(stores[0].observedQuantity),
    seenDate: startDay,
    seen: "18:05",
    until: stores[0].until,
  }));
  const [touched, setTouched] = useState<
    Partial<Record<ObservationField, boolean>>
  >({});
  const [badInput, setBadInput] = useState<
    Partial<Record<ObservationField, boolean>>
  >({});
  const [submitted, setSubmitted] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [revision, rerun] = useState(0);
  const steps = useRef<HTMLDivElement>(null);
  const formTriggerRef = useRef<HTMLButtonElement>(null);
  const storeSelectRef = useRef<HTMLSelectElement>(null);

  const now = Date.parse(taipeiAt(today, clock));
  const items = sampleItems(startDay, expiry);
  const basePlan = prioritize(items, today, avoid);
  const plan = {
    ...basePlan,
    reason:
      basePlan.first && !basePlan.reason.startsWith(basePlan.first.name)
        ? basePlan.first.name + "：" + basePlan.reason
        : basePlan.reason,
  };
  const expiredNames = listExpiredNames(items, today);

  const selected = picked === undefined ? null : previewOffers[picked];
  const usable =
    selected && allowed(selected.name, avoid) && stillValid(selected, now)
      ? selected
      : null;

  const formErrors = validateObservationDraft(draft, today, clock, badInput);
  const seenDate = draft.seenDate ?? today;
  const yesterday = shiftDay(today, -1);
  const nextDate = shiftDay(seenDate, 1);
  const seenDates = [...new Set([today, yesterday, seenDate])];

  const focusStep = (n: number) => {
    setStep(n);
    setStatusMessage("");
    requestAnimationFrame(() => {
      steps.current
        ?.querySelectorAll("button")
        [n]?.focus({ preventScroll: true });
      steps.current?.scrollIntoView?.({ block: "start" });
    });
  };

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    setStatusMessage("");
  }, [today, clock]);
  useEffect(() => {
    if (picked !== undefined && !usable) setPicked(undefined);
  }, [picked, usable]);

  function makeDraft(targetStore: number): ObservationDraft {
    const target = previewOffers[targetStore];
    const lastSale = time(target.validUntil);
    const cutoff =
      lastSale > clock ? lastSale : time(new Date(now + 600000).toISOString());
    return {
      store: targetStore,
      name: target.name,
      price: String(target.price),
      count: String(target.observedQuantity),
      seenDate: today,
      seen: clock,
      until: cutoff,
      nextDay: cutoff < clock,
    };
  }

  function openForm() {
    setDraft(makeDraft(store));
    setTouched({});
    setBadInput({});
    setSubmitted(false);
    setStatusMessage("");
    setFormOpen(true);
    requestAnimationFrame(() => {
      const select = storeSelectRef.current;
      select?.focus({ preventScroll: true });
      if (select?.form) {
        select.form.scrollIntoView({ block: "nearest" });
        revealActions(select.form, select.form);
      }
    });
  }

  function cancelForm() {
    formTriggerRef.current?.focus();
    setFormOpen(false);
    setDraft(makeDraft(store));
    setTouched({});
    setBadInput({});
    setSubmitted(false);
    setStatusMessage("");
    requestAnimationFrame(() => {
      formTriggerRef.current?.focus();
    });
  }

  function handleObservationSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitted(true);
    const fieldOrder: ObservationField[] = [
      "name",
      "price",
      "count",
      "seen",
      "until",
    ];
    const firstInvalid = fieldOrder.find((f) => !!formErrors[f]);
    if (firstInvalid) {
      document.getElementById(formId + "-" + firstInvalid)?.focus();
      return;
    }
    const targetStore = draft.store;
    setStore(targetStore);
    setObservations((prev) =>
      prev.map((s, i) =>
        i === targetStore
          ? {
              ...s,
              ...observationTimes(draft, today),
              name: draft.name.trim(),
              price: Number(draft.price.trim()),
              observedQuantity: Number(draft.count.trim()),
            }
          : s,
      ),
    );
    setPicked(undefined);
    setSubmitted(false);
    setTouched({});
    setBadInput({});
    setStatusMessage("已更新本頁模擬紀錄，沒有寫入冰箱。");
  }

  function reset() {
    setStartDay(deviceDay);
    setExpiry(deviceDay);
    setAvoid([]);
    setStep(0);
    setPreset({ base: deviceDay, clock: "18:05", tomorrow: false });
    setStore(0);
    setObservations(sampleOffers(deviceDay));
    setPicked(undefined);
    setFormOpen(false);
    setTouched({});
    setBadInput({});
    setSubmitted(false);
    setStatusMessage("");
    rerun((x) => x + 1);
    window.scrollTo(0, 0);
  }

  const showError = (field: ObservationField) =>
    !!formErrors[field] && (submitted || !!touched[field]);

  return (
    <div className={"app preview" + (paused ? " is-paused" : "")}>
      <header className="top">
        <div className="shell bar">
          <a className="brand" href="#home" aria-label="離開唯讀體驗，回到網站">
            <img width="40" height="40" src="/pot.svg" alt="" />
            剩食鍊金術
          </a>
          <div className="right">
            <button className="text" onClick={reset}>
              <RotateCcw />
              重設範例
            </button>
            <button
              className="round play"
              onClick={() => pause(!paused)}
              aria-label={paused ? "播放動畫" : "暫停動畫"}
            >
              {paused ? <Play /> : <Pause />}
            </button>
          </div>
        </div>
      </header>
      <main className="shell">
        <div className={"hero " + ["fridge", "radar", "cook"][step]}>
          <div className="copy">
            <span className="preview-tag">
              <Eye />
              {previewVersion} · 唯讀體驗
            </span>
            <h1>{titles[step]}</h1>
            <p>{tips[step]}</p>
            <p className="preview-note">全程使用模擬資料，不讀寫你的冰箱。</p>
          </div>
          <div className="art">
            <Scene
              className="model"
              page={step === 0 ? "fridge" : step === 1 ? "radar" : "cook"}
              items={plan.suggested}
              open
              selected={!!usable}
              paused={paused}
              phase={step === 2 ? "done" : "idle"}
              dish={step === 2 ? "蔬菜湯飯" : undefined}
            />
          </div>
        </div>
        <div
          ref={steps}
          className="preview-steps"
          role="group"
          aria-label="體驗步驟"
        >
          {timeline.map((s, i) => (
            <button
              key={s}
              aria-current={step === i ? "step" : undefined}
              onClick={() => focusStep(i)}
            >
              <span>{i + 1}</span>
              {s}
            </button>
          ))}
        </div>
        <section className="preview-clock" aria-label="台北模擬時鐘">
          <div className="sample-date">
            <strong aria-live="polite">
              <Clock3 />
              模擬時間 {today} {clock}
              <small>台北時間 UTC+8</small>
            </strong>
            <div role="group" aria-label="選擇模擬時間">
              {presets.map((t) => {
                const tomorrow = t.startsWith("00:");
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={
                      clock === t && (today !== deviceDay) === tomorrow
                    }
                    onClick={() => {
                      setPreset({ base: deviceDay, clock: t, tomorrow });
                      setPicked(undefined);
                    }}
                  >
                    {tomorrow ? "翌日 " : ""}
                    {t}
                  </button>
                );
              })}
            </div>
          </div>
          {expiredNames.length > 0 && (
            <p className="help danger-text" role="status">
              已排除過期食材（{expiredNames.length} 項）：
              {expiredNames.join("、")}（不列入推薦配餐）
            </p>
          )}
        </section>
        {step === 0 && (
          <Tonight
            plan={plan}
            avoid={avoid}
            change={(ids) => {
              setAvoid(ids);
              setPicked(undefined);
            }}
            preview
            tools={
              <>
                <div className="sample-date">
                  <strong>豆腐效期{expiry && " " + expiry}</strong>
                  <div>
                    {(
                      [
                        [0, "今天"],
                        [4, "4 天後"],
                        [-1, "已過期"],
                        [null, "未設定"],
                      ] as const
                    ).map(([n, label]) => (
                      <button
                        type="button"
                        key={label}
                        aria-pressed={
                          n === null
                            ? expiry === null
                            : n === -1
                              ? expiry !== null && expiry < today
                              : expiry === shiftDay(today, n)
                        }
                        onClick={() =>
                          setExpiry(n === null ? null : shiftDay(today, n))
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="help" style={{ margin: "10px 0 0" }}>
                  今天到期規則（台北時間 UTC+8）。食材在到期日 23:59
                  仍可優先配餐，翌日 00:00 起自動排除。
                </p>
              </>
            }
          >
            <button className="primary" onClick={() => focusStep(1)}>
              下一步，看附近
              <ArrowRight />
            </button>
          </Tonight>
        )}
        {step === 1 && (
          <section className="card preview-radar">
            <div className="heading">
              <h2>
                <span className="tile radar">
                  <ShoppingBag />
                </span>
                三店模擬紀錄
              </h2>
              <span className="preview-tag">500 公尺內 · 非即時庫存</span>
            </div>
            <p className="help">
              件數只代表觀察當下的數量。超過 10
              分鐘或到達販售截止時間，就不能加入配餐。
            </p>
            {previewOffers.map((o, i) => {
              const info = describeObservation(o, now);
              const eligible = allowed(o.name, avoid);
              const actionLabel = info.future
                ? "尚未觀察"
                : info.closed
                  ? "已停售"
                  : !info.valid
                    ? "已逾時"
                    : !eligible
                      ? "條件不符"
                      : "搭配";
              return (
                <div className="row" key={o.id}>
                  <FoodIcon name={o.name} />
                  <div className="grow">
                    <b>
                      {o.name} · ${o.price}
                    </b>
                    <small>{info.metaText}</small>
                    <small>{info.observedText}</small>
                    <small>{info.untilText}</small>
                  </div>
                  <button
                    type="button"
                    className="sample-pick"
                    disabled={!info.valid || !eligible}
                    aria-pressed={usable?.id === o.id}
                    aria-label={o.store + o.name + actionLabel}
                    onClick={() => setPicked(picked === i ? undefined : i)}
                  >
                    {info.future ? (
                      "尚未觀察"
                    ) : info.closed ? (
                      "已停售"
                    ) : !info.valid ? (
                      "已逾時"
                    ) : !eligible ? (
                      "條件不符"
                    ) : picked === i ? (
                      <>
                        <Check />
                        已選
                      </>
                    ) : (
                      "搭配"
                    )}
                  </button>
                </div>
              );
            })}
            <div className="sample-adjust">
              <button
                type="button"
                ref={formTriggerRef}
                className="text"
                aria-expanded={formOpen}
                aria-controls={formOpen ? formId : undefined}
                style={{
                  minHeight: 44,
                  fontWeight: 650,
                  color: "var(--forest)",
                  padding: "8px 0",
                }}
                onClick={() => (formOpen ? cancelForm() : openForm())}
              >
                <ChevronDown
                  aria-hidden
                  style={{
                    transform: formOpen ? "rotate(180deg)" : undefined,
                  }}
                />
                試填一筆觀察紀錄
              </button>
              {formOpen && (
                <form
                  id={formId}
                  noValidate
                  style={{ alignItems: "start" }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      cancelForm();
                    }
                  }}
                  onSubmit={handleObservationSubmit}
                >
                  <p
                    className="help"
                    id={formId + "-note"}
                    style={{ gridColumn: "1 / -1", margin: 0 }}
                  >
                    標示{" "}
                    <span className="danger-text" aria-hidden="true">
                      *
                    </span>{" "}
                    為必填欄位。跨午夜販售請選「翌日」。按「取消」或 Esc
                    可放棄草稿。
                  </p>
                  <label htmlFor={formId + "-store"}>
                    <span>
                      模擬門市{" "}
                      <span className="danger-text" aria-hidden="true">
                        *
                      </span>
                    </span>
                    <select
                      id={formId + "-store"}
                      ref={storeSelectRef}
                      name="store"
                      required
                      aria-required="true"
                      value={draft.store}
                      onChange={(e) => {
                        const nextStore = Number(e.target.value);
                        setDraft(makeDraft(nextStore));
                        setTouched({});
                        setBadInput({});
                        setSubmitted(false);
                        setStatusMessage("");
                      }}
                    >
                      {stores.map((o, i) => (
                        <option key={i} value={i}>
                          {o.store}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label htmlFor={formId + "-name"}>
                    <span>
                      品項{" "}
                      <span className="danger-text" aria-hidden="true">
                        *
                      </span>
                    </span>
                    <input
                      id={formId + "-name"}
                      name="name"
                      type="text"
                      required
                      aria-required="true"
                      maxLength={60}
                      value={draft.name}
                      aria-invalid={showError("name")}
                      aria-describedby={
                        showError("name") ? formId + "-name-err" : undefined
                      }
                      onChange={(e) => {
                        setDraft({ ...draft, name: e.target.value });
                        setTouched({ ...touched, name: true });
                        setStatusMessage("");
                      }}
                      onBlur={() => setTouched({ ...touched, name: true })}
                    />
                    {showError("name") && (
                      <span
                        id={formId + "-name-err"}
                        className="danger-text"
                        role="alert"
                        style={{ fontSize: 13, lineHeight: 1.45 }}
                      >
                        {formErrors.name}
                      </span>
                    )}
                  </label>
                  <label htmlFor={formId + "-price"}>
                    <span>
                      折後價（元）{" "}
                      <span className="danger-text" aria-hidden="true">
                        *
                      </span>
                    </span>
                    <input
                      id={formId + "-price"}
                      name="price"
                      type="number"
                      required
                      aria-required="true"
                      min={0}
                      max={10000000}
                      value={draft.price}
                      aria-invalid={showError("price")}
                      aria-describedby={
                        showError("price") ? formId + "-price-err" : undefined
                      }
                      onChange={(e) => {
                        setDraft({ ...draft, price: e.target.value });
                        setBadInput({
                          ...badInput,
                          price: e.target.validity.badInput,
                        });
                        setTouched({ ...touched, price: true });
                        setStatusMessage("");
                      }}
                      onBlur={() => setTouched({ ...touched, price: true })}
                    />
                    {showError("price") && (
                      <span
                        id={formId + "-price-err"}
                        className="danger-text"
                        role="alert"
                        style={{ fontSize: 13, lineHeight: 1.45 }}
                      >
                        {formErrors.price}
                      </span>
                    )}
                  </label>
                  <label htmlFor={formId + "-count"}>
                    <span>
                      當時看到（件）{" "}
                      <span className="danger-text" aria-hidden="true">
                        *
                      </span>
                    </span>
                    <input
                      id={formId + "-count"}
                      name="count"
                      type="number"
                      required
                      aria-required="true"
                      min={1}
                      max={99999}
                      value={draft.count}
                      aria-invalid={showError("count")}
                      aria-describedby={
                        showError("count") ? formId + "-count-err" : undefined
                      }
                      onChange={(e) => {
                        setDraft({ ...draft, count: e.target.value });
                        setBadInput({
                          ...badInput,
                          count: e.target.validity.badInput,
                        });
                        setTouched({ ...touched, count: true });
                        setStatusMessage("");
                      }}
                      onBlur={() => setTouched({ ...touched, count: true })}
                    />
                    {showError("count") && (
                      <span
                        id={formId + "-count-err"}
                        className="danger-text"
                        role="alert"
                        style={{ fontSize: 13, lineHeight: 1.45 }}
                      >
                        {formErrors.count}
                      </span>
                    )}
                  </label>
                  <label htmlFor={formId + "-seenDate"}>
                    看到日期
                    <select
                      id={formId + "-seenDate"}
                      name="seenDate"
                      value={seenDate}
                      onChange={(e) => {
                        setDraft({ ...draft, seenDate: e.target.value });
                        setTouched({ ...touched, seen: true, until: true });
                        setStatusMessage("");
                      }}
                    >
                      {seenDates.map((date) => (
                        <option key={date} value={date}>
                          {date === today
                            ? "今天 "
                            : date === yesterday
                              ? "昨天 "
                              : ""}
                          {date.slice(5)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label htmlFor={formId + "-seen"}>
                    <span>
                      看到時間{" "}
                      <span className="danger-text" aria-hidden="true">
                        *
                      </span>
                    </span>
                    <input
                      id={formId + "-seen"}
                      name="seen"
                      type="time"
                      required
                      aria-required="true"
                      value={draft.seen}
                      aria-invalid={showError("seen")}
                      aria-describedby={
                        showError("seen") ? formId + "-seen-err" : undefined
                      }
                      onChange={(e) => {
                        setDraft({ ...draft, seen: e.target.value });
                        setTouched({ ...touched, seen: true, until: true });
                        setStatusMessage("");
                      }}
                      onBlur={() => setTouched({ ...touched, seen: true })}
                    />
                    {showError("seen") && (
                      <span
                        id={formId + "-seen-err"}
                        className="danger-text"
                        role="alert"
                        style={{ fontSize: 13, lineHeight: 1.45 }}
                      >
                        {formErrors.seen}
                      </span>
                    )}
                  </label>
                  <label htmlFor={formId + "-cutoffDay"}>
                    截止日期
                    <select
                      id={formId + "-cutoffDay"}
                      name="cutoffDay"
                      value={draft.nextDay ? "next" : "same"}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          nextDay: e.target.value === "next",
                        });
                        setTouched({ ...touched, until: true });
                        setStatusMessage("");
                      }}
                    >
                      <option value="same">同日 {seenDate.slice(5)}</option>
                      <option value="next">翌日 {nextDate.slice(5)}</option>
                    </select>
                  </label>
                  <label htmlFor={formId + "-until"}>
                    <span>
                      販售截止{" "}
                      <span className="danger-text" aria-hidden="true">
                        *
                      </span>
                    </span>
                    <input
                      id={formId + "-until"}
                      name="until"
                      type="time"
                      required
                      aria-required="true"
                      value={draft.until}
                      aria-invalid={showError("until")}
                      aria-describedby={
                        showError("until") ? formId + "-until-err" : undefined
                      }
                      onChange={(e) => {
                        setDraft({ ...draft, until: e.target.value });
                        setTouched({ ...touched, until: true });
                        setStatusMessage("");
                      }}
                      onBlur={() => setTouched({ ...touched, until: true })}
                    />
                    {showError("until") && (
                      <span
                        id={formId + "-until-err"}
                        className="danger-text"
                        role="alert"
                        style={{ fontSize: 13, lineHeight: 1.45 }}
                      >
                        {formErrors.until}
                      </span>
                    )}
                  </label>
                  <p className="help draft-dates" aria-live="polite">
                    台北時間　{seenDate} {draft.seen || "––:––"} →{" "}
                    {draft.nextDay ? "翌日 " + nextDate : seenDate}{" "}
                    {draft.until || "––:––"}
                  </p>
                  <div className="observation-actions">
                    <button
                      type="button"
                      className="outline"
                      onClick={cancelForm}
                    >
                      取消
                    </button>
                    <button type="submit" className="primary">
                      套用模擬紀錄
                    </button>
                  </div>
                </form>
              )}
              {statusMessage && (
                <p role="status" className="help" style={{ margin: "8px 0 0" }}>
                  {statusMessage}
                </p>
              )}
            </div>
            <div className="tonight-actions">
              <button className="text" onClick={() => focusStep(0)}>
                <ArrowLeft />
                選食材
              </button>
              <button className="primary" onClick={() => focusStep(2)}>
                模擬完成料理
                <ArrowRight />
              </button>
            </div>
          </section>
        )}
        {step === 2 && (
          <section className="card preview-usage">
            <p className="help" role="status">
              {usable
                ? "另購 " +
                  usable.name +
                  " · $" +
                  usable.price +
                  "，不從冰箱扣除。"
                : "這餐只使用冰箱裡的食材。"}
            </p>
            <PreviewUsageReview
              key={revision}
              today={today}
              usage={plan.suggested.map((i) => ({
                ...i,
                planned: [0, 0.4, 1, 1, 2][i.id],
              }))}
              onCancel={() => {
                steps.current
                  ?.querySelectorAll("button")[2]
                  ?.focus({ preventScroll: true });
                rerun((x) => x + 1);
                focusStep(2);
              }}
            />
          </section>
        )}
        <footer>
          <span>{previewVersion} · 模擬資料僅在本頁有效</span>
          <a className="text" href="#home">
            離開體驗
            <ArrowRight />
          </a>
        </footer>
      </main>
    </div>
  );
}
