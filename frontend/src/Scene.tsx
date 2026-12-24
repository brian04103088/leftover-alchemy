import { memo, useLayoutEffect, useRef } from "react";
import { foodKind } from "./ingredients.js";
import { foodIcon, renderFrame, sceneStock } from "./renderer.js";

const pages = { home: 0, fridge: 1, radar: 2, cook: 3 } as const;
type Props = {
  page: keyof typeof pages;
  items: ReadonlyArray<{ name: string; quantity: number; id?: number }>;
  dish?: string;
  selectionCount?: number;
  selected: boolean;
  open: boolean;
  paused: boolean;
  phase: "idle" | "cook" | "done";
  className?: string;
};

export const FoodIcon = memo(function FoodIcon({ name, size = 44 }: { name: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const kind = foodKind(name);
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, 144, 144);
    ctx.drawImage(foodIcon(kind), 0, 0);
  }, [kind]);
  return (
    <canvas
      className="food-icon"
      width={144}
      height={144}
      style={{ width: size, height: size, flexShrink: 0 }}
      ref={ref}
      aria-hidden="true"
    />
  );
});

function attach(canvas: HTMLCanvasElement, source: Props) {
  const ctx = canvas.getContext("2d")!;
  const coarse = matchMedia("(pointer:coarse)").matches;
  let state = source;
  let page = pages[state.page];
  let stock = sceneStock(state.items);
  let arrivals: number[] = [];
  let incoming = -1;
  let arrival = 1,
    pulse = 1;
  let frame = 0,
    time = 0,
    last = -1,
    entry = 0,
    phaseAt = performance.now();
  let door = 0,
    angle = 0,
    target = 0,
    width = 640;
  let revision = 0,
    dirty = true,
    visible = true,
    stopped = false;
  let worker: Worker | null = null,
    busy = false;
  // Use sustained frame cost rather than a device name. Ignore isolated
  // slow frames while building the meshes for a newly opened page.
  let budget = coarse ? 640 : 800;
  let misses = 0;
  function measure(ms: number) {
    if (budget <= 400 || state.paused) return;
    misses = ms > (worker ? 30 : 18) ? misses + 1 : Math.max(0, misses - 1);
    if (misses >= 6) {
      budget = Math.max(400, Math.floor((width * 0.8) / 4) * 4);
      misses = 0;
      resize();
    }
  }
  let drag: { pointer: number; x: number; yaw: number } | null = null;
  function request() {
    if (!stopped && !document.hidden && visible && !frame && !busy) frame = requestAnimationFrame(draw);
  }
  function redraw() {
    dirty = true;
    request();
  }
  function resize() {
    const dpr = Math.max(1.4, Math.min(2, window.devicePixelRatio || 1));
    width = Math.max(400, Math.min(budget, Math.ceil(((canvas.clientWidth || 400) * dpr) / 4) * 4));
    redraw();
  }
  function draw(now: number) {
    frame = 0;
    if (stopped || !visible || document.hidden || busy) return;
    const still = state.paused;
    const dt = last < 0 ? 0 : Math.min(0.075, (now - last) / 1000);
    const speed =
      (page === 1 || page === 2 || state.phase === "done") &&
      arrival === 1 &&
      pulse === 1 &&
      entry === 1 &&
      angle === target &&
      (page !== 1 || door === Number(state.open))
        ? 18
        : budget <= 512
          ? 24
          : 30;
    if (!dirty && dt < 1 / speed - 0.001) {
      request();
      return;
    }
    dirty = false;
    last = now;
    const elapsed = Math.max(0, (now - phaseAt) * 0.001);
    if (!still) time += dt;
    entry = still ? 1 : Math.min(1, entry + dt * 3.4);
    door = still ? Number(state.open) : Math.max(0, Math.min(1, door + (state.open ? 1 : -1) * dt * 1.55));
    if (still || page !== 1 || !state.open) arrival = 1;
    else if (door > 0.62) arrival = Math.min(1, arrival + dt * 1.55);
    pulse = still ? 1 : Math.min(1, pulse + dt * 1.34);
    angle = still ? target : angle + (target - angle) * (1 - Math.exp(-dt * 14));
    if (Math.abs(angle - target) < 0.001) angle = target;
    const finished = state.phase === "done";
    const p = finished
      ? 1.85 + (still ? 0.55 : Math.min(0.55, elapsed))
      : state.phase === "cook"
        ? still
          ? 1.8
          : Math.min(1.85, elapsed)
        : 0;
    const params = {
      width,
      page,
      t: time,
      door,
      selected: state.selected,
      arrivals,
      arrival,
      pulse,
      incoming,
      title: state.dish || "",
      angle,
      p,
      finished,
      entry,
      stock,
      version: revision,
    };
    if (worker) {
      busy = true;
      worker.postMessage(params);
    } else {
      const start = performance.now();
      renderFrame(canvas, params);
      measure(performance.now() - start);
      if (!still) request();
    }
  }
  // Offload software 3D to keep form controls and scrolling responsive. iOS
  // versions without transferable bitmaps can run exactly the same renderer.
  if (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof OffscreenCanvas.prototype.transferToImageBitmap === "function"
  ) {
    try {
      worker = new Worker(new URL("./scene.worker.js", import.meta.url), {
        type: "module",
      });
      worker.onmessage = ({ data }) => {
        const bitmap: ImageBitmap = data.bitmap;
        if (!stopped && data.version === revision) {
          if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
          }
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(bitmap, 0, 0);
        }
        bitmap.close();
        busy = false;
        measure(data.ms);
        if (dirty || !state.paused) request();
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        busy = false;
        redraw();
      };
    } catch {
      worker = null;
    }
  }
  function rotate(value: number) {
    const bound = [0.82, 0.28, 0.41, 1.65][page];
    target = Math.max(-bound, Math.min(bound, value));
    redraw();
  }
  function down(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    drag = { pointer: event.pointerId, x: event.clientX, yaw: angle };
    canvas.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent) {
    if (drag && event.pointerId === drag.pointer)
      rotate(drag.yaw + (3.6 * (event.clientX - drag.x)) / Math.max(1, canvas.clientWidth));
  }
  function release() {
    drag = null;
    rotate(0);
  }
  function key(e: KeyboardEvent) {
    if (!["ArrowLeft", "ArrowRight", "Home", "Escape"].includes(e.key)) return;
    e.preventDefault();
    rotate(e.key === "ArrowLeft" ? target - 0.22 : e.key === "ArrowRight" ? target + 0.22 : 0);
  }
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("lostpointercapture", release);
  canvas.addEventListener("keydown", key);
  canvas.addEventListener("blur", release);
  const observer =
    typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
          if (visible) redraw();
        })
      : null;
  observer?.observe(canvas);
  const sizes = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
  sizes?.observe(canvas);
  document.addEventListener("visibilitychange", redraw);
  resize();
  return {
    set(next: Props) {
      const updated = sceneStock(next.items);
      if (state.page !== next.page) {
        page = pages[next.page];
        drag = null;
        target = angle = entry = door = 0;
        arrivals = [];
        incoming = -1;
        arrival = pulse = 1;
      } else if (page === 1 && next.items.length > state.items.length) {
        const known = new Set(state.items.map((item) => item.id));
        arrivals = next.items.flatMap(({ id }) => (id !== undefined && !known.has(id) ? [id] : []));
        if (arrivals.length) arrival = 0;
      } else if (
        page === 3 &&
        state.phase === "idle" &&
        next.phase === "idle" &&
        next.items.length > state.items.length
      ) {
        // Repeated ingredients can share the same 3D model. Match occurrences
        // individually, so the newly checked portion is the one that rises.
        const previous = [...stock.chosen];
        incoming = updated.chosen.findIndex((id: string) => {
          const i = previous.indexOf(id);
          if (i < 0) return true;
          previous.splice(i, 1);
          return false;
        });
        if (incoming >= 0) pulse = 0;
      } else if (page === 3 && (state.phase !== next.phase || next.items.length < state.items.length)) {
        incoming = -1;
        pulse = 1;
      } else if (
        page === 2 &&
        (next.selected !== state.selected || next.selectionCount !== state.selectionCount)
      ) {
        pulse = 0;
      }
      if (state.phase !== next.phase || state.page !== next.page) phaseAt = performance.now();
      stock = updated;
      state = next;
      revision++;
      redraw();
    },
    dispose() {
      stopped = true;
      worker?.terminate();
      cancelAnimationFrame(frame);
      observer?.disconnect();
      sizes?.disconnect();
      document.removeEventListener("visibilitychange", redraw);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("lostpointercapture", release);
      canvas.removeEventListener("keydown", key);
      canvas.removeEventListener("blur", release);
    },
  };
}

