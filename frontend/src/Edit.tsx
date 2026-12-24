import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import {
  X,
  Camera,
  ImagePlus,
  Trash2,
  Check,
  Plus,
  LoaderCircle,
} from "lucide-react";
import {
  type Item,
  type Draft,
  type Health,
  api,
  type Mode,
  blank,
  day,
  resizePhoto,
} from "./domain";
import { FoodIcon } from "./Scene";
import "./editor.css";

const presets = [
  ["雞蛋", "顆"],
  ["番茄", "顆"],
  ["白飯", "碗"],
  ["豆腐", "盒"],
  ["青江菜", "把"],
] as const;
const MAX_PHOTOS = 4;
const MAX_ROWS = 50;

type DraftRow = Draft & {
  key: number;
  photo?: number;
  pristine?: boolean;
  quantityText?: string;
};
type Photo = {
  key: number;
  preview?: string;
  status: "queued" | "processing" | "done" | "failed";
  problem?: string;
};

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const opener = document.activeElement;
    el.showModal();
    return () => {
      // Close before React removes the dialog, while native focus return works.
      el.close();
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="dialogBody">
        <div className="heading">
          <h2>{title}</h2>
          <button className="round" aria-label="關閉" onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  );
}
export function Editor({
  initial,
  mode,
  health,
  save,
  onClose,
}: {
  initial: Item | "add" | "scan" | "tofu";
  mode: Mode;
  health?: Health;
  save: (items: Draft[], id?: number, del?: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const editing = typeof initial === "object",
    scanning = initial === "scan";
  const nextKey = useRef(1);
  const [rows, setRows] = useState<DraftRow[]>(() =>
    editing
      ? [{ ...initial, key: 0 }]
      : scanning
        ? []
        : initial === "tofu"
          ? [{ name: "豆腐", quantity: 1, unit: "盒", expiry: day(3), key: 0 }]
          : [{ ...blank(), key: 0, pristine: true }],
  );
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [cancelled, setCancelled] = useState(false);
  const focusRow = useRef<number | null>(null);
  // A later correction to photo 1 must still be saved with photo 1, even
  // when the model has already returned the results for photos 2 and 3.
  const visibleRows = [...rows].sort(
    (a, b) =>
      (a.photo ?? Number.MAX_SAFE_INTEGER) -
      (b.photo ?? Number.MAX_SAFE_INTEGER),
  );
  const [expanded, setExpanded] = useState<number>();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [remove, setRemove] = useState(false);
  const camera = useRef<HTMLInputElement>(null),
    library = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [scanningNow, setScanning] = useState(false);
  const full = photos.length >= MAX_PHOTOS;
  const prompt = !health
    ? "尚未確認辨識服務的設定，請先手動輸入，或稍後重新整理頁面。"
    : !health.vision
      ? "目前未啟用照片辨識，請先手動輸入。"
      : health.provider === "gemini"
        ? "已設定 Gemini。照片會送到 Google，請勿包含個資或私人文件。"
        : health.provider === "ollama"
          ? "照片將送至設定的 Ollama 主機辨識。"
          : "照片只在本站伺服器辨識，不會存檔。";

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    const inputs = [camera.current, library.current];
    const cancel = () => setCancelled(true);
    inputs.forEach((el) => el?.addEventListener("cancel", cancel));
    return () =>
      inputs.forEach((el) => el?.removeEventListener("cancel", cancel));
  }, []);

  function updatePhoto(key: number, patch: Partial<Photo>) {
    setPhotos((old) =>
      old.map((p) => (p.key === key ? { ...p, ...patch } : p)),
    );
  }
  async function scan(files: File[]) {
    setCancelled(!files.length);
    if (!files.length || active.current || !health?.vision || busy) return;
    if (photos.length + files.length > MAX_PHOTOS) {
      setError(
        "這次還能加入 " +
          (MAX_PHOTOS - photos.length) +
          " 張照片，請重新選擇。",
      );
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    const queue = files.map((file) => ({ file, key: nextKey.current++ }));
    setScanning(true);
    setPhotos((old) => [
      ...old,
      ...queue.map(({ key }): Photo => ({ key, status: "queued" })),
    ]);
    setError("");
    try {
      // The local model runs one picture at a time. Each result appends new
      // drafts; it never replaces earlier suggestions or user corrections.
      for (const { key, file } of queue) {
        if (controller.signal.aborted) return;
        updatePhoto(key, { status: "processing" });
        try {
          const data = await resizePhoto(file);
          if (controller.signal.aborted) return;
          updatePhoto(key, { preview: data });
          const result = await api<{ items: Draft[] }>(
            mode,
            "scan",
            "POST",
            { image: data.split(",")[1] },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          if (!result.items.length) throw Error("未辨識出食材，可手動補登。");
          const additions = result.items.map(({ name, unit }) => ({
            name,
            unit,
            quantity: 0,
            expiry: null,
            photo: key,
            key: nextKey.current++,
          }));
          setRows((old) => [...old, ...additions]);
          updatePhoto(key, { status: "done" });
        } catch (e) {
          if (controller.signal.aborted) return;
          updatePhoto(key, {
            status: "failed",
            problem:
              e instanceof Error ? e.message : "無法讀取照片，請手動補登。",
          });
        }
      }
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setScanning(false);
    }
  }
  function change(
    key: number,
    patch: Partial<Draft> & { quantityText?: string },
  ) {
    setRows((old) =>
      old.map((row) =>
        row.key === key ? { ...row, ...patch, pristine: false } : row,
      ),
    );
    setError("");
  }
  function insert(photo?: number, preset?: (typeof presets)[number]) {
    const row: DraftRow = {
      ...blank(),
      photo,
      key: nextKey.current++,
      pristine: !preset && !scanning,
    };
    if (scanning) row.quantity = 0;
    if (preset) [row.name, row.unit] = preset;
    setCancelled(false);
    if (!preset) focusRow.current = row.key;
    setError("");
    setRows((old) => {
      if (preset) {
        const unused = old.findIndex((x) => x.pristine);
        if (unused >= 0) return old.map((x, i) => (i === unused ? row : x));
      }
      return [...old, row];
    });
  }
  async function commit(del = false) {
    if (
      !del &&
      rows.some(
        (row) => !row.name.trim() || !row.unit.trim() || !(row.quantity > 0),
      )
    ) {
      setError("請確認名稱、數量和單位。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const drafts = visibleRows.map(({ name, quantity, unit, expiry }) => ({
        name,
        quantity,
        unit,
        expiry,
      }));
      await save(drafts, editing ? initial.id : undefined, del);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setRemove(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!busy && !scanningNow && rows.length && rows.length <= MAX_ROWS)
      void commit();
  }
  function renderRow(row: DraftRow) {
    return (
      <fieldset key={row.key} disabled={busy}>
        <div className="fields">
          <FoodIcon name={row.name || "食材"} size={50} />
          <label className="grow">
            食材名稱
            <input
              name="name"
              ref={(el) => {
                if (el && focusRow.current === row.key) {
                  focusRow.current = null;
                  el.focus();
                }
              }}
              autoComplete="off"
              required
              maxLength={60}
              placeholder="例如 番茄"
              value={row.name}
              onChange={(e) => change(row.key, { name: e.target.value })}
            />
          </label>
          {!editing && (scanning || rows.length > 1) && (
            <button
              className="round"
              type="button"
              aria-label={"取消第" + (visibleRows.indexOf(row) + 1) + "項"}
              onClick={() =>
                setRows((old) => old.filter((x) => x.key !== row.key))
              }
            >
              <X />
            </button>
          )}
        </div>
        <div className="fields qty">
          <label>
            數量
            <input
              name="quantity"
              placeholder={scanning ? "請填寫" : undefined}
              value={row.quantityText ?? (row.quantity || "")}
              onChange={(e) =>
                change(row.key, {
                  quantityText: e.target.value,
                  quantity: Number(e.target.value),
                })
              }
              type="number"
              min="0.001"
              max="9999999.999"
              step=".001"
              inputMode="decimal"
              required
            />
          </label>
          <label>
            單位
            <input
              name="unit"
              list="units"
              maxLength={16}
              required
              value={row.unit}
              onChange={(e) => change(row.key, { unit: e.target.value })}
            />
          </label>
          <label>
            保存期限（選填）
            <input
              name="expiry"
              type="date"
              value={row.expiry || ""}
              onChange={(e) =>
                change(row.key, { expiry: e.target.value || null })
              }
            />
          </label>
        </div>
      </fieldset>
    );
  }
  function renderPhoto(photo: Photo, index: number) {
    const number = index + 1;
    const entries = rows.filter((row) => row.photo === photo.key);
    const pending = photo.status === "queued" || photo.status === "processing";
    const zoomed = expanded === photo.key;
    return (
      <section
        className="scan-group"
        key={photo.key}
        aria-label={"第 " + number + " 張照片"}
      >
        <div className={"scan-label" + (zoomed ? " expanded" : "")}>
          {photo.preview && (
            <button
              type="button"
              className="scan-thumbnail"
              aria-expanded={zoomed}
              aria-label={
                (zoomed ? "縮小" : "放大") + "第 " + number + " 張照片"
              }
              onClick={() => setExpanded(zoomed ? undefined : photo.key)}
            >
              <img src={photo.preview} alt={"食材照片 " + number} />
            </button>
          )}
          <div className="grow">
            <b>照片 {number}</b>
            <p role="status">
              {pending
                ? photo.status === "queued"
                  ? "等待辨識"
                  : "正在辨識…"
                : entries.length
                  ? entries.length + " 項待核對"
                  : photo.problem || "沒有候選項目"}
            </p>
          </div>
          {!pending && (
            <div className="scan-tools">
              <button
                type="button"
                className="text"
                disabled={busy || rows.length >= MAX_ROWS}
                onClick={() => insert(photo.key)}
              >
                <Plus />
                {entries.length ? "補登" : "手動補登"}
              </button>
              {!entries.length && (
                <button
                  type="button"
                  className="text"
                  disabled={busy}
                  onClick={() => {
                    setPhotos((old) => old.filter((p) => p.key !== photo.key));
                    setError("");
                  }}
                >
                  移除照片
                </button>
              )}
            </div>
          )}
        </div>
        {entries.map(renderRow)}
      </section>
    );
  }
  return (
    <Modal
      title={editing ? "編輯食材" : scanning ? "拍照入庫" : "新增食材"}
      onClose={() => {
        if (busy) return;
        active.current?.abort();
        onClose();
      }}
    >
      {scanning && (
        <div className="scan-intro">
          <p className="help">
            {health?.vision && "每張照片對準一種食材，最多 4 張。"}
            {prompt}
          </p>
          <input
            ref={camera}
            hidden
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => {
              void scan(Array.from(e.target.files || []).slice(0, 1));
              e.target.value = "";
            }}
          />
          <input
            ref={library}
            hidden
            multiple
            type="file"
            accept="image/*"
            onChange={(e) => {
              void scan(Array.from(e.target.files || []));
              e.target.value = "";
            }}
          />
          <div className="actions">
            <button
              disabled={busy || full || scanningNow || !health?.vision}
              className="outline"
              onClick={() => camera.current?.click()}
            >
              <Camera />
              開啟相機
            </button>
            <button
              disabled={busy || full || scanningNow || !health?.vision}
              className="outline"
              onClick={() => library.current?.click()}
            >
              <ImagePlus />
              選擇照片
            </button>
          </div>
          <p className="scan-help" role="status" aria-live="polite">
            {cancelled
              ? rows.length || photos.length
                ? "已取消選檔，草稿已保留。可以繼續編輯或手動補登。"
                : "已取消選檔。可以重新拍照，或按下方「手動輸入」。"
              : !rows.length && !photos.length
                ? "不方便拍照？可以直接手動輸入。"
                : ""}
          </p>
          {scanningNow ? (
            <p className="scan-progress" role="status">
              <LoaderCircle className="spin" />
              正在辨識照片{" "}
              {photos.findIndex((p) => p.status === "processing") + 1} /{" "}
              {photos.length}
            </p>
          ) : (
            photos.length > 0 && (
              <p className="help">
                請逐張確認名稱並填寫實際數量。無法辨識的照片可手動補登或略過。
              </p>
            )
          )}
        </div>
      )}
      {!editing && !scanning && (
        <div className="entry-presets" role="group" aria-label="常用食材">
          {presets.map((preset) => (
            <button
              key={preset[0]}
              type="button"
              disabled={busy || rows.length >= MAX_ROWS}
              onClick={() => insert(undefined, preset)}
            >
              <FoodIcon name={preset[0]} size={35} />
              {preset[0]}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {remove && editing ? (
        <div>
          <p>確定從冰箱移除「{initial.name}」？</p>
          <div className="actions">
            <button className="outline" onClick={() => setRemove(false)}>
              取消
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => commit(true)}
            >
              確認刪除
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="entry-form">
          {photos.map(renderPhoto)}
          {rows.filter((row) => row.photo === undefined).map(renderRow)}
          <datalist id="units">
            {[
              "顆",
              "碗",
              "份",
              "克",
              "把",
              "包",
              "盒",
              "片",
              "根",
              "瓶",
              "毫升",
            ].map((unit) => (
              <option key={unit} value={unit} />
            ))}
          </datalist>
          {rows.length > MAX_ROWS && (
            <p className="error" role="alert">
              一次最多入庫 {MAX_ROWS} 項，請先移除多餘項目。
            </p>
          )}
          <div className="actions entry-actions">
            {editing ? (
              <button
                type="button"
                className="text danger-text"
                disabled={busy}
                onClick={() => setRemove(true)}
              >
                <Trash2 />
                刪除
              </button>
            ) : (
              !scanningNow &&
              rows.length < MAX_ROWS && (
                <button
                  type="button"
                  className="text"
                  disabled={busy}
                  onClick={() => insert()}
                >
                  <Plus />
                  {rows.length ? "再加一項" : "手動輸入"}
                </button>
              )
            )}
            {rows.length > 0 && (
              <button
                className="primary grow"
                disabled={busy || scanningNow || rows.length > MAX_ROWS}
              >
                <Check />
                {busy ? "儲存中…" : editing ? "儲存修改" : "確認入庫"}
              </button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
