import { lazy, Suspense, useState, type FormEvent } from "react";
import {
  MapPin,
  Store,
  Plus,
  X,
  Check,
  Search,
  ChevronDown,
  LocateFixed,
} from "lucide-react";
import stores from "./campusStores.json";
import proof from "./storeAudit.json";
import { api, distance, inRadius, localStamp, type Point } from "./domain";
import { Modal } from "./Edit";
import { StoreGuide, StoreLookup } from "./OfficialLookup";
const OfferMap = lazy(() => import("./OfferMap"));
type Shop = (typeof stores)[number];
const compact = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s-]/g, "")
    .replace("7eleven", "711");
function LocationSources({ shop }: { shop: Shop }) {
  const label = (proof.signs as Record<string, string>)[shop.id];
  const family = label === "family";
  return (
    <details className="shop-check">
      <summary>
        <b>
          {shop.store}
          <ChevronDown aria-hidden size={15} />
        </b>
        <span className="sr-shop">查看官方查詢方式與門市來源</span>
      </summary>
      <div>
        <StoreGuide store={shop.store} />
        <p>分公司統編 {shop.id.slice(5)} · 核對日期 2026/12/17</p>
        <a
          href={proof.sources.registry}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
        >
          分公司登記
        </a>
        <a
          href={proof.sources.addresses}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
        >
          門牌座標
        </a>
        {label && (
          <a
            href={family ? proof.sources.family : proof.sources.atm}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
          >
            {family ? "全家活動名冊" : "ATM 裝設名冊"}
          </a>
        )}
        <p>門牌供定位參考。營業狀態與即期商品需到店確認。</p>
      </div>
    </details>
  );
}

export function Directory({
  point,
  onSaved,
}: {
  point: Point;
  onSaved: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [chain, setChain] = useState("");
  const [active, setActive] = useState<Shop>();
  const near = stores
    .map((s) => ({ ...s, meters: distance(point, s) }))
    .filter((s) => inRadius(s.meters))
    .sort((a, b) => a.meters - b.meters);
  const matches = near.filter(
    (s) =>
      s.store.startsWith(chain) &&
      compact(s.store + s.address).includes(compact(query)),
  );
  const shown = matches.filter((s) => !filter || s.store === filter);
  return (
    <section className="card directory">
      <div className="heading">
        <h2>
          <span className="tile">
            <Store />
          </span>
          校園周邊門市<small aria-live="polite">{shown.length}</small>
        </h2>
      </div>
      <p className="help">
        顯示 500 公尺內的門市。點店名可查來源，前往品牌 App
        時請自行核對店名與地址。親眼看到折扣商品後再記錄。
      </p>
      {near.length ? (
        <>
          <div className="finder">
            <label>
              <Search aria-hidden />
              <input
                type="search"
                value={query}
                placeholder="搜尋店名或地址"
                aria-label="搜尋店名或地址"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setFilter("");
                }}
              />
            </label>
            <div role="group" aria-label="篩選品牌">
              {["", "7-ELEVEN", "全家"].map((name) => (
                <button
                  key={name}
                  aria-pressed={chain === name}
                  onClick={() => {
                    setChain(name);
                    setFilter("");
                  }}
                >
                  {name || "全部"}
                </button>
              ))}
            </div>
          </div>
          <Suspense fallback={<p>地圖載入中…</p>}>
            <OfferMap
              directory
              offers={matches}
              point={point}
              onStore={setFilter}
            />
          </Suspense>
          {!matches.length && (
            <div className="empty">
              找不到相符的門市。
              <button
                className="text"
                onClick={() => {
                  setQuery("");
                  setFilter("");
                  setChain("");
                }}
              >
                清除搜尋條件
              </button>
            </div>
          )}
          {filter && (
            <button className="chip active" onClick={() => setFilter("")}>
              {filter} · 清除篩選
              <X />
            </button>
          )}
          {shown.map((s) => (
            <div className="row" key={s.id}>
              <span className="pin-label">
                <MapPin />
              </span>
              <div className="grow">
                <LocationSources shop={s} />
                <small>
                  {Math.round(s.meters)} m · {s.address}
                </small>
                <StoreLookup store={s.store} />
              </div>
              <button
                className="chip record"
                onClick={() => setActive(s)}
                aria-label={"記錄 " + s.store}
              >
                <Plus />
                記錄
              </button>
            </div>
          ))}
        </>
      ) : (
        <p className="help">
          <LocateFixed />{" "}
          這個位置附近還沒有收錄的門市。可先改用淡江大學為查詢中心。
        </p>
      )}
      <details className="credits">
        <summary>門市資料來源</summary>
        <p>
          門市資料整理自經濟部商業發展署、新北市政府民政局及數位發展部，依
          <a
            href="https://data.gov.tw/license/"
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
          >
            政府資料開放授權條款第 1 版
          </a>
          提供。地址定位尚未實地確認，請以店內標示為準。
        </p>
      </details>
      {active && (
        <VisitForm
          shop={active}
          onClose={() => setActive(undefined)}
          onSaved={onSaved}
        />
      )}
    </section>
  );
}