export function Scene(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const animation = useRef<ReturnType<typeof attach> | null>(null);
  useLayoutEffect(() => {
    const controller = attach(canvas.current!, props);
    animation.current = controller;
    return () => {
      controller.dispose();
      animation.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    animation.current?.set(props);
  }, [props]);
  const { page, items, selected, open, phase, className } = props;
  const names = items
    .filter((i) => i.quantity > 0)
    .map((i) => i.name)
    .slice(0, 6)
    .join("、");
  const label = {
    home: "冒著熱氣的橘色微笑琺瑯鍋",
    fridge: open ? "打開的薄荷綠冰箱，" + (names || "目前沒有食材") : "薄荷綠冰箱，門已關上",
    radar: "有紅色地標的微縮商店，" + (selected ? "已選擇商品" : "尚未選擇商品"),
    cook:
      (phase === "done" ? props.dish || "完成的料理" : phase === "cook" ? "食材入鍋" : "鍊金鍋") +
      (names ? "，" + names : ""),
  }[page];
  return (
    <canvas
      ref={canvas}
      className={className}
      width={800}
      height={616}
      role="img"
      tabIndex={0}
      aria-label={label + "。可左右拖曳或使用方向鍵轉動。"}
      style={{
        touchAction: "pan-y pinch-zoom",
        cursor: "grab",
        aspectRatio: "400/308",
      }}
    />
  );
}
