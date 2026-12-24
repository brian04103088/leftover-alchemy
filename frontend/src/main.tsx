import { createRoot } from "react-dom/client";
import {
  useState,
  useRef,
  useEffect,
  lazy,
  Suspense,
  type ReactNode,
} from "react";
import {
  Home,
  Refrigerator,
  Radar,
  CookingPot,
  Sparkles,
  ArrowRight,
  Camera,
  ChevronRight,
  ChevronDown,
  MapPin,
  Plus,
  Minus,
  Check,
  Pause,
  Play,
  RefreshCw,
  Shuffle,
  Leaf,
  LocateFixed,
  Navigation,
  Map as MapIcon,
  List,
  ChefHat,
  ShoppingBag,
  UsersRound,
  Settings2,
  Info,
  PenLine,
  LoaderCircle,
  Search,
  Hourglass,
  Store,
  BookOpen,
  Trash2,
} from "lucide-react";
import { Scene, FoodIcon } from "./Scene";
import { Modal, Editor } from "./Edit";
import {
  api,
  activePage,
  day,
  daysLeft,
  examples,
  expiryText,
  time,
  stillValid,
  toggle,
  campus,
  type Mode,
  type Page,
  type Item,
  type Draft,
  type Point,
  type Offer,
  type Health,
  type Recipe,
  type Preference,
  validMinutes,
  lastValidMs,
} from "./domain";
import "./style.css";
import { Guide, Preferences, Reason } from "./RecipeTools";
import { Directory } from "./Visits";
import { OfficialLookup } from "./OfficialLookup";
import "./second.css";
import { TonightStart, DietChoices, FollowThrough } from "./Tonight";
import { allowed, newRequestId, version, type Avoid } from "./priority";
import { Preview, previewVersion } from "./Preview";
const OfferMap = lazy(() => import("./OfferMap"));
const nav = [
  ["home", Home, "首頁"],
  ["fridge", Refrigerator, "我的冰箱"],
  ["radar", Radar, "惜食雷達"],
  ["cook", CookingPot, "鍊金室"],
] as const;
type Panel =
  Item | "tofu" | "add" | "scan" | "modes" | "samples" | "guide" | null;
const message = (e: unknown) =>
  e instanceof Error ? e.message : "目前無法操作，請稍後再試。";
