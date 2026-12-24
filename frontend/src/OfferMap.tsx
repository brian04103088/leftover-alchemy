import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { LocateFixed } from "lucide-react";
import { Modal } from "./Edit";
import { campus, type Offer, type Point } from "./domain";
import "leaflet/dist/leaflet.css";
import "./OfferMap.css";

type Place = Pick<Offer, "store" | "lat" | "lng">;
type Props = {
  point: Point;
  offers: Place[];
  onStore: (store: string) => void;
  directory?: boolean;
};
type Store = Point & { name: string; count: number };

function groupStores(offers: Place[]) {
  const groups = new Map<string, Store>();
  for (const { store, lat, lng } of offers) {
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    )
      continue;
    const group = groups.get(store);
    if (group) group.count++;
    else groups.set(store, { name: store, count: 1, lat, lng });
  }
  return Array.from(groups.values());
}

function storeMarker(
  { name, count, lat, lng }: Store,
  select: (name: string) => void,
  directory: boolean,
) {
  const content = document.createElement("div");
  const symbol = document.createElement("span");
  symbol.className = "om-shop";
  const label = document.createElement("span");
  label.className = "om-caption";
  // Leaflet treats HTML strings as markup. Only supply DOM nodes containing
  // plain text, including when a partner provides an unexpected store name.
  label.textContent = name
    .replace(/^示範門市・/, "")
    .replace(/^7-ELEVEN /, "7-11 ");
  content.append(symbol, label);
  const title = directory
    ? name + "，門市位置"
    : name + "，" + count + " 項即期品";
  const marker = L.marker([lat, lng], {
    icon: L.divIcon({
      className: "om-pin",
      html: content,
      iconSize: [40, 40],
      iconAnchor: [20, 20],
    }),
    title,
    keyboard: true,
    riseOnHover: true,
  });
  marker.on("add", () => {
    const element = marker.getElement()!;
    element.setAttribute("aria-label", "篩選" + title);
    const activate = () => select(name);
    marker.on("click", activate);
    element.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) activate();
      }
    });
  });
  return { marker, label, symbol, title };
}

function installMap(
  element: HTMLDivElement,
  center: Point,
  onFallback: (value: boolean) => void,
  allowTiles: boolean,
) {
  const map = L.map(element, {
    minZoom: 12,
    maxZoom: 19,
    zoomSnap: 0.25,
    scrollWheelZoom: false,
    zoomControl: false,
    attributionControl: false,
    zoomAnimation: !matchMedia("(prefers-reduced-motion: reduce)").matches,
  });
  const place = L.latLng(center.lat, center.lng);
  L.circle(place, {
    radius: 500,
    color: "#246647",
    weight: 2,
    dashArray: "5 5",
    opacity: 0.92,
    fillColor: "#4aaf68",
    fillOpacity: 0.12,
    interactive: false,
  }).addTo(map);
  function reset() {
    map.invalidateSize({ pan: false });
    map.fitBounds(place.toBounds(1000), {
      paddingTopLeft: [28, 60],
      paddingBottomRight: [28, 36],
      animate: false,
    });
  }
  reset();
  L.control
    .zoom({
      position: "bottomleft",
      zoomInTitle: "放大地圖",
      zoomOutTitle: "縮小地圖",
    })
    .addTo(map);
  L.control.attribution({ prefix: false }).addTo(map);
  L.marker(place, {
    keyboard: false,
    interactive: false,
    zIndexOffset: -500,
    icon: L.divIcon({
      className: "om-origin",
      iconSize: [16, 16],
      iconAnchor: [8, 8],
      html: false,
    }),
  }).addTo(map);

  // Always keep the radius, centre and local store geometry in Leaflet. If
  // tiles aren't available, the same hit targets still work on a simple grid.
  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    updateWhenIdle: true,
    keepBuffer: 1,
    referrerPolicy: "strict-origin-when-cross-origin",
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
  });
  let timeout: number | undefined;
  let failed = false;
  function stalled() {
    failed = true;
    onFallback(true);
  }
  function loading() {
    failed = false;
    window.clearTimeout(timeout);
    timeout = window.setTimeout(() => onFallback(true), 4500);
  }
  function complete() {
    window.clearTimeout(timeout);
    onFallback(failed || !navigator.onLine);
  }
  function connection() {
    if (allowTiles && navigator.onLine) {
      failed = false;
      tiles.addTo(map);
    } else {
      window.clearTimeout(timeout);
      tiles.remove();
      stalled();
    }
  }
  tiles.on("tileerror", stalled).on("loading", loading).on("load", complete);
  window.addEventListener("online", connection);
  window.addEventListener("offline", connection);
  // Let StrictMode finish its first mount/unmount before requesting tiles.
  const frame = requestAnimationFrame(connection);
  const size =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reset);
  size?.observe(element);
  return {
    map,
    reset,
    dispose() {
      cancelAnimationFrame(frame);
      size?.disconnect();
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
      window.clearTimeout(timeout);
      tiles
        .off("tileerror", stalled)
        .off("loading", loading)
        .off("load", complete);
      map.remove();
    },
  };
}