function taipeiTimestamp(value: string) {
  // datetime-local omits seconds when they are zero.
  return value + (value.length === 16 ? ":00" : "") + "+08:00";
}

function taipeiSeconds(instant: number) {
  return new Date(instant + 8 * 3600000).toISOString().slice(0, 19);
}

function VisitForm({
  shop,
  onClose,
  onSaved,
}: {
  shop: Shop;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [observed, setObserved] = useState(() => taipeiSeconds(Date.now()));
  const [deadline, setDeadline] = useState("");
  const observedTime = Date.parse(taipeiTimestamp(observed));
  const saleEnd = Date.parse(taipeiTimestamp(deadline));
  const availableUntil = Math.min(observedTime + 600000, saleEnd);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const data = new FormData(e.currentTarget);
    const now = Date.now();
    if (!Number.isFinite(observedTime) || observedTime > now) {
      setError("請填寫實際看到商品的時間，不能晚於現在。");
      return;
    }
    if (observedTime < now - 600000) {
      setError("觀察時間已超過 10 分鐘，請重新確認商品後再記錄。");
      return;
    }
    if (!(saleEnd > now)) {
      setError("請核對實際販售期限，必須晚於現在。");
      return;
    }
    setSaving(true);
    try {
      await api("live", "visits", "POST", {
        name: data.get("name"),
        price: Number(data.get("price")),
        storeId: shop.id,
        observedQuantity: Number(data.get("observedQuantity")),
        observedAt: taipeiTimestamp(observed),
        validUntil: taipeiTimestamp(deadline),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "無法儲存，請稍後重試。");
      setSaving(false);
    }
  }
  return (
    <Modal
      title="記錄現場即期品"
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <p className="caption">
        <MapPin aria-hidden />
        <strong>{shop.store}</strong>
      </p>
      <p className="help">{shop.address}</p>
      <form className="visit" onSubmit={save} onChange={() => setError("")}>
        <div className="fields">
          <label className="grow">
            品項名稱
            <input
              required
              name="name"
              maxLength={60}
              placeholder="例如 蘑菇"
            />
          </label>
          <label>
            折後價（元）
            <input
              required
              name="price"
              type="number"
              inputMode="numeric"
              min={0}
              max={10000000}
              step={1}
              placeholder="NT$"
            />
          </label>
        </div>
        <div className="fields">
          <label className="grow">
            當時看到的數量（件）
            <input
              type="number"
              name="observedQuantity"
              required
              min={1}
              max={99999}
              step={1}
              inputMode="numeric"
              placeholder="只填親眼看到的件數"
            />
          </label>
        </div>
        <div className="fields">
          <label className="grow">
            看到商品的時間（台北時間）
            <input
              type="datetime-local"
              name="observedAt"
              required
              step={1}
              defaultValue={observed}
              onChange={(e) => setObserved(e.currentTarget.value)}
            />
          </label>
        </div>
        <div className="fields">
          <label className="grow">
            販售截止時間（台北時間）
            <input
              type="datetime-local"
              name="until"
              required
              min={localStamp()}
              onChange={(e) => setDeadline(e.currentTarget.value)}
            />
          </label>
        </div>
        <p className="help">
          當時看到的數量可能已變動。紀錄只供自己查看，請勿填寫個資。觀察超過 10
          分鐘或停售即失效。
          {Number.isFinite(availableUntil) &&
            availableUntil > Date.now() &&
            observedTime <= Date.now() && (
              <strong role="status">
                <br />
                最晚顯示至{" "}
                {taipeiSeconds(availableUntil).slice(5).replace("T", " ")}
                （台北時間）
              </strong>
            )}
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary full" disabled={saving}>
          <Check />
          {saving ? "儲存中…" : "存入我的雷達"}
        </button>
      </form>
    </Modal>
  );
}
