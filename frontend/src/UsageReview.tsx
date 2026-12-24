import { useId, useLayoutEffect, useRef, useState } from "react";
import { CheckCircle2, ClipboardCheck, LoaderCircle } from "lucide-react";
import { day, type Item, type Usage } from "./domain";
import { FoodIcon } from "./Scene";
import "./usage.css";

export type ActualUse = Item & { used: number };
export type Receipt = { replayed: boolean; items: Item[] };

type Props = {
  usage: Usage[];
  onCancel: () => void;
} & (
  | {
      onConfirm: (items: ActualUse[]) => Promise<Receipt>;
      consumed: boolean;
      onPreview?: never;
    }
  | {
      onConfirm?: never;
      consumed?: never;
      onPreview?: (items: ActualUse[]) => void;
    }
);

function readAmount(text: string, item: Usage) {
  const raw = text.trim();
  if (!raw) return "請填寫用量，沒用到請填 0。";
  if (!/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(raw))
    return "請填 0 或正數，最多三位小數。";
  const used = Number(raw);
  if (used > 0 && item.expiry && item.expiry < day())
    return "已過期，請先重新核對冰箱。";
  if (used > item.quantity)
    return "用量超過庫存，最多 " + item.quantity + " " + item.unit + "。";
  return used;
}

function left(item: Item, used: number) {
  // Inventory precision is one thousandth of the original unit.
  return (Math.round(item.quantity * 1000) - Math.round(used * 1000)) / 1000;
}

// No API access here. A preview uses the exact same quantity validation and
// renders a local estimate without touching a cookie or any stored inventory.
export function UsageReview({
  usage,
  onConfirm,
  onCancel,
  onPreview,
  consumed,
}: Props) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    rows: ActualUse[];
    replayed: boolean;
  }>();
  const complete = consumed || !!result;
  const live = !!onConfirm;
  const title = complete
    ? onConfirm
      ? "冰箱已更新"
      : "試算完成"
    : "核對實際用量";
  const cancel = onConfirm ? "回到食譜" : complete ? "返回範例" : "取消試算";
  const rows = usage.map((item) => {
    const text = draft[item.id] ?? String(item.planned ?? "");
    return { item, text, amount: readAmount(text, item) };
  });
  useLayoutEffect(() => {
    if (live || complete) heading.current?.focus();
  }, [complete, live]);
  useLayoutEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  async function submit() {
    if (inFlight.current || complete) return;
    setChecked(true);
    setError("");
    const changes: ActualUse[] = [];
    for (const { item, amount } of rows) {
      if (typeof amount === "string") {
        document.getElementById(id + "-" + item.id)?.focus();
        return;
      }
      if (amount > 0) {
        const { id, name, unit, quantity, expiry } = item;
        changes.push({ id, name, unit, quantity, expiry, used: amount });
      }
    }
    if (changes.length === 0) {
      setError("所有用量都為 0，未扣除任何食材。");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      if (onConfirm) {
        const receipt = await onConfirm(changes);
        setResult({ rows: changes, replayed: receipt.replayed });
      } else {
        setResult({ rows: changes, replayed: false });
        onPreview?.(changes);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "無法確認扣除結果。";
      setError(
        /連線|連不上|網路|服務暫時/.test(message)
          ? "連線中斷，尚無法確認庫存。請以相同用量重試，系統會核對這次操作。"
          : message,
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="usage-review" aria-labelledby={id}>
      <h3 id={id} ref={heading} tabIndex={-1}>
        {complete ? (
          <CheckCircle2 aria-hidden />
        ) : (
          <ClipboardCheck aria-hidden />
        )}
        {title}
      </h3>
      {complete ? (
        <>
          <p className="usage-summary" role="status">
            {!onConfirm
              ? "下方為模擬剩餘量，冰箱沒有變動。"
              : !result || result.replayed
                ? "這份料理已經記錄過，沒有重複扣除。"
                : "已依實際用量扣除 " + result.rows.length + " 項食材。"}
          </p>
          {!result?.replayed &&
            result?.rows.map((item) => (
              <div className="usage-record" key={item.id}>
                <b>{item.name}</b>
                <span>
                  {onConfirm ? "已用 " : "預計用 "}
                  {item.used} {item.unit}
                </span>
                <span>
                  餘 {left(item, item.used)} {item.unit}
                </span>
              </div>
            ))}
        </>
      ) : (
        <>
          <p className="usage-summary">
            {onConfirm
              ? "只扣冰箱食材，回到食譜會取消修改。"
              : "唯讀範例，試算不會更動冰箱。"}
            沒用到請填 0。
          </p>
          {rows.map(({ item, text, amount }, index) => {
            const field = id + "-" + item.id;
            const duplicate = rows.some(
              (row) => row.item.id !== item.id && row.item.name === item.name,
            );
            const invalid =
              typeof amount === "string" &&
              (checked || draft[item.id] !== undefined);
            const label = item.name + "實際用量（" + item.unit + "）";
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
                    <small id={field + "-plan"}>
                      庫存 {item.quantity} {item.unit}
                      <br />
                      {item.planned === null
                        ? "無法換算，請手填"
                        : "預計 " + item.planned + " " + item.unit}
                    </small>
                  </div>
                </div>
                <label htmlFor={field}>
                  實際用量
                  <span className="usage-control">
                    <input
                      id={field}
                      name="used"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="手填"
                      disabled={busy}
                      aria-label={
                        duplicate ? label + " 第" + (index + 1) + "筆" : label
                      }
                      aria-describedby={
                        field +
                        "-plan" +
                        (invalid ? " " + field + "-error" : "")
                      }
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
      <div className="usage-actions">
        <button
          type="button"
          className={complete ? "primary grow" : "outline"}
          disabled={busy}
          onClick={onCancel}
        >
          {cancel}
        </button>
        {!complete && (
          <button
            type="button"
            className="primary grow"
            disabled={busy}
            onClick={submit}
          >
            {busy ? (
              <>
                <LoaderCircle className="spin" aria-hidden />
                處理中…
              </>
            ) : onConfirm ? (
              "確認扣除庫存"
            ) : (
              "試算剩餘量"
            )}
          </button>
        )}
      </div>
    </section>
  );
}