export default function OfferMap({
  point,
  offers,
  onStore,
  directory = false,
}: Props) {
  const node = useRef<HTMLDivElement>(null);
  const layer = useRef<ReturnType<typeof installMap> | null>(null);
  const callback = useRef(onStore);
  const [enable, setEnable] = useState(false);
  const tiles = point === campus || enable;
  const [fallback, setFallback] = useState(!tiles);
  const [choices, setChoices] = useState<Store[]>([]);
  const { lat, lng } = point;
  const signature = JSON.stringify(groupStores(offers));
  useEffect(() => {
    callback.current = onStore;
  }, [onStore]);
  useEffect(() => {
    setFallback(!tiles || !navigator.onLine);
    const instance = installMap(
      node.current!,
      { lat, lng },
      setFallback,
      tiles,
    );
    layer.current = instance;
    return () => {
      instance.dispose();
      layer.current = null;
    };
  }, [lat, lng, tiles]);
  useEffect(() => {
    const map = layer.current!.map;
    const groups: Store[] = JSON.parse(signature);
    setChoices([]);
    const clusters = new Map<number, Store[]>();
    const pins = groups.map((store, i) =>
      storeMarker(
        store,
        (name) => {
          const list = clusters.get(i);
          if (list && list.length > 1) setChoices(list);
          else callback.current(name);
        },
        directory,
      ),
    );
    for (const { marker } of pins) marker.addTo(map);
    // Flip the readable text toward available room, and hide overlapping
    // captions when zoomed out. Each marker retains its keyboard label.
    function labels() {
      const points = pins.map(({ marker }) =>
        map.latLngToContainerPoint(marker.getLatLng()),
      );
      const anchor = map.latLngToContainerPoint([lat, lng]);
      const { x: width, y: height } = map.getSize();
      // Regroup when the map zoom changes. Keep the original coordinates
      // for distance checks and never move pins to fictitious positions.
      clusters.clear();
      const leaders: number[] = [];
      points.forEach((p, i) => {
        const index = leaders.find(
          (j) =>
            Math.abs(points[j].x - p.x) < 40 &&
            Math.abs(points[j].y - p.y) < 40,
        );
        const el = pins[i].marker.getElement()!;
        el.style.display = index === undefined ? "" : "none";
        if (index !== undefined) clusters.get(index)!.push(groups[i]);
        else {
          leaders.push(i);
          clusters.set(i, [groups[i]]);
        }
      });
      const occupied = [...leaders.map((i) => points[i]), anchor].map((p) =>
        L.bounds(p.subtract([15, 15]), p.add([15, 15])),
      );
      occupied.push(
        L.bounds([0, height - 89], [55, height]),
        L.bounds([0, 0], [147, 47]),
        L.bounds([width - 52, 0], [width, 52]),
      );
      leaders.forEach((i) => {
        const { marker, symbol, label, title } = pins[i];
        const el = marker.getElement()!;
        const count = clusters.get(i)!.length;
        const clustered = count > 1;
        el.classList.toggle("om-cluster", clustered);
        el.title = clustered ? count + " 間鄰近門市，點選查看" : title;
        el.setAttribute("aria-label", clustered ? el.title : "篩選" + title);
        symbol.textContent = clustered ? String(count) : "";
        label.style.visibility = "hidden";
        if (clustered) return;
        const p = points[i],
          w = Math.min(120, label.offsetWidth);
        const side = p.x >= anchor.x ? "right" : "left";
        const offsets = {
          right: [17, -12],
          left: [-17 - w, -12],
          top: [-w / 2, -43],
          bottom: [-w / 2, 19],
        };
        for (const dir of [
          side,
          side === "left" ? "right" : "left",
          "top",
          "bottom",
        ] as (keyof typeof offsets)[]) {
          const [dx, dy] = offsets[dir],
            a = p.add([dx, dy]),
            b = a.add([w, 24]);
          if (a.x < 4 || a.y < 3 || b.x > width - 4 || b.y > height - 16)
            continue;
          const box = L.bounds(a, b);
          if (occupied.some((other) => other.intersects(box))) continue;
          label.style.left = 20 + dx + "px";
          label.style.top = 20 + dy + "px";
          label.style.visibility = "visible";
          occupied.push(box);
          break;
        }
      });
    }
    map.on("moveend resize", labels);
    labels();
    return () => {
      map.off("moveend resize", labels);
      pins.forEach(({ marker }) => marker.remove());
    };
  }, [lat, lng, signature, directory, tiles]);

  return (
    <div className="offer-map">
      <div
        className="om-map"
        ref={node}
        role="region"
        aria-label={
          directory
            ? "門市位置，查詢半徑 500 公尺，不含即時庫存"
            : "附近即期品門市地圖，查詢半徑 500 公尺"
        }
      />
      <div className="om-legend" role="status">
        <span />
        500 公尺{fallback && <small>相對位置</small>}
      </div>
      <button
        type="button"
        className="om-reset"
        aria-label="回到查詢中心"
        title="回到查詢中心"
        onClick={() => layer.current?.reset()}
      >
        <LocateFixed size={19} aria-hidden />
      </button>
      {!tiles && (
        <button
          className="om-enable"
          onClick={() => setEnable(true)}
          title="向 OpenStreetMap 請求這一帶的圖磚"
        >
          載入附近街圖 · OSM
        </button>
      )}
      {choices.length > 0 && (
        <Modal title="選擇門市" onClose={() => setChoices([])}>
          <p className="help">這幾間門市距離很近，可直接選店或放大地圖。</p>
          {choices.map((s) => (
            <button
              key={s.name}
              className="row cluster-choice"
              onClick={() => {
                setChoices([]);
                callback.current(s.name);
              }}
            >
              {s.name}
              {!directory && <small>{s.count} 項即期品</small>}
            </button>
          ))}
        </Modal>
      )}
    </div>
  );
}