const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
function remember(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* Session only */
  }
}
const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
function App() {
  const [mode, setMode] = useState<Mode>(
    read("pantry-mode") === "live" ? "live" : "demo",
  );
  const [page, setPage] = useState(activePage);
  const [paused, setPaused] = useState(
    () => read("pantry-pause") === "1" || motionPreference.matches,
  );
  useEffect(() => {
    // A direct Play request is valid for this page, never an opt-in on reload.
    const sync = () =>
      setPaused(motionPreference.matches || read("pantry-pause") === "1");
    motionPreference.addEventListener("change", sync);
    return () => motionPreference.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    const change = () => {
      setPage(activePage());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    document.title =
      page === "preview"
        ? "唯讀體驗｜剩食鍊金術 " + previewVersion
        : nav.find((n) => n[0] === page)![2] + "｜剩食鍊金術";
  }, [page]);
  if (page === "preview") return <Preview initialPaused={paused} />;
  return (
    <Kitchen
      key={mode}
      {...{ mode, page, paused }}
      changeMode={(m) => {
        remember("pantry-mode", m);
        setMode(m);
      }}
      pause={() => {
        remember("pantry-pause", paused ? "0" : "1");
        setPaused(!paused);
      }}
    />
  );
}
function useNarrowLayout(width: number) {
  const query = "(max-width: " + width + "px)";
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}
function Kitchen({
  mode,
  changeMode,
  page,
  paused,
  pause,
}: {
  mode: Mode;
  changeMode: (m: Mode) => void;
  page: Page;
  paused: boolean;
  pause: () => void;
}) {
  const demo = mode === "demo";
  const bottomNavigation = useNarrowLayout(820);
  const stacked = useNarrowLayout(680);
  const [panel, setPanel] = useState<Panel>(null),
    [toast, setToast] = useState("");
  const [items, setItems] = useState<Item[]>([]),
    [loading, setLoading] = useState(true),
    [problem, setProblem] = useState(""),
    [reload, setReload] = useState(0);
  const [health, setHealth] = useState<Health>();
  const [open, setOpen] = useState(true),
    [filter, setFilter] = useState(""),
    [soonOnly, setSoon] = useState(false);
  const [location, setLocation] = useState<Point | null>(demo ? campus : null),
    [accuracy, setAccuracy] = useState<number>(),
    [gps, setGps] = useState(""),
    [locating, setLocating] = useState(false);
  const [offers, setOffers] = useState<Offer[]>([]),
    [feed, setFeed] = useState(""),
    [fetching, setFetching] = useState(false),
    [refresh, setRefresh] = useState(0),
    [store, setStore] = useState(""),
    [showMap, setMap] = useState(false);
  const [picks, setPicks] = useState<string[]>([]),
    [chosen, setChosen] = useState<number[]>([]),
    [servings, setServings] = useState(1);
  const [preference, setPreference] = useState<Preference>("auto");
  const [avoid, setAvoid] = useState<Avoid[]>([]);
  const [rescue, setRescue] = useState<number[]>([]);
  const [consumed, setConsumed] = useState(false);
  const [variant, setVariant] = useState(0);
  const [directory, setDirectory] = useState(false);
  const [removal, setRemoval] = useState<Offer>();
  const [phase, setPhase] = useState<"idle" | "cook" | "done">("idle"),
    [recipe, setRecipe] = useState<Recipe>(),
    [cookError, setCookError] = useState("");
  const [now, setNow] = useState(Date.now);
  const cooking = useRef<AbortController | null>(null),
    dismiss = useRef<() => void>(() => {}),
    timer = useRef<number>(0);
  const [ready, setReady] = useState(false);
  const today = day(0, now);
  const stock = [...items].sort(
    (a, b) => daysLeft(a.expiry) - daysLeft(b.expiry),
  );
  const available = stock.filter((x) => daysLeft(x.expiry, today) >= 0);
  const urgent = available.filter((x) => daysLeft(x.expiry, today) <= 2);
  const missing = demo
    ? examples().filter((x) => !available.some((y) => y.name === x.name))
    : [];
  const displayed = stock.filter(
    (x) =>
      page === "home" ||
      (x.name.toLowerCase().includes(filter.trim().toLowerCase()) &&
        (!soonOnly || urgent.includes(x))),
  );
  const liveOffers = offers.filter((o) => stillValid(o, now));
  const nextExpiry = liveOffers.reduce(
    (t, o) => Math.min(t, lastValidMs(o) + 1),
    Infinity,
  );
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const id = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(1, nextExpiry - Date.now()),
    );
    return () => window.clearTimeout(id);
  }, [nextExpiry, now]);
  const selectedOffers = liveOffers.filter(
    (o) => picks.includes(o.id) && allowed(o.name, avoid),
  );
  const selectedStock = available.filter(
    (i) => chosen.includes(i.id) && allowed(i.name, avoid),
  );
  const rescueItems = rescue.flatMap((id) =>
    selectedStock.filter((i) => i.id === id),
  );
  const changeDiet = (value: Avoid[]) => {
    setAvoid(value);
    setPicks((current) =>
      current.filter((id) =>
        liveOffers.some((o) => id === o.id && allowed(o.name, value)),
      ),
    );
  };
  const cost = selectedOffers.reduce((sum, x) => sum + x.price, 0);
  const foods = [
    ...selectedStock,
    ...selectedOffers.map((o) => ({ name: o.name, quantity: 1 })),
  ];
  const pending = phase === "cook",
    done = phase === "done" && recipe;
  const [frozen, setFrozen] = useState(foods);
  const notify = (text: string) => {
    setToast(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(""), 2700);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setProblem("");
    api<Health>(mode, "health")
      .then((x) => active && setHealth(x))
      .catch(() => {});
    async function init() {
      try {
        let result = await api<Item[]>(mode, "items");
        if (!active) return;
        if (demo && result.length === 0 && !read("pantry-tried")) {
          result = await api<Item[]>(mode, "items/batch", "POST", {
            items: examples(),
          });
          remember("pantry-tried", "yes");
        }
        if (active) {
          setItems(result);
          setChosen(
            result
              .filter((x) => daysLeft(x.expiry) >= 0)
              .sort((a, b) => daysLeft(a.expiry) - daysLeft(b.expiry))
              .slice(0, 8)
              .map((i) => i.id),
          );
        }
      } catch (e) {
        if (active) setProblem(message(e));
      } finally {
        if (active) setLoading(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [mode, reload]);
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 15000);
    const reload = setInterval(() => setRefresh((r) => r + 1), 180000);
    const sync = () => {
      if (!document.hidden) {
        setNow(Date.now());
        setRefresh((r) => r + 1);
      }
    };
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearInterval(interval);
      clearInterval(reload);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  useEffect(() => {
    if (!location) return;
    let active = true;
    setFetching(true);
    const params = demo
      ? "mode=demo"
      : location === campus
        ? "mode=live&center=campus"
        : "mode=live&lat=" + location.lat + "&lng=" + location.lng;
    api<{ offers: Offer[]; source: string }>(mode, "offers?" + params)
      .then((r) => {
        if (!active) return;
        setOffers(r.offers);
        setFeed(r.source);
        setNow(Date.now());
        setStore((s) => (r.offers.some((x) => x.store === s) ? s : ""));
        setPicks((p) => p.filter((id) => r.offers.some((o) => o.id === id)));
      })
      .catch((e) => {
        if (active) setFeed(message(e));
      })
      .finally(() => {
        if (active) setFetching(false);
      });
    return () => {
      active = false;
    };
  }, [location, refresh, mode]);
  useEffect(() => {
    setPanel(null);
    setRemoval(undefined);
    setRecipe(undefined);
    setPhase("idle");
    setCookError("");
    return () => {
      cooking.current?.abort();
      dismiss.current();
    };
  }, [page]);
  useEffect(() => {
    if (paused) dismiss.current();
  }, [paused]);
  async function save(rows: Draft[], id?: number, del?: boolean) {
    if (id && del) {
      await api(mode, "items/" + id, "DELETE");
      setItems((old) => old.filter((i) => i.id !== id));
      setChosen((old) => old.filter((i) => i !== id));
      notify("食材已移除");
    } else if (id) {
      const changed = await api<Item>(mode, "items/" + id, "PUT", rows[0]);
      setItems((old) => old.map((it) => (it.id === id ? changed : it)));
      notify("已更新" + changed.name);
    } else {
      const newItems = await api<Item[]>(mode, "items/batch", "POST", {
        items: rows,
      });
      setItems((old) => [...old, ...newItems]);
      setChosen((old) => [...old, ...newItems.map((x) => x.id)].slice(0, 50));
      notify("已存入 " + newItems.length + " 項食材");
    }
    setOpen(true);
    setFilter("");
    setSoon(false);
    setRecipe(undefined);
    setPhase("idle");
    setNow(Date.now());
  }
  const radarResults = useRef<HTMLDivElement>(null);
  function revealRadar() {
    // The two official guides sit between the hero actions and their results.
    requestAnimationFrame(() => {
      const region = radarResults.current;
      if (!region) return;
      region.focus({ preventScroll: true });
      region.scrollIntoView({ block: "start" });
    });
  }
  function locate() {
    if (locating) return;
    setAccuracy(undefined);
    setLocation(null);
    setOffers([]);
    setPicks([]);
    setStore("");
    setFeed("");
    setFetching(false);
    setDirectory(false);
    if (!navigator.geolocation) {
      setGps("這個環境無法定位，請使用支援定位的 HTTPS 瀏覽器。");
      revealRadar();
      return;
    }
    setLocating(true);
    setGps("");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (Number.isFinite(p.coords.accuracy) && p.coords.accuracy > 0)
          setAccuracy(Math.ceil(p.coords.accuracy));
        setLocation({ lat: p.coords.latitude, lng: p.coords.longitude });
        setStore("");
        setLocating(false);
        revealRadar();
      },
      (e) => {
        setGps(
          e.code === 1
            ? "定位未授權，請允許瀏覽器使用位置後重試。"
            : e.code === 3
              ? "定位逾時，請重新定位或改用「查淡江門市」。"
              : "暫時無法定位，請稍後重試。",
        );
        setLocating(false);
        revealRadar();
      },
      { timeout: 10000, maximumAge: 0, enableHighAccuracy: true },
    );
  }
  function useCampus(lookUp: boolean) {
    if (locating) return;
    setAccuracy(undefined);
    if (location !== campus) {
      setGps("");
      setLocation(campus);
      setOffers([]);
      setStore("");
      setPicks([]);
      setFeed("");
    }
    setDirectory(lookUp);
    revealRadar();
  }
  async function removeVisit(o: Offer) {
    try {
      await api(mode, "visits/" + encodeURIComponent(o.id), "DELETE");
      setPicks((old) => old.filter((id) => id !== o.id));
      setOffers((old) => old.filter((x) => x.id !== o.id));
      setStore("");
      notify("已移除現場紀錄");
    } catch (e) {
      notify(message(e));
    } finally {
      setRemoval(undefined);
      setRefresh((n) => n + 1);
    }
  }
  function addOffer(o: Offer) {
    if (selectedOffers.length >= 50 && !picks.includes(o.id)) {
      notify("一次最多選擇 50 項即期品。");
      return;
    }
    setPicks((old) => toggle(old, o.id));
    notify(
      picks.includes(o.id)
        ? "已取消搭配 " + o.name
        : "已加入鍊金室 · " + o.name,
    );
  }
  async function cook(another = false) {
    if (pending || cooking.current || !selectedStock.length) return;
    const previous = another && done ? done : undefined;
    const next = previous ? variant + 1 : 0;
    setToast("");
    const controller = new AbortController();
    cooking.current = controller;
    setPhase("cook");
    setCookError("");
    setFrozen(foods);
    setReady(false);
    const delay = new Promise<void>((resolve) => {
      const wait = window.setTimeout(resolve, paused ? 0 : 1850);
      dismiss.current = () => {
        clearTimeout(wait);
        resolve();
        setReady(true);
      };
    });
    const body = {
      mode,
      preference,
      ...(previous ? { variant: next, previousStyle: previous.style } : {}),
      avoid,
      ...(selectedOffers.length && !demo
        ? location === campus
          ? { center: "campus" }
          : location
        : {}),
      itemIds: selectedStock.map((i) => i.id),
      offerIds: selectedOffers.map((o) => o.id),
      servings,
    };
    try {
      const result = await api<Recipe>(
        mode,
        "recipe",
        "POST",
        body,
        controller.signal,
      );
      await delay;
      if (!controller.signal.aborted) {
        setVariant(next);
        setConsumed(false);
        setRecipe({ ...result, requestId: newRequestId() });
        setPhase("done");
        window.scrollTo(0, 0);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setCookError(message(e));
        setPhase(previous ? "done" : "idle");
        setRefresh((x) => x + 1);
      }
    } finally {
      if (cooking.current === controller) {
        cooking.current = null;
        dismiss.current = () => {};
      }
    }
  }
  function reset() {
    setRecipe(undefined);
    setPhase("idle");
    setCookError("");
    window.scrollTo(0, 0);
  }
  const actionDisabled = !!problem || loading;
  const navigation = (
    <nav aria-label="主要功能">
      {nav.map(([key, Icon, label]) => (
        <a
          key={key}
          aria-current={page === key ? "page" : undefined}
          href={"#" + key}
        >
          <Icon />
          {label}
          {key === "cook" && selectedOffers.length > 0 && (
            <i>{selectedOffers.length}</i>
          )}
        </a>
      ))}
    </nav>
  );
  const modeButton = (
    <button
      className="mode"
      aria-label="切換使用模式"
      onClick={() => setPanel("modes")}
    >
      <span className={demo ? "dot" : "dot live-dot"} />
      {demo ? "淡江示範" : "個人模式"}
      <ChevronDown size={15} />
    </button>
  );
  const scan = (
    <button
      className="outline"
      disabled={actionDisabled}
      onClick={(e) => {
        e.currentTarget.focus({ preventScroll: true });
        setPanel("scan");
      }}
    >
      <Camera />
      拍照入庫
    </button>
  );
  const order = (
    <a className="primary" href="#cook">
      <Sparkles />
      前往鍊金室
      <ArrowRight />
    </a>
  );
  const title =
    page === "home"
      ? "今天，煮點什麼？"
      : page === "fridge"
        ? "我的冰箱"
        : page === "radar"
          ? "惜食雷達"
          : done
            ? done.title
            : pending
              ? "料理中…"
              : "鍊金室";
  const over =
    page === "home"
      ? "今日靈感"
      : page === "fridge"
        ? "食材管理"
        : page === "radar"
          ? "附近好物"
          : "食材變料理";
  const sub =
    page === "home"
      ? urgent.length
        ? "有 " + urgent.length + " 項食材即將到期，趁新鮮做成一餐吧。"
        : "用手邊的食材，為自己做頓好吃的。"
      : page === "fridge"
        ? "共 " +
          stock.length +
          " 項食材，" +
          urgent.length +
          " 項在兩天內到期。"
        : page === "radar"
          ? demo
            ? "以淡江大學為中心，探索 500 公尺內的示範商品。"
            : location === campus
              ? "以淡江大學為中心，查詢周邊 500 公尺內的現場紀錄。"
              : "尋找目前位置 500 公尺內的即期品。"
          : done
            ? done.source +
              " · " +
              servings +
              " 人份 · " +
              done.minutes +
              " 分鐘"
            : pending
              ? "正在搭配你選的食材。"
              : "挑選冰箱食材，也可以加上附近的即期品。";
  const artwork = (
    <div key="art" className="art">
      <Scene
        className="model"
        page={page}
        open={open}
        phase={phase}
        items={
          page === "cook"
            ? done
              ? done.usedFoods.map((name) => ({ name, quantity: 1 }))
              : phase === "idle"
                ? foods
                : frozen
            : stock
        }
        selected={!!selectedOffers.length}
        dish={done ? done.title : undefined}
        selectionCount={selectedOffers.length}
        paused={paused}
      />
      {page === "fridge" && (
        <button className="door" onClick={() => setOpen((v) => !v)}>
          {open ? "關上" : "打開"}冰箱
        </button>
      )}
    </div>
  );
  const hero = (
    <section className={"hero " + page}>
      {stacked && artwork}
      <div className="copy" key={page + phase}>
        <div className="over">
          <Leaf size={16} />
          {over}
        </div>
        <h1>{title}</h1>
        <p>{sub}</p>
        <div className="actions">
          {page === "home" && (
            <>
              <a
                className="primary"
                href={available.length ? "#cook" : "#fridge"}
              >
                <Sparkles />
                {available.length ? "開始鍊金" : "整理冰箱"}
                <ArrowRight />
              </a>
              {scan}
            </>
          )}
          {page === "fridge" && (
            <>
              <button
                className="primary"
                disabled={actionDisabled}
                onClick={() => setPanel("add")}
              >
                <Plus />
                新增食材
              </button>
              {scan}
            </>
          )}
          {page === "radar" && (
            <>
              {!demo && (
                <button
                  className="primary"
                  disabled={locating}
                  onClick={locate}
                >
                  <LocateFixed />
                  {locating ? "定位中…" : location ? "重新定位" : "開啟定位"}
                </button>
              )}
              {location && !directory && (
                <button
                  className={demo ? "primary" : "outline"}
                  aria-expanded={showMap}
                  onClick={() => {
                    setMap(!showMap);
                    if (!showMap) revealRadar();
                  }}
                >
                  {showMap ? <List /> : <MapIcon />}
                  {showMap ? "收起地圖" : "查看地圖"}
                </button>
              )}
              {demo && (
                <button className="outline" onClick={() => setPanel("modes")}>
                  <Navigation />
                  使用定位
                </button>
              )}
              {!demo && location !== campus && (
                <button
                  className="outline"
                  disabled={locating}
                  onClick={() => useCampus(true)}
                >
                  <Store />
                  查淡江門市
                </button>
              )}
            </>
          )}
          {page === "cook" &&
            (done ? (
              <>
                <button className="primary" onClick={() => setPanel("guide")}>
                  <BookOpen />
                  跟著煮
                </button>
                <button className="outline" onClick={reset}>
                  <RefreshCw />
                  重新搭配
                </button>
              </>
            ) : pending ? (
              <button
                className="outline"
                disabled={ready}
                onClick={() => dismiss.current()}
              >
                {ready ? "等候食譜…" : "略過動畫"}
              </button>
            ) : available.length ? (
              <button
                className="primary"
                onClick={() => cook()}
                disabled={!selectedStock.length}
              >
                <Sparkles />
                產生食譜
              </button>
            ) : (
              <a className="primary" href="#fridge">
                <Plus />
                先去建檔
              </a>
            ))}
        </div>
      </div>
      {!stacked && artwork}
    </section>
  );
  function emptyBox() {
    return (
      <div className="empty">
        <Refrigerator />
        <b>{stock.length ? "找不到相符的食材" : "冰箱目前是空的"}</b>
        {stock.length ? (
          <button
            className="text"
            onClick={() => {
              setFilter("");
              setSoon(false);
            }}
          >
            清除篩選
          </button>
        ) : (
          <div className="actions">
            <button className="text" onClick={() => setPanel("add")}>
              手動新增
            </button>
            {demo && (
              <button className="text" onClick={() => setPanel("samples")}>
                載入示範食材
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
  function inventory(short = false) {
    return (
      <section className="card">
        <div className="heading">
          <h2>
            <span className="tile">
              <Refrigerator />
            </span>
            {short ? "我的冰箱" : "食材清單"}
            <small>{stock.length}</small>
          </h2>
          {short ? (
            <a className="text" href="#fridge">
              查看全部
              <ChevronRight />
            </a>
          ) : (
            <button
              className={"chip " + (soonOnly ? "active" : "")}
              aria-pressed={soonOnly}
              onClick={() => setSoon((v) => !v)}
            >
              <Hourglass />
              即將到期
            </button>
          )}
        </div>
        {!short && (
          <label className="search">
            <Search />
            <input
              aria-label="搜尋食材"
              placeholder="搜尋食材"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
        )}
        {!displayed.length
          ? emptyBox()
          : (short ? displayed.slice(0, 4) : displayed).map((it) => {
              const n = daysLeft(it.expiry, today);
              return (
                <button
                  key={it.id}
                  className="row stock"
                  onClick={() => setPanel(it)}
                >
                  <FoodIcon name={it.name} />
                  <span className="grow">
                    <b>{it.name}</b>
                    <small>
                      {it.quantity} {it.unit}
                      {!short && it.expiry ? " · " + it.expiry : ""}
                    </small>
                  </span>
                  <span
                    className={
                      "badge " + (n < 0 ? "red" : n <= 2 ? "amber" : "")
                    }
                  >
                    {expiryText(n)}
                  </span>
                  {short ? (
                    <ChevronRight className="muted" />
                  ) : (
                    <PenLine className="muted" />
                  )}
                </button>
              );
            })}
        {!short && (
          <div className="end">
            {demo && stock.length > 0 && missing.length > 0 && (
              <button className="text" onClick={() => setPanel("samples")}>
                載入示範食材
              </button>
            )}
            {order}
          </div>
        )}
      </section>
    );
  }
  function products(short = false) {
    const visible = short
      ? liveOffers.slice(0, 4)
      : liveOffers.filter((o) => !store || o.store === store);
    return (
      <section className="card">
        <div className="heading">
          <h2>
            <span className="tile radar">
              <Radar />
            </span>
            {short ? "惜食雷達" : "附近即期品"}
            <small>{liveOffers.length}</small>
          </h2>
          {short ? (
            <a className="text" href="#radar">
              查看全部
              <ChevronRight />
            </a>
          ) : (
            location && (
              <button
                className="text"
                disabled={fetching}
                onClick={() => setRefresh((x) => x + 1)}
              >
                <RefreshCw className={fetching ? "spin" : ""} />
                更新
              </button>
            )
          )}
        </div>
        {demo && (
          <p className="caption">
            <Info />
            {short
              ? "示範商品與價格"
              : "淡江示範模式，門市、價格與商品均為模擬資料。"}
          </p>
        )}
        {!demo && location && visible.length > 0 && feed && (
          <p className="caption">
            <Info />
            {feed}
          </p>
        )}
        {!short && showMap && location && (
          <Suspense fallback={<p>載入地圖…</p>}>
            <OfferMap point={location} offers={liveOffers} onStore={setStore} />
          </Suspense>
        )}
        {!short && store && (
          <button className="chip active" onClick={() => setStore("")}>
            {store} · 清除篩選
          </button>
        )}
        {visible.map((o) => (
          <div className="row" key={o.id}>
            <FoodIcon name={o.name} />
            <span className="grow">
              <b>{o.name}</b>
              <small>
                <MapPin />
                {o.store.replace("示範門市・", "")} · {o.distance} m
              </small>
              {!short && (
                <small>
                  {o.personal && "個人紀錄 · "}販售至{" "}
                  {day(0, Date.parse(o.validUntil)) === today
                    ? ""
                    : day(0, Date.parse(o.validUntil))
                        .slice(5)
                        .replace("-", "/") + " "}
                  {time(o.validUntil)} ·{" "}
                  {o.observedAt
                    ? time(o.observedAt) + " 觀察"
                    : time(o.fetchedAt) + " 取得"}
                </small>
              )}
              {o.observedAt && (
                <small className="at-observation">
                  {demo ? "模擬 · " : ""}當時看到
                  {o.observedQuantity != null
                    ? " " + o.observedQuantity + " 件"
                    : "，數量未記錄"}
                  ，非即時庫存
                </small>
              )}
              {!allowed(o.name, avoid) && <small>不符合這餐的飲食條件</small>}
              {!short && o.personal && (
                <button
                  className="forget"
                  onClick={() => setRemoval(o)}
                  aria-label={"刪除紀錄" + o.name}
                >
                  <Trash2 />
                  移除 · 剩約 {validMinutes(o, now)} 分鐘
                </button>
              )}
            </span>
            <strong className="price">${o.price}</strong>
            <button
              className={
                "round select " + (picks.includes(o.id) ? "checked" : "")
              }
              aria-label={
                (picks.includes(o.id) ? "取消搭配" : "加入料理") + o.name
              }
              aria-pressed={picks.includes(o.id)}
              disabled={!allowed(o.name, avoid)}
              onClick={() => addOffer(o)}
            >
              {picks.includes(o.id) ? <Check /> : <Plus />}
            </button>
          </div>
        ))}
        {!visible.length && (
          <div className="empty">
            <MapPin />
            <b>
              {!location
                ? "尚未取得位置"
                : fetching
                  ? "查詢中…"
                  : "附近沒有可用的即期品"}
            </b>
            <span>
              {gps ||
                (!location
                  ? "同意定位後即可搜尋。未開啟也能用冰箱食材配餐。"
                  : feed)}
            </span>
            {!location && (
              <button className="text" onClick={locate} disabled={locating}>
                {locating ? "定位中…" : "使用我的位置"}
              </button>
            )}
            {location && !demo && !short && (
              <button className="text" onClick={() => setDirectory(true)}>
                <Store />
                查看門市並記錄商品
              </button>
            )}
          </div>
        )}
        {!short && (
          <div className="end">
            <span>
              已選 {selectedOffers.length} 項 · ${cost}
            </span>
            {order}
          </div>
        )}
      </section>
    );
  }
  function choice(label: string, body: ReactNode) {
    return (
      <section className="card">
        <h2>{label}</h2>
        {body}
      </section>
    );
  }
  return (
    <div className={paused ? "app is-paused" : "app"}>
      <header className="top">
        <div className="shell bar">
          <a className="brand" href="#home">
            <img width="40" height="40" src="/pot.svg" alt="" />
            剩食鍊金術
          </a>
          {!bottomNavigation && navigation}
          <div className="right">
            {modeButton}
            <button
              className="round play"
              aria-label={paused ? "播放動畫" : "暫停動畫"}
              onClick={pause}
            >
              {paused ? <Play /> : <Pause />}
            </button>
          </div>
        </div>
      </header>
      <main className="shell">
        {hero}
        {page === "radar" && <OfficialLookup />}
        {(page === "cook" || page === "radar") && !done && !pending && (
          <FollowThrough
            page={page}
            items={rescueItems}
            clear={() => setRescue([])}
          />
        )}
        {page === "radar" && !demo && !location && (
          <p className="gps-note">
            查淡江門市無須提供
            GPS。只有按下定位並授權後，本站伺服器才會收到查詢位置。
          </p>
        )}
        {problem ? (
          <div className="card error" role="alert">
            {problem}
            <button className="text" onClick={() => setReload((i) => i + 1)}>
              重新連線
            </button>
          </div>
        ) : loading ? (
          <p className="loader" role="status">
            <LoaderCircle className="spin" />
            整理冰箱中…
          </p>
        ) : (
          <>
            {page === "home" && (
              <TonightStart
                items={items}
                today={today}
                avoid={avoid}
                change={changeDiet}
                demo={demo}
                edit={setPanel}
                select={(ids) => {
                  setChosen(ids);
                  setRescue(ids);
                  setDirectory(false);
                  setStore("");
                  setMap(false);
                }}
              />
            )}
            {page === "home" && (
              <div className="cards">
                {inventory(true)}
                {products(true)}
              </div>
            )}
            {page === "fridge" && inventory()}
            {page === "radar" && (
              <div
                ref={radarResults}
                className="radar-results"
                role="region"
                aria-label="附近查詢結果"
                tabIndex={-1}
              >
                {!demo && location && accuracy && (
                  <p className="accuracy" role="status">
                    <LocateFixed />
                    裝置回報定位精度約 {accuracy} 公尺
                    {accuracy > 50 && "，距離僅供參考，可移到空曠處再定位。"}
                  </p>
                )}
                {!demo && location && (
                  <div className="switcher" role="group" aria-label="雷達內容">
                    <button
                      aria-pressed={!directory}
                      onClick={() => setDirectory(false)}
                    >
                      <Radar />
                      附近即期品
                    </button>
                    <button
                      aria-pressed={directory}
                      onClick={() => setDirectory(true)}
                    >
                      <Store />
                      門市與紀錄
                    </button>
                  </div>
                )}
                {!demo && location && directory ? (
                  <Directory
                    point={location}
                    onSaved={() => {
                      setStore("");
                      setRefresh((n) => n + 1);
                      setDirectory(false);
                      notify("已加入個人雷達");
                    }}
                  />
                ) : (
                  products()
                )}
              </div>
            )}
            {page === "cook" &&
              (done ? (
                <>
                  {cookError && (
                    <p className="error" role="alert">
                      {cookError}。上一道食譜已保留，可以重新搭配。
                    </p>
                  )}
                  <div className="cards result">
                    {choice(
                      "食材用量",
                      <>
                        <Reason dish={done} />
                        {consumed && (
                          <p className="help" role="status">
                            這餐已更新冰箱。
                            <a className="text" href="#fridge">
                              查看剩餘食材
                              <ChevronRight />
                            </a>
                          </p>
                        )}
                        {!consumed &&
                          done.hasAlternative &&
                          selectedStock.length > 0 && (
                            <button
                              className="another"
                              onClick={() => cook(true)}
                            >
                              <Shuffle />
                              換一道
                            </button>
                          )}
                        <p className="help">
                          共 {servings} 人份 · 預計另購 ${done.purchaseTotal}
                        </p>
                        <ul>
                          {done.ingredients.map((name, i) => (
                            <li key={i}>{name}</li>
                          ))}
                        </ul>
                        <div className="nutrition">
                          <div>
                            每人碳水化合物<b>{done.carbs} g</b>
                          </div>
                          <div>
                            每人蛋白質<b>{done.protein} g</b>
                          </div>
                        </div>
                        <p className="help">{done.note}</p>
                      </>,
                    )}
                    {choice(
                      "料理步驟",
                      <ol>
                        {done.steps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>,
                    )}
                  </div>
                </>
              ) : (
                <>
                  {cookError && (
                    <p className="error" role="alert">
                      {cookError}
                    </p>
                  )}
                  <div className="cards">
                    <section className="card">
                      <div className="heading">
                        <h2>
                          <span className="tile">
                            <Refrigerator />
                          </span>
                          選擇食材
                        </h2>
                        <a className="text" href="#fridge">
                          管理
                          <ChevronRight />
                        </a>
                      </div>
                      {!available.length ? (
                        <p className="help">
                          沒有可用食材，請先新增未過期的庫存。
                        </p>
                      ) : (
                        available.map((it) => (
                          <button
                            className="row"
                            key={it.id}
                            disabled={
                              pending ||
                              !allowed(it.name, avoid) ||
                              (!chosen.includes(it.id) &&
                                selectedStock.length >= 50)
                            }
                            aria-pressed={
                              chosen.includes(it.id) && allowed(it.name, avoid)
                            }
                            onClick={() =>
                              setChosen((old) => toggle(old, it.id))
                            }
                          >
                            <FoodIcon name={it.name} />
                            <span className="grow">
                              <b>{it.name}</b>
                              <small>
                                {it.quantity} {it.unit} ·{" "}
                                {expiryText(daysLeft(it.expiry, today))}
                                {!allowed(it.name, avoid) &&
                                  " · 飲食條件已排除"}
                              </small>
                            </span>
                            <span className="tick">
                              {chosen.includes(it.id) &&
                                allowed(it.name, avoid) && <Check />}
                            </span>
                          </button>
                        ))
                      )}
                      {available.length < stock.length && (
                        <p className="help">已排除過期食材。</p>
                      )}
                      {available.length > 50 && (
                        <p className="help">一次最多選擇 50 項冰箱食材。</p>
                      )}
                    </section>
                    <section className="card">
                      <div className="heading">
                        <h2>
                          <span className="tile radar">
                            <ShoppingBag />
                          </span>
                          搭配即期品
                        </h2>
                        <a className="text" href="#radar">
                          去挑選
                          <ChevronRight />
                        </a>
                      </div>
                      {selectedOffers.length ? (
                        selectedOffers.map((o) => (
                          <button
                            className="row"
                            key={o.id}
                            disabled={pending}
                            onClick={() => addOffer(o)}
                            aria-label={"移除" + o.name}
                          >
                            <FoodIcon name={o.name} />
                            <span className="grow">
                              <b>{o.name}</b>
                              <small>
                                {o.store} · ${o.price}
                              </small>
                            </span>
                            <Minus />
                          </button>
                        ))
                      ) : (
                        <p className="help">
                          目前只用冰箱裡的食材，不需要另購。
                        </p>
                      )}
                      <div className="row">
                        <UsersRound />
                        <b className="grow">料理份量</b>
                        <button
                          className="round"
                          aria-label="減少份量"
                          disabled={pending || servings === 1}
                          onClick={() => setServings((s) => s - 1)}
                        >
                          <Minus />
                        </button>
                        {servings} 人份
                        <button
                          className="round"
                          aria-label="增加份量"
                          disabled={pending || servings === 4}
                          onClick={() => setServings((s) => s + 1)}
                        >
                          <Plus />
                        </button>
                      </div>
                      <DietChoices
                        avoid={avoid}
                        change={changeDiet}
                        disabled={pending}
                      />
                      <Preferences
                        value={preference}
                        change={setPreference}
                        disabled={pending}
                      />
                      <div className="row">
                        <span className="grow">
                          已選 {selectedStock.length} 項庫存
                        </span>
                        <b>另購 ${cost}</b>
                      </div>
                      <button
                        className="primary full"
                        disabled={pending || !selectedStock.length}
                        onClick={() => cook()}
                      >
                        {pending ? (
                          <LoaderCircle className="spin" />
                        ) : (
                          <ChefHat />
                        )}
                        {pending
                          ? "料理中…"
                          : selectedStock.length
                            ? "開始鍊金"
                            : "請先選擇冰箱食材"}
                      </button>
                    </section>
                  </div>
                </>
              ))}
          </>
        )}
        <footer>
          <span>
            {version} ·{" "}
            {demo ? "展示模式 · 模擬門市與商品" : "個人模式 · 本瀏覽器專屬冰箱"}
          </span>
          <button className="text" onClick={() => setPanel("modes")}>
            <Settings2 />
            模式與隱私
          </button>
        </footer>
      </main>
      {bottomNavigation && navigation}
      {toast && (
        <div className="toast" role="status">
          <Check />
          {toast}
        </div>
      )}
      {removal ? (
        <Modal title="移除現場紀錄" onClose={() => setRemoval(undefined)}>
          <p>
            從個人雷達移除「{removal.store}」的{removal.name}？
          </p>
          <div className="actions">
            <button className="outline" onClick={() => setRemoval(undefined)}>
              取消
            </button>
            <button className="danger" onClick={() => removeVisit(removal)}>
              確認移除
            </button>
          </div>
        </Modal>
      ) : panel === "guide" ? (
        done && (
          <Guide
            dish={done}
            mode={mode}
            consumed={consumed}
            onConsumed={(next) => {
              setConsumed(true);
              setItems(next);
              setChosen((old) =>
                old.filter((id) => next.some((i) => i.id === id)),
              );
              setPicks([]);
              setRescue([]);
              setNow(Date.now());
            }}
            onClose={() => setPanel(null)}
          />
        )
      ) : panel === "modes" ? (
        <Modal title="選擇使用模式" onClose={() => setPanel(null)}>
          <p className="help">
            兩個冰箱的庫存各自保存。切換後會清除本次料理選擇。
          </p>
          {(["demo", "live"] as const).map((m) => (
            <button
              className="row"
              key={m}
              aria-pressed={m === mode}
              onClick={() => {
                setPanel(null);
                changeMode(m);
              }}
            >
              {m === "demo" ? <Sparkles /> : <Leaf />}
              <span className="grow">
                <b>{m === "demo" ? "淡江示範" : "個人模式"}</b>
                <small>
                  {m === "demo"
                    ? "使用示範冰箱和虛構的即期商品，無須定位。"
                    : "建立自己的冰箱，自行選擇是否授權定位。"}
                </small>
              </span>
              <span className="tick">{m === mode && <Check />}</span>
            </button>
          ))}
          <p className="help">
            本站使用匿名 Cookie
            辨識冰箱，不同裝置不會自動同步。選擇定位才會提供座標給本站查詢。個人雷達紀錄含門市與商品，失效後會自動清理。照片和食譜不寫入資料庫。確認用量後保留防止重複扣除的識別碼與摘要。
          </p>
          <p className="help">
            {!health
              ? "目前無法確認辨識服務設定，可先手動建檔。"
              : health.provider === "gemini"
                ? "雲端模型將接收送出的照片與食材，請避免包含個資。"
                : health?.provider === "ollama"
                  ? "使用自架 Ollama 模型。"
                  : (health.planner === "qwen"
                      ? "使用本機 Qwen 進行食材搭配、料理規劃與複核。"
                      : "使用本機食譜庫。") +
                    (health?.vision
                      ? "已啟用本機 CLIP 照片辨識。"
                      : "未開啟照片辨識，可手動建檔。")}
          </p>
        </Modal>
      ) : panel === "samples" ? (
        <Modal title="載入示範食材" onClose={() => setPanel(null)}>
          <p>補入{missing.map((x) => x.name).join("、")}。原本的庫存會保留。</p>
          <button
            className="primary full"
            onClick={async () => {
              setPanel(null);
              try {
                if (missing.length) await save(missing);
              } catch (e) {
                notify(message(e));
              }
            }}
          >
            確認載入
          </button>
        </Modal>
      ) : (
        panel && (
          <Editor
            initial={panel}
            mode={mode}
            health={health}
            save={save}
            onClose={() => setPanel(null)}
          />
        )
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
if (
  import.meta.env.PROD &&
  "serviceWorker" in navigator &&
  window.location.hash !== "#preview"
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}
