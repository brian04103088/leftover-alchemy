import { foodModels, foodKind } from "./ingredients.js";

// Local, texture-free orthographic renderer. All geometry uses a 400 × 308
// design plane; the raster workspace tracks the display density separately.
// Heavy frames run in a worker when available. No scene needs network access.
const { sin, cos, pow, sqrt, PI, max, min, abs } = Math,
  TAU = 2 * PI,
  clamp = (v) => max(0, min(1, v)),
  ease = (t) => {
    t = clamp(t);
    return t * t * (3 - 2 * t);
  };

function workspace(width, height, scale, centerY) {
  const buffer =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(width, height)
      : document.createElement("canvas");
  buffer.width = width;
  buffer.height = height;
  const context = buffer.getContext("2d");
  const surface = context.createImageData(width, height);
  return {
    width,
    height,
    scale,
    centerY,
    buffer,
    context,
    surface,
    depth: new Float32Array(width * height),
    key: null,
  };
}
// Synchronous paint calls share one depth attachment, never across threads.
let active;
function begin(target) {
  active = target;
  target.surface.data.fill(0);
  target.depth.fill(-9999);
}
function flush() {
  const { context, surface } = active;
  context.putImageData(surface, 0, 0);
}

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
function pose(A, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, k = 1) {
  const a = cos(rx),
    b = sin(rx),
    c = cos(ry),
    d = sin(ry),
    e = cos(rz),
    f = sin(rz);
  const B = [
      e * c,
      f * c,
      -d,
      e * d * b - f * a,
      f * d * b + e * a,
      c * b,
      e * d * a + f * b,
      f * d * a - e * b,
      c * a,
      x,
      y,
      z,
    ],
    M = [];
  for (let j = 0; j < 12; j += 3)
    for (let i = 0; i < 3; i++) {
      const v = A[i] * B[j] + A[i + 3] * B[j + 1] + A[i + 6] * B[j + 2];
      M[j + i] = j === 9 ? v + A[i + 9] : v * k;
    }
  return M;
}
function mesh(rows, n, colour, gloss = 0.18, sx = 1, sz = 1) {
  const P = [],
    F = [],
    color = [0, 2, 4].map((i) => parseInt(colour.slice(i, i + 2), 16));
  rows.forEach(([r, y, shade = 1], j) => {
    let a = rows[max(0, j - 1)],
      b = rows[min(rows.length - 1, j + 1)],
      dx = b[1] - a[1],
      dy = a[0] - b[0];
    for (let i = 0; i < n; i++) {
      const c = sin((TAU * i) / n),
        s = cos((TAU * i) / n),
        u = (dx * c) / sx,
        w = (dx * s) / sz,
        h = 1 / (sqrt(u * u + dy * dy + w * w) || 1);
      P.push(r * c * sx, y, r * s * sz, u * h, dy * h, w * h, shade);
      if (j) {
        const l = (j - 1) * n + i,
          m = (j - 1) * n + ((i + 1) % n);
        F.push(l, m, m + n, l, m + n, l + n);
      }
    }
  });
  return {
    P: Float32Array.from(P),
    F: Uint16Array.from(F),
    color,
    gloss,
    V: new Float32Array((P.length / 7) * 6),
  };
}
function ball(x, y, z, col, shine = 0.18, n = 16, taper = 0) {
  let r = [];
  for (let j = 0; j <= n; j++) {
    let u = (PI * j) / n;
    r.push([sin(u) * (1 + taper * cos(u)), -cos(u) * y, 1 - 0.17 * max(cos(u), 0)]);
  }
  return mesh(r, n * 2, col, shine, x, z);
}
function ring(R, r, col, gloss = 0.35, n = 60) {
  const rows = [];
  for (let j = 0; j <= 12; j++) {
    let u = (j * TAU) / 12;
    rows.push([R + r * cos(u), r * sin(u)]);
  }
  return mesh(rows, n, col, gloss);
}
// Skip highlights under one channel level, especially on rear-facing facets.
function shine(v, n) {
  if (v <= 0.77) return 0;
  // Exactly the three lobe exponents used by the studio lights.
  const v2 = v * v,
    v4 = v2 * v2,
    v8 = v4 * v4,
    v16 = v8 * v8;
  if (n === 26) return v16 * v8 * v2;
  const v32 = v16 * v16;
  return n === 34 ? v32 * v2 : v32 * v32 * v;
}
function paint(M, o) {
  const {
    width: W,
    height: H,
    scale,
    centerY,
    depth,
    surface: { data: rgba },
  } = active;
  const { P, F, V, color: C, gloss: g } = o,
    k = 1 / (sqrt(M[0] * M[0] + M[1] * M[1] + M[2] * M[2]) || 1);
  for (let i = 0, j = 0; i < P.length; i += 7, j += 6) {
    let x = P[i],
      y = P[i + 1],
      z = P[i + 2],
      u = P[i + 3],
      v = P[i + 4],
      w = P[i + 5];
    V[j] = W * 0.5 + scale * (M[0] * x + M[3] * y + M[6] * z + M[9]);
    V[j + 1] = centerY - scale * (M[1] * x + M[4] * y + M[7] * z + M[10]);
    V[j + 2] = M[2] * x + M[5] * y + M[8] * z + M[11];
    const nx = (M[0] * u + M[3] * v + M[6] * w) * k,
      ny = (M[1] * u + M[4] * v + M[7] * w) * k,
      nz = (M[2] * u + M[5] * v + M[8] * w) * k;
    const l =
      (0.615 +
        0.094 * ny +
        0.41 * max(0, -0.58 * nx + 0.72 * ny + 0.38 * nz) +
        0.13 * max(0, 0.85 * nx + 0.38 * ny) +
        0.066 * max(nz, 0)) *
      P[i + 6];
    let spec =
      shine(-0.355 * nx + 0.46 * ny + 0.813 * nz, 34) * g * 255 +
      shine(0.85 * nx + 0.3 * ny + 0.43 * nz, 26) * g * 132;
    let rim = (1 - clamp(nz)) ** 3 * (0.54 + 0.32 * ny) * 110;
    const glossTop = shine(0.19 * nx + 0.72 * ny + 0.664 * nz, 65) * g;
    const tileLight =
      min(1, max(0, (0.18 - abs(nx + 0.61)) * 16)) * min(1, max(0, (0.27 - abs(ny - 0.22)) * 10));
    spec += glossTop * 142 + g * tileLight * (abs(nx + 0.61) < 0.017 || abs(ny - 0.22) < 0.02 ? 12 : 49);
    // A curved studio reflection on enamel, with warm, ground-reflected light below.
    const enamel = max(0, g - 0.2);
    const reflection = clamp(1 - abs(ny - 0.21 - 0.3 * nx * nx) * 10);
    spec += enamel * reflection * reflection * (44 + 170 * nx * nx);
    // A broad reflected softbox rolls over the curved enamel as it turns.
    const strip = clamp(1 - abs(nx + 0.46 - 0.25 * ny) * 4.6);
    spec += enamel * strip * strip * max(0, nz) * 125;
    const bounce = clamp(-ny + 0.1) * nz * 20;
    const fill = clamp(0.92 - l) * 20;
    V[j + 3] = C[0] * l + spec + rim + bounce;
    V[j + 4] = C[1] * l + spec * 0.97 + rim * 0.96 + 0.52 * bounce + fill * 0.47;
    V[j + 5] = C[2] * (0.07 + 0.91 * l) + spec * 0.88 + rim * 0.84 + fill;
  }
  for (let i = 0; i < F.length; i += 3) {
    const a = F[i] * 6,
      b = F[i + 1] * 6,
      c = F[i + 2] * 6,
      X = V[a],
      Y = V[a + 1],
      U = V[b] - X,
      B = V[b + 1] - Y,
      T = V[c] - X,
      D = V[c + 1] - Y,
      det = U * D - B * T;
    if (det >= -0.00001) continue;
    const x0 = max(0, Math.ceil(min(X, V[b], V[c]))),
      x1 = min(W - 1, Math.floor(max(X, V[b], V[c]))),
      y0 = max(0, Math.ceil(min(Y, V[b + 1], V[c + 1]))),
      y1 = min(H - 1, Math.floor(max(Y, V[b + 1], V[c + 1])));
    const du = D / det,
      dv = -B / det;
    for (let y = y0; y <= y1; y++) {
      let u = (x0 - X) * du - ((y - Y) * T) / det,
        v = (x0 - X) * dv + ((y - Y) * U) / det,
        p = y * W + x0;
      for (let x = x0; x <= x1; x++, p++, u += du, v += dv) {
        const w = 1 - u - v;
        if (u < -0.00001 || v < -0.00001 || w < -0.00001) continue;
        let z = w * V[a + 2] + u * V[b + 2] + v * V[c + 2];
        if (z <= depth[p]) continue;
        depth[p] = z;
        const s = 4 * p;
        rgba[s] = w * V[a + 3] + u * V[b + 3] + v * V[c + 3];
        rgba[s + 1] = w * V[a + 4] + u * V[b + 4] + v * V[c + 4];
        rgba[s + 2] = w * V[a + 5] + u * V[b + 5] + v * V[c + 5];
        rgba[s + 3] = 255;
      }
    }
  }
}
// The alchemy cauldron, enamel rim, bubbles and finished plate.
const brass = "efb75a",
  mint = "399e82";
const belly = mesh(
  [
    [0, -58, 0.4],
    [40, -58, 0.57],
    [54, -54, 0.72],
    [69, -46, 0.85],
    [81, -32],
    [88, -15],
    [89, 0],
    [86, 14],
    [78, 28, 0.94],
    [75, 36, 0.62],
    [78, 44, 0.4],
    [78, 49],
    [70, 49],
    [66, 25, 0.6],
    [0, 5, 0.5],
  ],
  72,
  "238471",
  0.39,
);
const lip = ring(77, 6, brass, 0.55),
  gasket = ring(76, 2.5, "7b4c29"),
  stripe = ring(79, 1.6, brass),
  handle = ring(20, 5.5, brass, 0.46, 32),
  joint = ball(12, 12, 10, "ffcd69", 0.43, 10);
const foot = ball(12, 16, 11, "b47c36", 0.3, 10),
  soup = mesh(
    [
      [0, 0, 0.52],
      [72, 0, 0.62],
      [70, 2, 0.77],
      [66, 3, 0.81],
      [62, 3, 0.85],
      [58, 3, 0.9],
      [51, 3.7, 0.98],
      [43, 3.7, 0.99],
      [0, 4, 1],
    ],
    50,
    "ffba49",
    0.08,
  ),
  foam = ball(4, 4, 4, "fff19d", 0.42, 6);
const gem = ball(6, 6, 3, "fff6ae", 0.47, 9),
  crest = ring(20, 2, "f8c566", 0.45, 36),
  dot = ball(2.3, 2.3, 2.3, brass, 0.48, 6),
  bubbleRing = ring(12, 0.9, "ffe592", 0.25, 18),
  droplet = ball(2.9, 5, 2.9, "ffbd33", 0.43, 6, 0.3);
const steel = ball(3.6, 15, 3.4, "ffd97e", 0.44, 9),
  stone = ball(2.5, 9, 2.8, "ffdf7d", 0.49, 8);
const tomato = ball(29, 26, 28, "f64123", 0.34, 18, -0.05),
  leaf = ball(4, 2.9, 12, "72ac36", 0.13, 8),
  stalk = ball(2.5, 6, 2.5, "61952d", 0.13, 8);
const egg = ball(21, 29, 21, "ffe4ac", 0.24, 18, 0.15);
const cap = mesh(
  [
    [0, 0, 0.6],
    [20, 0, 0.55],
    [24, 1, 0.8],
    [25, 4, 0.92],
    [24, 11],
    [21, 17],
    [16, 21],
    [10, 23],
    [0, 24],
  ],
  44,
  "aa5c32",
  0.28,
);
const stem = mesh(
  [
    [0, -21],
    [9, -21],
    [13, -18],
    [13, -13],
    [9, -3, 0.72],
    [10, 3, 0.5],
    [0, 3, 0.45],
  ],
  32,
  "ffebc8",
  0.14,
);
const spot = ball(2.5, 3, 2.5, "f9cd96", 0.12, 6),
  herb = ball(6, 15, 2.8, "a3cb3d", 0.15, 9, 0.22);
const plate = mesh(
  [
    [0, -22, 0.6],
    [66, -22, 0.75],
    [83, -16, 0.83],
    [107, -2],
    [119, 10],
    [119, 14],
    [114, 15],
    [93, 5, 0.97],
    [81, 1, 0.89],
    [73, 0, 0.7],
    [64, -1, 0.6],
    [0, -1, 0.45],
  ],
  80,
  "ffefcf",
  0.18,
);
const edge = ring(117, 1.8, brass),
  band = ring(106, 2, mint),
  chunk = ball(14, 10, 12, "ffb51e", 0.18, 8),
  fold = ball(17, 9, 13, "ffe373", 0.17, 8);
const wedge = ball(21, 11, 13, "e84721", 0.34, 11),
  pulp = ball(16, 6, 9, "ff8452", 0.25, 9);
function mushroom(M) {
  paint(M, stem);
  paint(M, cap);
  for (let i = 0; i < 7; i++) {
    const u = i * 2.4;
    paint(pose(M, sin(u) * 16, 18, cos(u) * 16, 0, 0, 0, 0.6 + 0.17 * (i % 3)), spot);
  }
}

function tomatoModel(M) {
  paint(M, tomato);
  for (let j = 0; j < 6; j++) {
    const a = (j * TAU) / 6;
    paint(pose(M, 9 * sin(a), 24, 9 * cos(a), 0.2, a), leaf);
  }
  paint(pose(M, 0, 29, 0, 0, 0, 0.35), stalk);
}
const { model: ingredient, cooked } = foodModels({
  pose,
  paint,
  ball,
  box,
  mesh,
  ring,
  mushroom,
  tomato: tomatoModel,
  egg,
});
function pot(M, t, boil, p) {
  for (let i = 0; i < 3; i++)
    paint(pose(M, 56 * sin((i * TAU) / 3 + 1), -54, 56 * cos((i * TAU) / 3 + 1), 0, 0, 0.15), foot);
  paint(M, belly);
  paint(pose(M, 0, 47), lip);
  paint(pose(M, 0, 40), gasket);
  paint(pose(M, 0, 27), stripe);
  for (let h of [-1, 1]) {
    paint(pose(M, 95 * h, 19, 0, PI / 2, 0, h * 0.36), handle);
    paint(pose(M, 82 * h, 16), joint);
  }
  paint(pose(M, 0, 44), soup);
  // Expanding rings and droplets follow each impact. Keep the paths in
  // pot space so their far halves are properly occluded by the rim.
  for (let i = 0; i < 3; i++) {
    const u = (t * (0.65 + boil * 0.74) + 0.33 * i) % 1;
    const a = i * 2.1 + t * 0.26;
    const x = 33 * sin(a),
      z = 33 * cos(a);
    paint(pose(M, x, 47.88 - 1.65 * u ** 3, z, 0, 0, 0, 0.15 + u * 1.42), bubbleRing);
  }
  if (p > 0.54 && p < 1.78) {
    for (let i = 0; i < 14; i++) {
      const u = (p - 0.54 - i * 0.048) / (0.36 + 0.065 * (i % 4));
      if (u <= 0 || u >= 1) continue;
      const a = i * 2.399;
      const r = 9 + u * 52;
      paint(
        pose(
          M,
          r * sin(a),
          46 + u * (1 - u) * (116 + 26 * (i % 4)),
          r * cos(a),
          0.28 + u * 2.58,
          a,
          0,
          0.7 + (i % 3) * 0.22,
        ),
        droplet,
      );
    }
  }
  for (let i = 0; i < 17; i++) {
    const a = 2.4 * i + t * (0.1 + boil),
      r = 14 + ((i * 79) % 48),
      f = (t * (0.5 + 0.12 * (i % 4)) + i * 0.31) % 1;
    paint(
      pose(
        M,
        sin(a) * r,
        47 + f * f * (6 + 22 * boil),
        cos(a) * r,
        0,
        0,
        0,
        sin(f * PI) * (0.6 + (i % 3) * 0.43),
      ),
      foam,
    );
  }
  const badge = pose(M, 0, -2, 87, 0.14);
  paint(pose(badge, 0, 0, -1), badgeFace);
  paint(pose(badge, 0, 0, 0, PI / 2), crest);
  paint(pose(badge, 0, 0, 2), steel);
  paint(pose(badge, 0, 0, 2, 0, 0, PI / 2), stone);
  paint(pose(badge, 0, 0, 4), gem);
  for (let i of [-1, 1])
    for (let j = 0; j < 4; j++) {
      let u = i * (0.39 + 0.115 * j);
      paint(pose(M, 89 * sin(u), 1, 89 * cos(u), 0, 0, 0, 1 - j * 0.13), dot);
    }
  for (let i = 0; i < 15; i++) {
    const a = (i - 7) * 0.18;
    paint(pose(M, 82 * sin(a), -29, 82 * cos(a), 0.35, a, 0, 0.73), petal);
  }
}
const badgeFace = ball(20, 20, 2.5, "12554b", 0.2, 15);

// Share the same cut food geometry during the toss and on the finished dish.
const seed = ball(2.2, 1, 1, "ffd376", 0.23, 5);
const curd = ball(11, 5.3, 6.6, "fff09c", 0.24, 7);
const ricePearl = ball(4, 1.8, 1.85, "fff2cb", 0.18, 4);
function morsel(M, id, index) {
  if (id === "tomato") {
    paint(M, wedge);
    paint(pose(M, 0, 6, 3), pulp);
    for (let j = -1; j <= 1; j++) paint(pose(M, 6 * j, 11.9 - j * j, 2, 0, j * 0.6), seed);
  } else if (id === "egg") {
    const part = index % 2 ? fold : chunk;
    paint(M, part);
    paint(pose(M, 5, 3, -6, 0.43, 0.5, 0.9, 0.8), part);
    paint(pose(M, -4, 6, 3, 0.3, -0.73, 0.28), curd);
  } else if (id === "rice") {
    for (let j = 0; j < 9; j++) {
      const a = j * 2.4;
      const r = 3.25 * sqrt(j);
      paint(pose(M, sin(a) * r, 3 - 0.27 * j, cos(a) * r, 0.16, a * 2, sin(a) * 0.37), ricePearl);
    }
  } else cooked(M, id);
}

// Shallow china plate, glazed footed bowl, and toppings in local dish space.
const bowl = mesh(
  [
    [0, -54, 0.65],
    [45, -54, 0.58],
    [48, -52, 0.79],
    [49, -44, 0.82],
    [65, -39, 0.85],
    [79, -31],
    [93, -17],
    [103, -1],
    [108, 15],
    [110, 30],
    [110, 36],
    [108, 38],
    [103, 38],
    [101, 32, 0.95],
    [97, 12, 0.94],
    [89, -3, 0.83],
    [72, -19, 0.68],
    [33, -28, 0.53],
    [0, -28, 0.46],
  ],
  72,
  "248c82",
  0.4,
);
const porcelain = ring(106, 4, "fff4d2", 0.25),
  filigree = ring(109, 1.5, brass, 0.52),
  footRing = ring(48, 1.8, "e7b966", 0.4),
  stockSurface = ball(102, 4.5, 102, "ed8e24", 0.26, 26),
  milkSurface = ball(102, 4.5, 102, "fff3da", 0.18, 24);
const mound = mesh(
  [
    [0, -2],
    [69, -2, 0.67],
    [78, 3, 0.71],
    [78, 8],
    [74, 22],
    [63, 36],
    [45, 48],
    [27, 54],
    [0, 56],
  ],
  56,
  "e5ac53",
  0.16,
);
const grains = ["f7c069", "ffe095", "ffeab8", "ebaa39"].map((c) => ball(5.3, 3.0, 3.1, c, 0.17, 4));
const pearl = ball(2.5, 2.5, 2.5, "fff0b5", 0.35, 5);
const garnish = ball(7.2, 14, 2.2, "64a42a", 0.19, 7, 0.23);
const petal = ball(2.4, 6.7, 1.6, "f9d480", 0.35, 6, 0.33);
const glaze = ball(10, 0.75, 1.6, "ffd883", 0.36, 6);
function dishStyle(title) {
  if (/湯麵|拌麵|拉麵|義大利麵|炒麵|乾麵|沾麵|烏龍麵|米粉|冬粉/.test(title)) return "noodles";
  if (/燴飯|蓋飯/.test(title)) return "riceBowl";
  if (/湯|粥|蒸蛋/.test(title)) return "soup";
  if (/飯糰/.test(title)) return "patty";
  if (/炒飯/.test(title)) return "rice";
  if (/三明治|薄片|吐司|麵包/.test(title)) return "toast";
  if (/優格/.test(title)) return "light";
  if (/輕食/.test(title)) return "fruit";
  if (/炒蛋|煎蛋/.test(title)) return "eggs";
  return "stir";
}

// A wavy tubular noodle. Deform the centerline in three dimensions, with
// the tube's cross-section intact, before caching the mesh.
const strands = Array.from({ length: 12 }, (_, j) => {
  const noodle = ring(80 - 5.75 * j, 4.4, j % 3 ? "ffbd41" : "ffe495", 0.21, 52);
  for (let v = 0; v < noodle.P.length; v += 7) {
    const a = (TAU * ((v / 7) % 52)) / 52;
    const wave = 6 * sin(a * 4 + j * 0.6) + 3 * cos(a * 3);
    noodle.P[v] += sin(a) * wave + sin(2 * j) * 6;
    noodle.P[v + 1] += 5 * sin(a * 3 + j) + 3 * cos(a * 5 - j);
    noodle.P[v + 2] += cos(a) * wave + cos(2 * j) * 5;
  }
  return noodle;
});
function serveBowl(M, foods, style, title) {
  const light = style === "light";
  const rice = style === "riceBowl";
  const noodles = style === "noodles";
  const pale = rice || light || /粥|拌麵/.test(title);
  const vessel = pose(M, 0, -3, 0);
  paint(vessel, bowl);
  paint(pose(vessel, 0, 36), porcelain);
  paint(pose(vessel, 0, 26), filigree);
  paint(pose(vessel, 0, -50), footRing);
  for (let j = 0; j < 16; j++) {
    const a = (TAU * j) / 16;
    const sprig = pose(vessel, 106.9 * sin(a), 12, 106.9 * cos(a), 0.25, a);
    paint(pose(sprig, 0, -5), pearl);
    for (let h of [-1, 1]) paint(pose(sprig, h * 5, 2, 0, 0, 0, -0.76 * h), petal);
  }
  paint(pose(vessel, 0, 26), pale ? milkSurface : stockSurface);
  if (rice || /粥|湯飯/.test(title)) {
    const count = rice ? 310 : 95;
    for (let i = 0; i < count; i++) {
      const a = 2.39996 * i;
      const r = 92 * sqrt(i / count);
      paint(
        pose(
          vessel,
          sin(a) * r,
          (rice ? 36 : 30.6) - (i / count) * (rice ? 7 : 2.55),
          cos(a) * r,
          sin(i) * 0.31,
          1.75 * i,
          0.25,
          rice ? 1.47 : 1,
        ),
        ricePearl,
      );
    }
  }
  if (noodles) strands.forEach((part, j) => paint(pose(vessel, -6, 33 + j * 1.85, 0, 0, 0.15 * j), part));
  const extras = foods.filter((id) => id !== "noodles" && id !== "milk" && id !== "rice");
  const count = light ? 21 : noodles ? 12 : rice ? 23 : 17;
  for (let i = 0; i < count && extras.length; i++) {
    const a = i * 2.399;
    const id = extras[i % extras.length];
    const r = noodles ? 47 + (i % 3) * 15 : 17.6 * sqrt(i + 0.7);
    const height = noodles ? 52 - (r - 57) * 0.35 : rice || light ? 37 + 14 * (1 - r / 80) : 32;
    const model = pose(
      vessel,
      r * sin(a),
      height + 3 * cos(i),
      r * cos(a),
      0.1 + 0.39 * sin(i),
      a,
      cos(a) * 0.28,
      1.03,
    );
    morsel(model, id, i);
  }
  if (!pale) {
    for (let i = 0; i < 17; i++) {
      const a = i * 2.399,
        r = 74 + 9 * sin(2 * i);
      paint(pose(vessel, r * sin(a), 28.6, r * cos(a), 0, 0, 0, 0.67 + 0.37 * sin(i)), pearl);
      if (i % 3 === 0)
        paint(pose(vessel, 88 * sin(a), 28.45, 88 * cos(a), 0, a, 0, 0.9 + 0.4 * sin(i)), glaze);
    }
  }
  return noodles ? 63 : light || rice ? 57 : extras.length ? 42 : 31;
}
function serveRice(M, foods) {
  paint(M, mound);
  // Low-poly grains follow the curved surface. Golden and pale grains
  // alternate without generating new random positions each frame.
  for (let i = 0; i < 452; i++) {
    const a = i * 2.39996 + 0.06 * sin(i * 1.3);
    const v = (i + 0.5) / 452;
    const r = 79 * sqrt(1 - v * v);
    const model = pose(
      M,
      r * sin(a),
      6 + 51 * v + sin(i * 7.1),
      r * cos(a),
      0.8 * (1 - v) * cos(a),
      i * 2.85,
      (v - 1) * 0.8 * sin(a),
      1.17 + 0.14 * sin(i),
    );
    paint(model, grains[(i * 23) % 4]);
  }
  const extras = foods.filter((id) => id !== "rice" && id !== "noodles");
  if (extras.length)
    for (let i = 0; i < 29; i++) {
      const a = i * 2.4,
        v = (i + 0.45) / 29,
        r = 78 * sqrt(1 - v * v);
      const id = extras[i % extras.length];
      const k = id === "tomato" ? 0.7 : id === "scallion" ? 1 : id === "mushroom" ? 0.83 : 0.64;
      morsel(pose(M, r * sin(a), 6 + v * 50, r * cos(a), 0.7 * (1 - v), a, 0.2 * sin(i), k), id, i);
    }
  return 66;
}
const patty = mesh(
  [
    [0, -15, 0.7],
    [31, -15, 0.8],
    [38, -10, 0.85],
    [39, 1],
    [38, 10],
    [34, 15],
    [22, 17],
    [0, 17],
  ],
  40,
  "e7a34d",
  0.16,
);
function ricePatties(M) {
  for (let j = 0; j < 3; j++) {
    const a = (j * TAU) / 3;
    const m = pose(M, 47 * sin(a), 18, 47 * cos(a), 0, a);
    paint(m, patty);
    for (let i = 0; i < 79; i++) {
      const b = i * 2.39996,
        r = 4.1 * sqrt(i);
      paint(
        pose(m, r * sin(b), 16 + sin(i) - 0.13 * max(0, r - 20), r * cos(b), 0, b + i * 0.7, 0, 1),
        grains[i % 4],
      );
    }
    for (let i = -1; i <= 1; i++) paint(pose(m, 11 * i, 19, 0, 0, 0.25), box(4, 2.1, 51, 1, "b56225"));
  }
  return 0;
}
function serveToast(M, foods) {
  const toppings = foods.filter((id) => id !== "bread");
  for (let side of [-1, 1]) {
    const toast = pose(M, side * 33, side * 10 + 15, -side * 18, 0, 0.24 * side);
    paint(toast, box(101, 21, 120, 10, "c57537"));
    paint(pose(toast, 0, 8), box(91, 10, 111, 5, "ffda92"));
    for (let i = -2; i <= 2; i++)
      paint(pose(toast, i * 14, 12.7, 0, 0, 0.16), box(3, 1.6, 86, 0.7, "dd9c58"));
    for (let i = 0; i < 9 && toppings.length; i++) {
      const id = toppings[i % toppings.length];
      morsel(
        pose(toast, ((i % 3) - 1) * 26, 22, (Math.floor(i / 3) - 1) * 28, 0, 2.4 * i, 0.12 * sin(i), 0.9),
        id,
        i,
      );
    }
  }
  return 59;
}
function dish(M, foods, title) {
  const style = dishStyle(title);
  const bowlStyle = style === "soup" || style === "noodles" || style === "light" || style === "riceBowl";
  let top = 0;
  if (bowlStyle) top = serveBowl(M, foods, style, title);
  else {
    paint(M, plate);
    paint(pose(M, 0, 14.4), edge);
    paint(pose(M, 0, 11), band);
    for (let i = 0; i < 22; i++) {
      const a = (TAU * i) / 22;
      const edge = pose(M, sin(a) * 99, 8.5, cos(a) * 99, 0, a);
      paint(pose(edge, 0, 0, 0, 0, 0, 0, 0.61), pearl);
      for (let h of [-1, 1]) paint(pose(edge, h * 5, 0.3, 0.8, PI / 2, 0, h * 1.1, 0.58), petal);
    }
    if (!foods.length) return;
    if (style === "rice") top = serveRice(M, foods);
    else if (style === "patty") top = ricePatties(M);
    else if (style === "toast") top = serveToast(M, foods);
    else {
      const scrambled = style === "eggs";
      const pieces = scrambled ? ["egg", "egg", ...foods] : foods;
      for (let i = 0; i < 39; i++) {
        const id = pieces[i % pieces.length],
          a = i * 2.399,
          r = 11.8 * sqrt(i);
        const y = 11 + (1 - r / 76) * 21 + sin(i * 4) * 5;
        morsel(pose(M, sin(a) * r, y, cos(a) * r, 0.42 * sin(i), a, 0.33 * cos(i), 1.18), id, i);
      }
      top = 48;
    }
  }
  if (top && (style !== "toast" || foods.length > 1))
    for (let j = 0; j < 5; j++) {
      const a = j * 2.4;
      paint(pose(M, 10 * sin(a), top, 10 * cos(a), 1, a, 0.35), j % 2 ? herb : garnish);
    }
}
function halo(ctx, x, y, r, color, alpha = 1, squash = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, squash);
  ctx.globalAlpha = alpha;
  let g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  g.addColorStop(0, color);
  g.addColorStop(1, color + "00");
  ctx.fillStyle = g;
  ctx.fillRect(-r, -r, r * 2, r * 2);
  ctx.restore();
}
function star(ctx, x, y, r, a, color = "#f9ba43") {
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = color;
  let d = r * 0.12;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + d, y - d, x + r, y);
  ctx.quadraticCurveTo(x + d, y + d, x, y + r);
  ctx.quadraticCurveTo(x - d, y + d, x - r, y);
  ctx.quadraticCurveTo(x - d, y - d, x, y - r);
  ctx.fill();
  ctx.restore();
}

const boxes = new Map();
function box(w, h, d, r, colour, gloss = 0.2) {
  const key = [w, h, d, r, colour, gloss].join("/");
  if (boxes.has(key)) return boxes.get(key);
  const half = [w / 2, h / 2, d / 2],
    P = [],
    F = [],
    color = [0, 2, 4].map((i) => parseInt(colour.slice(i, i + 2), 16));
  r = max(0.001, min(r, ...half.map((v) => v * 0.999)));
  const steps = r > 4 ? 4 : r > 1.95 ? 2 : 1,
    N = 2 + 2 * steps;
  function axis(v, i) {
    return i <= steps ? -v + (r * i) / steps : v - (r * (N - 1 - i)) / steps;
  }
  for (let a = 0; a < 3; a++)
    for (let dir of [-1, 1]) {
      const b = (a + 1) % 3,
        c = (a + 2) % 3;
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const p = [],
            n = [],
            m = [];
          p[a] = dir * half[a];
          p[b] = dir * axis(half[b], i);
          p[c] = axis(half[c], j);
          for (let o = 0; o < 3; o++) {
            m[o] = min(half[o] - r, max(r - half[o], p[o]));
            n[o] = p[o] - m[o];
          }
          const l = Math.hypot(...n);
          for (let o = 0; o < 3; o++) {
            n[o] /= l;
            p[o] = m[o] + r * n[o];
          }
          let ix = P.length / 7;
          P.push(...p, ...n, 0.97 + (0.04 * p[1]) / half[1]);
          if (i && j) F.push(ix - N - 1, ix - N, ix, ix - N - 1, ix, ix - 1);
        }
    }
  const o = { P, F, color, gloss, V: new Float32Array((P.length / 7) * 6) };
  boxes.set(key, o);
  return o;
}
// The home mascot is a brand illustration. Only the fridge and recipe use stock.
const homeScene = (() => {
  const rind = "ea5224",
    enamel = "fa6627",
    metal = "ffd39a",
    dark = "502b18";
  const body = mesh(
    [
      [0, -56, 0.52],
      [68, -56, 0.7],
      [79, -53, 0.8],
      [87, -47, 0.92],
      [93, -37],
      [96, -22],
      [97, 4],
      [97, 23, 0.98],
      [97, 28, 0.86],
      [96, 31, 0.8],
      [88, 31, 0.65],
      [87, 25, 0.4],
      [82, -18, 0.33],
      [0, -33, 0.2],
    ],
    80,
    enamel,
    0.4,
  );
  const rim = ring(94, 4.8, "ffb165", 0.42),
    inside = ring(90, 2.6, "fff0ce", 0.4),
    lower = ring(81, 1.5, "ba3922"),
    piping = ring(94.1, 1.25, "ffac54", 0.44),
    collar = ring(17, 2.4, "ffc576", 0.55, 36),
    vein = ball(1, 14, 0.84, "cbeb65", 0.17, 6);
  const lid = mesh(
    [
      [0, 2, 0.65],
      [83, 2, 0.7],
      [96, 3, 0.8],
      [96, 7],
      [93, 10],
      [85, 11],
      [80, 14],
      [72, 19],
      [56, 23],
      [42, 25],
      [20, 25],
      [8, 25],
      [0, 25],
    ],
    86,
    rind,
    0.42,
  );
  const lidBand = ring(85, 1.3, "ffce86", 0.49),
    edge = ring(95, 2.8, "f89553", 0.4),
    stop = mesh(
      [
        [0, 0, 0.4],
        [16, 0, 0.65],
        [12, 5],
        [12, 8],
        [18, 12],
        [20, 16],
        [18, 21],
        [0, 21],
      ],
      38,
      "713c26",
      0.4,
    );
  const stem2 = ball(2.3, 11, 2.3, "659234", 0.15, 8),
    simmer = ball(90, 5, 90, "f4aa36", 0.15, 20);
  const iris = ball(5.2, 7.3, 3.4, "342119", 0.4, 14),
    blink = ball(5, 0.9, 1.7, dark, 0.18, 7),
    glint = ball(1.55, 1.55, 1, "fffffa", 0.5, 7),
    blush = ball(9, 4.6, 1.8, "ff9578", 0.24, 8);
  const smile = ball(1.45, 1.45, 1.4, dark, 0.12, 6);
  const carrot = mesh(
    [
      [0, -36],
      [3, -35],
      [7, -27],
      [9, -16],
      [14, 4],
      [16, 20],
      [16, 25],
      [13, 29],
      [0, 29],
    ],
    32,
    "ff7d14",
    0.22,
  );
  const crown = ball(5, 12, 4, "68ae41", 0.15, 8),
    groove = ball(4, 1, 1, "d45119", 0.1, 6);
  const little = ball(10, 14, 10, "91c745", 0.22, 8);
  const pea = ball(6, 6, 6, "58983d", 0.19, 8);
  function veggieM(M, t) {
    paint(M, carrot);
    for (let j = -1; j <= 1; j++) paint(pose(M, j * 6, 36, 0, 0, 0.22, -j * 0.62), crown);
    for (let j = 0; j < 3; j++)
      paint(pose(M, j % 2 ? 5 : -3, 19 - 13 * j, 15 - 2.3 * j, 0, 0.15, 0.1), groove);
  }
  return function home(t, angle, entry) {
    const camera = pose(I, 0, -5, 0, 0.25);
    const rad = 0.06 * sin(t * 1.2) + angle - 0.21 * (1 - ease(entry));
    const pan = pose(camera, 0, -1, 0, 0, rad);
    paint(pan, body);
    paint(pose(pan, 0, 31), rim);
    paint(pose(pan, 0, 31.7), inside);
    paint(pose(pan, 0, -52), lower);
    paint(pose(pan, 0, -34), piping);
    for (let h of [-1, 1]) {
      const grip = pose(pan, 94 * h, 15, 0, 0, 0, 0.12 * h);
      for (let j of [-1, 1]) paint(pose(grip, 12 * h, 0, 18 * j), box(35, 13, 12, 5.8, rind, 0.35));
      paint(pose(grip, 28 * h, 0, 0), box(16, 15, 47, 7.25, enamel, 0.33));
      for (const j of [-1, 1]) paint(pose(grip, 9 * h, 6, 18 * j, 0, 0, 0, 1.49), dot);
      let e = pose(pan, 29 * h, 1, 92, 0, 0.32 * h);
      const eyes = cos(2.15 * t + 0.7) < -0.987;
      paint(e, eyes ? blink : iris);
      if (!eyes) paint(pose(e, -1.3, 2.7, 3), glint);
      paint(pose(pan, h * 43, -8, 87, 0, 0.46 * h), blush);
    }
    for (let j = 0; j <= 15; j++) {
      let a = (2.4 * j) / 15 - 1.2;
      paint(pose(pan, 7 * sin(a), -1 - 7 * cos(a), 97), smile);
    }
    const nod = sin(t * 1.78);
    const lift = 7 * nod + 7 * sin(PI * entry) - 17 * (1 - ease(entry));
    const hat = pose(pan, -12 + 1.8 * nod, 76 + lift, -23, -0.05, 0.07, 0.17 + 0.055 * nod - 0.09 * angle);
    paint(hat, lid);
    paint(pose(hat, 0, 11), lidBand);
    paint(pose(hat, 0, 5), edge);
    paint(pose(hat, 0, 24), stop);
    paint(pose(hat, 0, 25), collar);
    const leafBase = pose(hat, 0, 44, 0, 0, 0.24, -0.3 + sin(t * 1.78 - 0.42) * 0.12);
    paint(pose(leafBase, 0, 6), stem2);
    const sprout = pose(leafBase, 14, 21, 0, 0.29, -0.25, -0.9);
    paint(sprout, ballLeaf);
    paint(pose(sprout, 0, -2, 3.6), vein);
    const bud = pose(leafBase, -10, 18, 1, 0.32, 0.05, 0.95);
    paint(bud, smallLeaf);
    paint(pose(bud, 0, -1, 2.7, 0, 0, 0, 0.75), vein);
    const tray = pose(pan, 0, 29, 0);
    paint(pose(tray, 0, -6), simmer);
    for (let j = 0; j < 13; j++) {
      const a = 2.4 * j + 0.19 * t,
        step = (j * 0.31 + t * 0.81) % 1;
      paint(pose(tray, 77 * sin(a), 25 * step * step, 68 * cos(a), 0, 0, 0, 0.93 * sin(PI * step)), foam);
    }
    for (let i = 0; i < 10; i++) {
      let a = (TAU * i) / 10;
      paint(pose(tray, 73 * sin(a), 10 + 2 * sin(2 * t + i), 54 * cos(a), 0.55, 0.1, -sin(a) * 0.49), little);
    }
    ingredient(pose(tray, -52, 12, 22, 0.19, 0.1, 0.2, 0.72), "tomato");
    ingredient(pose(tray, 13, 16, 31, 0.2, 0.1, -0.26, 0.67), "egg");
    mushroom(pose(tray, 49, 16, 12, -0.32, 0.08, -0.2, 0.91));
    for (let i = 0; i < 5; i++)
      paint(pose(tray, -20 + cos(i * 2.4) * 10, 13 + sin(i * 2.4) * 6, 43 + i), pea);
    const F = pose(camera, 0, 0, 0, 0, angle * 0.23);
    ingredient(pose(F, -132, 87 + sin(t * 2.45) * 5, 14, 0.3, 0.2 * t, 0.45 + 0.09 * nod, 0.84), "tomato");
    veggieM(pose(F, 122, 84 + cos(t * 2.14) * 6, -10, 0.1, 0.42 * sin(t), -0.66 + sin(t) * 0.16, 0.82));
    mushroom(pose(F, 116, -34 + 2 * sin(1.8 * t), 63, -0.3, 0.5, -0.34, 0.84));
    ingredient(pose(F, -107, -33 + sin(t * 1.7) * 2, 61, -0.2, 0, 0.64, 0.72), "egg");
    for (let j = 0; j < 4; j++) {
      let h = j % 2 ? -1 : 1;
      paint(
        pose(
          F,
          (j < 2 ? 151 : 84) * h,
          (j < 2 ? 43 : 127) + sin(j + t) * 6,
          0,
          0.3,
          j + t * 0.55,
          h * (0.95 + 0.18 * sin(t)),
          0.72,
        ),
        smallLeaf,
      );
    }
  };
})();
const ballLeaf = ball(10, 19, 4, "60af3b", 0.22, 13, 0.1),
  smallLeaf = ball(7, 14, 3, "98d444", 0.25, 12, -0.15);

// Produce stand. The pin is composited separately so the building only
// needs repainting on a rotation or a change to the selected offer.
function shopScene(angle, selected) {
  const cache = shopScene.cache || (shopScene.cache = new Map());
  function unit(kind, create, args) {
    const key = kind + args.join(",");
    if (!cache.has(key)) cache.set(key, create(...args));
    return cache.get(key);
  }
  function B(m, x, y, z, w, h, d, r, c, rx = 0, ry = 0, rz = 0, g = 0.13) {
    paint(pose(m, x, y, z, rx, ry, rz), unit("B", box, [w, h, d, r, c, g]));
  }
  function S(m, x, y, z, u, v, w, c, rz = 0, g = 0.15, n = 8) {
    paint(pose(m, x, y, z, 0, 0, rz), unit("S", ball, [u, v, w, c, g, n]));
  }
  const jade = "197963",
    spruce = "124f49",
    pool = "53b99b",
    ice = "b5e3c9",
    cream = "fff1bd",
    milk = "fff8d4",
    red = "fa4833",
    cider = "dd7835",
    oak = "994e27",
    honey = "ffb743",
    dark = "6f3525",
    lemon = "ffda68";
  const M = pose(pose(I, 0, -26.5, 0, 0.307), 0, 0, 0, 0, -0.415 + angle);
  // Glazed tile island and leaf-green curb.
  B(M, 0, -3, 0, 277, 12, 152, 5.8, spruce);
  B(M, 0, -1, 0, 279, 6, 154, 2.95, honey);
  B(M, 0, 2, 0, 280, 8, 155, 3.9, "f6d99b");
  B(M, 0, 5, 0, 277, 4, 152, 1.9, "ffe8b9");
  B(M, 0, 7, -4, 271, 1.2, 129, 0.55, "ebc28d");
  for (let i = 0; i < 10; i++) B(M, -124.2 + i * 27.6, 7, 68, 26.5, 2.6, 15, 1.27, "ffedc4");
  for (let i = 0; i < 5; i++) B(M, 112, 7.7, -55 + i * 25.5, 45, 2.1, 24.4, 1, "f9daa1");
  // Main shell with jade enamel eaves and brass trim.
  const H = pose(M, 0, 7, -10);
  B(H, 0, 3, 0, 180, 7, 104, 3, "9a5f36");
  B(H, 0, 10, 0, 178, 13, 102, 3, cider);
  B(H, 0, 56, 0, 173, 95, 99, 6, cream);
  B(H, 0, 15, 0, 176, 5, 101, 2, "ffb453");
  B(H, 0, 98, 0, 178, 23, 104, 5, "ffd490");
  B(H, 0, 107, 0, 185, 8, 111, 3.8, spruce);
  B(H, 0, 111, 0, 190, 6, 116, 2.9, honey);
  B(H, 0, 115, 0, 193, 8, 119, 3.9, jade);
  B(H, 0, 119, 0, 185, 6, 110, 2.95, pool);
  B(H, 0, 121, 0, 169, 3, 95, 1.48, "399b79");
  for (let i = -5; i <= 5; i++) B(H, 15 * i, 122.8, 0, 3, 1.6, 88, 0.78, "5fb697");
  for (const x of [-80, 80]) {
    B(H, x, 53, 49.5, 9, 89, 6, 2.9, "ffce76");
    B(H, x, 20, 51, 11, 11, 8, 2, cider);
  }
  // Recessed glazing. The narrow shelves and bottles sit under the mullions.
  function windowPane(F, width, n) {
    B(F, 0, 0, 0, width + 7, 55, 5, 2.45, oak);
    B(F, 0, 0, 2, width + 5, 53, 5, 2.45, jade);
    B(F, 0, 0, 4, width - 3, 45, 2, 0.9, spruce);
    const a = (width - 4) / n;
    for (let i = 0; i < n; i++) {
      let u = a * (i - (n - 1) * 0.5);
      B(F, u, 0, 5.25, a - 2.6, 43, 2, 0.98, "67c0b2");
      B(F, u, 12, 6.2, a - 3, 14, 1.1, 0.5, "8bd2bd");
      B(F, u - 4, 10, 7, 2, 14, 1, 0.49, ice, 0, 0, -0.49);
      B(F, u + 0.4, 11, 7, 1.1, 11, 1, 0.48, milk, 0, 0, -0.49);
      for (let j = -1; j <= 1; j++) {
        const h = 8 + 3 * ((i * 2 + j + 4) % 3),
          x = u + 6.9 * j;
        B(F, x, -20 + h / 2, 7, 5.8, h, 3.5, 1.73, [lemon, "ff8462", "ffeabe", "3c997a"][(j + i + 1) % 4]);
        B(F, x, h - 19, 7, 3, 3, 2.8, 1, cream);
      }
    }
    B(F, 0, 1.5, 8, width - 3, 3.2, 3, 1.35, jade);
    B(F, 0, -25, 5, width + 11, 5, 13, 2.45, "ffaa46");
  }
  windowPane(pose(H, -30, 42, 49), 84, 3);
  const side = pose(H, 86, 42, 0, 0, Math.PI / 2);
  windowPane(side, 58, 2);
  B(side, 0, 30, 7, 73, 6, 18, 2.9, jade, 0.19);
  B(side, 0, 28, 15, 69, 4, 3, 1.3, honey);
  for (let j = 0; j < 3; j++) {
    B(side, -33 + j * 11, 42 + (j % 2) * 5, 0, 9, 4, 3, 1.3, "f1a25d");
    B(side, 25 + j * 6, -31 + (j % 2) * 4, 0, 5, 3, 3, 1, "ef995c");
  }
  // Rounded entryway, knocker, hanging plaque and a pair of stone steps.
  const frame = pose(H, 45, 0, 50);
  B(frame, 0, 36, 2, 49, 72, 6, 3, oak);
  B(frame, 0, 36, 5, 45, 71, 4, 1.9, spruce);
  B(frame, 0, 36, 6.3, 38, 64, 2, 0.9, "ffc35a");
  B(frame, 0, 34, 6.95, 34, 60, 1, 0.45, "ffe7a0");
  for (let j = 0; j < 3; j++) B(frame, 0, 14 + 12 * j, 7.55, 32, 2, 0.7, 0.3, "e6964e");
  // The door and its hanging sign move around different pivots.
  function drawDoor(pulse) {
    const swing = selected ? 0.38 * ease(pulse * 3) + 0.35 * sin(PI * pulse) : 0;
    const D = pose(pose(frame, 20, 0, 7.6, 0, swing), -20, 0, -7.6);
    B(D, 0, 36, 8.6, 40, 58, 3, 1.45, jade);
    B(D, 0, 47, 10, 30, 31, 3, 1.4, "8cd9c4");
    B(D, 0, 18, 10, 30, 16, 3, 1.45, "389b78");
    const sway = selected ? sin(pulse * TAU * 1.7) * (1 - pulse) * 0.34 : 0;
    const plaque = pose(D, 0, 52, 12, 0, 0, 0.08 + sway);
    B(plaque, -4.3, -4, 0, 0.95, 12, 1, 0.44, oak, 0, 0, -0.74);
    B(plaque, 4.3, -4, 0, 0.95, 12, 1, 0.44, oak, 0, 0, 0.74);
    B(plaque, 0, -8.5, 1, 20, 10, 2.8, 1.35, "fff3c8");
    B(plaque, 0, -8.5, 2.7, 12, 2, 1, 0.48, cider);
    S(D, -13, 26, 13, 3.7, 3.7, 3.7, honey, 0, 0.44);
  }
  B(frame, 0, 3, 17, 56, 5, 18, 2.4, "c68c5d");
  B(frame, 0, 5, 16, 54, 4, 16, 1.9, milk);
  B(frame, 0, 7.5, 17, 32, 1.5, 10, 0.7, red);
  for (let x of [-79, 79]) {
    B(H, x, 50, 55, 5, 15, 5, 2.3, spruce);
    B(H, x, 53, 60, 3, 3, 13, 1.5, spruce);
    S(H, x, 47, 65, 4.6, 6, 4.6, selected ? "fffbd5" : "ffbe4d", 0, 0.41);
    B(H, x, 53, 65, 10.5, 3.6, 10.5, 1.76, spruce);
    B(H, x, 41.5, 65, 8, 2.5, 8, 1.24, honey);
  }
  // Scalloped canvas awning.
  for (let j = -5; j <= 5; j++) {
    const x = j * 15,
      c = j % 2 ? red : milk;
    B(H, x, 78.5, 65, 15.13, 5.4, 38.8, 1.47, c, 0.579);
    B(H, x, 66.2, 80.7, 15.05, 9.1, 5, 2.4, c);
    S(H, x, 63.4, 80.8, 7.6, 5.4, 2.55, c, 0, 0.08);
  }
  B(H, 0, 90, 51, 170, 4.7, 7, 2.25, oak);
  // A seedling medallion above the door.
  const sign = pose(H, 0, 102, 61);
  B(sign, 0, 0, 0, 96, 19, 9, 4.4, spruce);
  for (let i of [-1, 1]) {
    B(sign, i * 31, 0, 5, 19, 3, 2, 0.95, honey);
    S(sign, i * 20, 0, 5, 1.35, 1.35, 1.55, lemon);
  }
  S(sign, 0, 0, 4, 17, 17, 5, honey, 0, 0.3, 16);
  S(sign, 0, 0, 6, 14, 14, 5, spruce, 0, 0.1, 16);
  S(sign, -4.5, 1.3, 12, 3.8, 7, 1.9, "b9df48", 0.93);
  S(sign, 4.1, 3, 12, 3.9, 7.9, 1.9, "83ce57", -0.73);
  B(sign, -0.15, -5, 12, 1.75, 8, 2, 0.86, "cce764");
  function tree(x, z, k) {
    const L = pose(M, x, 7, z, 0, 0, 0, k);
    S(L, 0, 1, 0, 22, 2.6, 17, "9bad5c");
    B(L, 0, 22, 0, 9, 43, 10, 4.35, "a6552b");
    B(L, -6, 29, 0, 5, 20, 6, 2.46, oak, 0, 0, 0.88);
    S(L, 0, 54, 0, 25, 27, 23, "468e46", 0, 0.14, 10);
    S(L, -14, 51, 0, 17, 20, 18, "69b94e", 0, 0.14, 10);
    S(L, 14, 50, 4, 15, 17, 17, "78b84b");
    S(L, -3, 73, 1, 21, 24, 21, "8dcc46", 0, 0.13, 12);
    S(L, -9, 65, 13, 16, 16, 12, "96d847");
    S(L, 7, 57, 16, 13, 14, 12, "72bd3f");
    S(L, 6, 77, 17, 4, 4.7, 4, "ffc22e");
    S(L, -15, 61, 23, 4.7, 4.7, 4.7, "ff912f");
    S(L, 10, 53, 26, 4, 4, 4.5, "ffbc27");
  }
  tree(-118, 15, 0.99);
  tree(112, -36, 1.09);
  function bush(x, z, k) {
    const L = pose(M, x, 7, z, 0, 0, 0, k);
    S(L, 0, 6, 0, 16, 9, 12, "438947");
    S(L, -11, 8, 0, 9, 10, 10, "67b345");
    S(L, 1, 13, 0, 11, 12, 11, "80ca45");
    S(L, 11, 7, 1, 9, 8, 9, "9cd745");
    for (let i = 0; i < 3; i++) S(L, 7 * i - 9, 12 + (i % 2) * 4, 9, 2.4, 2.4, 2.6, i === 1 ? milk : lemon);
  }
  bush(-113, 48, 0.94);
  bush(115, -14, 0.95);
  bush(115, 5, 0.8);
  // Fresh produce crates. The chosen mushrooms rise as a group.
  function crate(x, shrooms) {
    const K = pose(M, x, 8.4, 59);
    B(K, 0, 6, 0, 40, 12, 23, 2, oak);
    for (let i of [-1, 1]) {
      B(K, i * 18, 8, 0, 4, 15, 24, 1.5, honey);
      B(K, i * 15, 8, 12, 3, 15, 3, 1, cider);
    }
    B(K, 0, 4, 12, 41, 5, 3, 1.48, "e8843e");
    B(K, 0, 11, 12, 41, 5.7, 3, 1.48, shrooms && selected ? lemon : "ffba5e");
    for (let i = -1; i <= 1; i++) {
      if (shrooms) {
        const u = selected ? 5 : 0;
        mushroom(pose(K, i * 10.5, (i ? 15.5 : 19) + u, i ? 3 : -3, 0.05, 0, -i * 0.22, i ? 0.259 : 0.323));
      } else {
        for (let a = 0; a < 2; a++) {
          const p = i * 10.4 + a * 2;
          S(K, p, 15.8 + 2.3 * a, 5 - a * 10, 5.75, 5.7, 5.75, a ? lemon : "f74b28", 0, 0.33);
          S(K, p + 0.85, 21.4 + 2.3 * a, 5 - a * 10, 1.7, 3, 1.4, "57a832", -0.98);
        }
      }
    }
  }
  crate(-56, false);
  crate(-10, true);
  // Freestanding painted market sign on the walkway.
  const A = pose(M, 111, 8.6, 42, 0, -0.15);
  for (let i of [-1, 1]) {
    B(A, i * 13.2, 17, -5, 4, 37, 4, 1.8, oak, 0.34);
    B(A, i * 13.2, 17, 6, 4.3, 37, 4.3, 2, cider, -0.31);
  }
  const board = pose(A, 0, 22, 5, -0.31);
  B(board, 0, 0, 0, 34, 34, 5, 2.4, "ec9e46");
  B(board, 0, 0, 3, 28, 28, 2.5, 1.2, spruce);
  B(board, 0, -8, 4.6, 16, 1.8, 1.2, 0.58, milk);
  mushroom(pose(board, 0, 2, 6, 0.03, 0, 0.18, 0.32));
  active.lamps = [-79, 79].map((x) => pose(H, x, 47, 65));
  active.crate = pose(M, -10, 31, 59);
  return drawDoor;
}

// Retain an unshaded copy of the store only during the door swing. Restoring
// both colour and depth avoids redrawing trees, windows and produce on each
// frame, while still allowing the door to pass behind foreground objects.
function drawShop(angle, selected, pulse) {
  const { depth, surface, shop } = active;
  const moving = selected && pulse < 1;
  let drawDoor;
  if (shop && shop.angle === angle && selected) {
    depth.set(shop.depth);
    surface.data.set(shop.data);
    drawDoor = shop.drawDoor;
  } else {
    drawDoor = shopScene(angle, selected);
    if (moving) active.shop = { angle, drawDoor, depth: depth.slice(), data: surface.data.slice() };
  }
  drawDoor(pulse);
  if (!moving) active.shop = null;
}
function drawMarker(selected) {
  const key = selected ? "added" : "empty";
  if (!markers.has(key)) {
    const target = workspace(144, 144, 2, 55);
    begin(target);
    const pin = pose(I, 0, 0, 0, 0, 0.14, -0.04);
    paint(
      pin,
      mesh(
        [
          [0, -37],
          [2, -36],
          [6, -30],
          [13, -21],
          [18, -16],
          [23, -8],
          [24, 0],
          [23, 7],
          [20, 14],
          [15, 19],
          [9, 22],
          [4, 23.7],
          [0, 24],
        ],
        48,
        "ff4739",
        0.44,
        1,
        0.5,
      ),
    );
    paint(pose(pin, 0, 1, 9.6), ball(15, 15, 4.1, "fffae4", 0.18, 16));
    if (selected) {
      paint(pose(pin, -4.7, -1.2, 14, 0, 0, 0.76), box(5.1, 11, 4, 1.98, "197963", 0.24));
      paint(pose(pin, 3, 1.2, 14, 0, 0, -0.7), box(5.1, 17.5, 4, 1.98, "197963", 0.24));
    } else paint(pose(pin, 0, 1, 13.1), ball(7.9, 7.9, 2.8, "dc3929", 0.16, 13));
    flush();
    markers.set(key, target.buffer);
  }
  return markers.get(key);
}
const markers = new Map();

function fridgeScene(angle, door, shelves, shelfKeys, arrivals, arrival) {
  // Bake all rigid groups once, keeping just one moving hinge and two food rows.
  if (!fridgeScene.parts) {
    const shell = [],
      liner = [],
      outer = [],
      racks = [];
    const enamel = "76e6c9",
      jade = "287d73",
      pine = "15574e",
      gold = "ffbf58";
    const steel = "d8f3ea",
      cream = "fff6cf",
      coral = "ff6241",
      white = "fffdf0";
    const cache = new Map();
    function cached(fn, args) {
      const key = fn.name + ":" + args.join("/");
      if (!cache.has(key)) cache.set(key, fn(...args));
      return cache.get(key);
    }
    const add = (group, basis, object, ...p) => group.push([pose(basis, ...p), object]);
    const B = (g, q, x, y, z, w, h, d, r, c, s = 0.24, rz = 0) =>
      add(g, q, cached(box, [w, h, d, r, c, s]), x, y, z, 0, 0, rz);
    const E = (g, q, x, y, z, w, h, d, c, s = 0.25, rz = 0, n = 8) =>
      add(g, q, cached(ball, [w, h, d, c, s, n]), x, y, z, 0, 0, rz);
    const disk = (g, q, x, y, z, r, thick, c, s = 0.33) => {
      const a = Math.min(0.75, thick * 0.42);
      add(
        g,
        q,
        cached(mesh, [
          [
            [0, 0, 0.7],
            [r - a, 0, 0.74],
            [r, a],
            [r, thick - a],
            [r - a, thick],
            [0, thick],
          ],
          24,
          c,
          s,
        ]),
        x,
        y,
        z,
        PI / 2,
      );
    };
    // Continuous bent enamel surrounds the inset. Each ring is a rounded rectangle.
    function profile(g, rows, col, gloss) {
      const P = [],
        F = [],
        n = 28;
      rows.forEach(([w, h, r, y, z, nr, nz, v], j) => {
        for (let i = 0; i < n; i++) {
          const corner = Math.floor(i / 7),
            a = (corner + (i % 7) / 6) * PI * 0.5;
          const u = cos(a),
            b = sin(a);
          P.push(
            (corner === 0 || corner === 3 ? w - r : r - w) + r * u,
            y + (corner < 2 ? h - r : r - h) + r * b,
            z,
            nr * u,
            nr * b,
            nz,
            v,
          );
          if (j) {
            const l = (j - 1) * n + i,
              m = (j - 1) * n + ((i + 1) % n);
            F.push(l, m, m + n, l, m + n, l + n);
          }
        }
      });
      add(g, I, {
        P,
        F,
        color: col,
        gloss,
        V: new Float32Array((P.length / 7) * 6),
      });
    }
    // Rounded case, dark rubber feet, nickel base trim.
    B(shell, I, 0, 0, -25, 155.9, 229.9, 60, 16, "64c9b5", 0.33);
    profile(
      shell,
      [
        [78, 115, 16, 0, -11, 1, 0, 0.97],
        [78, 115, 16, 0, 19, 1, 0, 1],
        [77.7, 114.7, 15.7, 0, 27, 0.97, 0.24, 1],
        [76.4, 113.4, 14.4, 0, 31, 0.8, 0.6, 1],
        [74, 111, 12, 0, 33.5, 0.4, 0.92, 1],
        [71, 108, 10, 0, 34, 0, 1, 0.94],
        [69, 67, 9, -37, 34, 0, 1, 0.88],
        [67, 65, 8, -37, 33, -0.77, 0.64, 0.72],
      ],
      [108, 219, 196],
      0.33,
    );
    for (const x of [-57, 57])
      for (const z of [-33, 27]) {
        B(shell, I, x, -115, z, 19, 11, 17, 4, pine, 0.2);
        B(shell, I, x, -114, z, 20, 4, 18, 1.9, steel, 0.45);
      }
    B(shell, I, 0, -109, 31, 134, 4, 8, 1.8, jade);
    B(shell, I, 0, 74, 33, 145, 76, 7, 3, pine);
    B(shell, I, 0, 76, 48.5, 153, 75, 26, 12.9, enamel, 0.44);
    B(shell, I, 0, 35.8, 39, 145, 3.5, 11, 1.65, pine);
    // Retro brass winged star on a deep jade enamel badge.
    const badge = pose(I, 0, 82, 61.45);
    for (const s of [-1, 1])
      for (let i = 0; i < 3; i++) {
        const w = 21 - i * 4.7;
        B(shell, badge, s * (9 + w / 2), 4.8 - i * 4.1, 0.95, w, 2.4, 2.6, 1.17, gold, 0.52, 0.06 * s);
      }
    disk(shell, badge, 0, 0, -0.1, 13, 2.25, "b37237");
    disk(shell, badge, 0, 0, 1.6, 12.7, 1.8, gold, 0.51);
    disk(shell, badge, 0, 0, 3.1, 10.7, 1.5, pine);
    E(shell, badge, 0, 0, 4.8, 2.25, 9, 1.4, gold, 0.52, -0.16);
    E(shell, badge, 0, 0, 4.8, 7.5, 1.9, 1.45, gold, 0.52, -0.16);
    E(shell, badge, 0, 0, 5.9, 3, 3, 1.55, cream, 0.61);
    // Chrome bridge pulls with enamel insets and gold collars.
    function pull(group, q, L) {
      for (const s of [-1, 1]) {
        const x = s * (L * 0.5 - 5.5);
        E(group, q, x, 0, 0.27, 6.1, 5.5, 1.35, jade, 0.15);
        disk(group, q, x, 0, 0.55, 4.8, 3.3, gold, 0.57);
        B(group, q, x, 0, 6.6, 6.5, 6.8, 9, 3.1, steel, 0.62);
      }
      B(group, q, 0, 0, 10.3, L, 8.3, 7.8, 3.82, "9db7ae", 0.63);
      B(group, q, 0, 0.8, 11.6, L - 0.4, 6.85, 6.8, 3.34, "fff4d0", 0.68);
      B(group, q, 0, 0.6, 14.75, L - 12, 1.55, 1.35, 0.65, "cb8743", 0.41);
    }
    pull(shell, pose(I, -40, 53, 61.4), 44);
    for (const y of [-90, 18]) {
      B(shell, I, 75, y, 34, 5.3, 16, 7, 2.6, "88b3a1", 0.48);
      B(shell, I, 75, y, 35, 5.7, 3, 7.5, 1.4, gold, 0.6);
    }
    // Cold white liner, lit back panel, vents and two glass shelves.
    profile(
      liner,
      [
        [67, 65, 8, -37, 33, -0.72, 0.69, 0.85],
        [65.7, 63.7, 7, -37, 32, -0.87, 0.49, 0.96],
        [65, 63, 6, -37, 30, -1, 0, 1],
        [65, 63, 6, -37, 15, -1, 0, 0.75],
        [63.5, 61.5, 5, -37, 10, -0.7, 0.7, 0.78],
        [60, 58, 5, -37, 8, 0, 1, 0.87],
        [56, 54, 5, -37, 8, 0, 1, 1],
        [0, 0, 0, -37, 8, 0, 1, 1.04],
      ],
      [241, 307, 302],
      0.13,
    );
    B(liner, I, 0, 24.1, 20, 78, 3.2, 17, 1.55, white, 0.24);
    for (let i = -4; i <= 4; i++) B(liner, I, i * 6.2, 17.5, 8.6, 3.25, 4.8, 1.6, 0.78, "91b2ac", 0.06);
    for (const y of [-20.4, -62.9]) {
      B(liner, I, 0, y - 0.8, 21.3, 131, 4.5, 27, 2.2, "95d6d8", 0.3);
      B(liner, I, 0, y + 0.7, 22.5, 130, 2.7, 27, 1.3, "edffff", 0.42);
      B(liner, I, 0, y - 1, 35.9, 126, 1.45, 1.6, 0.69, "70b7b6", 0.31);
    }
    B(liner, I, 0, -82, 21, 127, 31.5, 25, 5.6, "9bd9d2", 0.16);
    B(liner, I, 0, -82, 31, 123, 26.4, 9.3, 4.6, "c7f4e9", 0.3);
    B(liner, I, 0, -76, 35, 40, 5.1, 2.75, 1.34, "599f99", 0.1);
    B(liner, I, 0, -74.6, 36, 41, 2.3, 3.9, 1.1, white, 0.33);
    for (let i = -2; i <= 2; i++) B(liner, I, i * 7, -90.6, 35.6, 3, 1.7, 1.2, 0.59, "8bc5bf", 0.14);
    // Lower door meshes use a common local basis at the gasket.
    B(outer, I, 0, 0, 0.1, 145, 141, 4.2, 2.09, "174f4b");
    B(outer, I, 0, 0, 12.6, 153, 147, 26, 12.95, enamel, 0.44);
    pull(outer, pose(I, -40, 58, 25.5), 44);
    // Pinned recipe card. The orange and leaves are raised resin reliefs.
    const card = pose(I, 23, 24, 25.6, 0, 0, -0.13);
    B(outer, card, 1, -1, 0.46, 41, 45, 1.28, 0.63, "4fbea3", 0.12);
    B(outer, card, 0, 0, 1.4, 41, 45, 1.7, 0.84, "fff6d0", 0.1);
    E(outer, card, -3, 5, 2.45, 7.7, 7.4, 1.7, "ff9431", 0.2);
    E(outer, card, 2, 12.2, 2.65, 4.5, 2, 1.34, "4ea34a", 0.2, 0.48);
    for (let i = 0; i < 3; i++)
      B(outer, card, i === 2 ? -4 : 0, -7 - i * 4.2, 2.43, i === 2 ? 18 : 26, 1.6, 0.72, 0.35, "ba9364", 0.1);
    disk(outer, card, 0, 21, 2.5, 4.8, 2.8, "bb412a");
    E(outer, card, 0, 21, 5, 4.75, 4.75, 2.5, coral, 0.44);
    // Fried-egg magnet with a tiny face.
    const sunny = pose(I, -26, 5, 25.2, 0, 0, 0.23);
    E(outer, sunny, 1, -1, 1.5, 14.7, 12, 2.75, white, 0.23);
    E(outer, sunny, -8, 1, 1.2, 8.8, 9.4, 2.8, white, 0.2);
    E(outer, sunny, 1, 4.9, 1.2, 8.7, 9.5, 2.5, white, 0.2);
    E(outer, sunny, 0, 1, 4, 8, 7.8, 4.1, "ffb224", 0.32);
    for (const s of [-1, 1]) E(outer, sunny, s * 3.5, 1.3, 7.55, 0.77, 1.16, 0.79, "52382b", 0.1);
    E(outer, sunny, 0, -1, 8, 1, 0.72, 0.6, "9f4523", 0.2);
    // A small carrot, with a profile taper and green tuft.
    const carrot = pose(I, 15, -37, 27.1, 0, 0, -0.63);
    add(
      outer,
      carrot,
      mesh(
        [
          [0, -15],
          [1.8, -13],
          [6.1, 4],
          [6.1, 8],
          [5, 10],
          [0, 11],
        ],
        20,
        "ff7627",
        0.34,
      ),
    );
    for (let i = -1; i <= 1; i++)
      E(outer, carrot, i * 3.7, 15, 0, 2.15, 6.5, 2.3, i ? "4d9d42" : "8cc737", 0.23, -i * 0.55);
    B(outer, carrot, -2.35, 4, 5.4, 5.4, 1.4, 1.3, 0.63, "ffbd73", 0.13);
    B(outer, carrot, 1.6, -2, 4.1, 4.6, 1.3, 1.2, 0.58, "ffbd73", 0.13);
    // Door liner faces the opposite direction. Its two rails retain the bottles.
    const inlay = pose(I, 0, 0, 1, 0, PI);
    B(racks, inlay, 0, 0, 3.5, 137, 134, 6, 2.9, "e5fcf2", 0.21);
    B(racks, inlay, 0, 0, 6, 125, 122, 3, 1.49, "aeddd4", 0.13);
    for (const y of [2, -58]) {
      B(racks, inlay, 0, y - 1, 18, 120, 5.4, 26, 2.66, "dffff1", 0.38);
      B(racks, inlay, 0, y + 4, 30, 120, 12, 4.4, 2.1, "87d4bf", 0.34);
      B(racks, inlay, 0, y + 10, 30, 120, 3.1, 4.9, 1.49, cream, 0.44);
      for (const s of [-1, 1]) B(racks, inlay, 58 * s, y + 4, 19, 4.6, 13, 23, 2.2, steel, 0.28);
    }
    function preserve(x, y, c, lid, tall, k) {
      const q = pose(inlay, x, y, 18, 0, 0, 0, k);
      const h = tall ? 46 : 30,
        r = tall ? 5.6 : 9.65;
      const path = tall
        ? [
            [0, 0, 0.6],
            [8, 0],
            [9.4, 2],
            [9.4, 27],
            [9.1, 30],
            [5, 35],
            [4.6, 38],
            [4.6, h],
            [0, h],
          ]
        : [
            [0, 0, 0.7],
            [8, 0],
            [10, 2],
            [10, 22],
            [8.6, 25],
            [8.6, h],
            [0, h],
          ];
      add(racks, q, mesh(path, 20, c, 0.4));
      add(
        racks,
        q,
        mesh(
          [
            [0, h - 4],
            [r, h - 4],
            [r, h],
            [r - 0.8, h + 0.7],
            [0, h + 0.7],
          ],
          20,
          lid,
          0.44,
        ),
      );
      add(
        racks,
        q,
        mesh(
          [
            [tall ? 9.65 : 10.25, 10],
            [tall ? 9.65 : 10.25, tall ? 25 : 21],
          ],
          20,
          cream,
          0.11,
        ),
      );
      E(racks, q, 0, tall ? 17.5 : 15.6, tall ? 9.65 : 10.25, 3.5, tall ? 4.7 : 3.5, 1.3, lid, 0.21);
    }
    preserve(-36, 3.5, "ed6b46", "c74436", false, 1.17);
    preserve(-2, 3.5, "fea22f", "efa02b", false, 1.02);
    preserve(32, 3.5, "90bc6c", "338961", false, 1.17);
    preserve(-40, -56.5, "e9fdff", "66aece", true, 1.1);
    preserve(-13, -56.5, "ffbc44", "ff7042", true, 0.94);
    preserve(16, -56.5, "496f3e", "d7a139", true, 1.15);
    preserve(42, -56.5, "e45f40", "d83621", true, 0.89);
    const contact = ball(13, 1, 9, "649d94", 0.02, 7);
    const cup = mesh(
      [
        [0, 0],
        [8, 0],
        [10, 2.8],
        [11, 6],
        [9.5, 6],
        [8, 3],
        [0, 3],
      ],
      24,
      "72b5b5",
      0.24,
    );
    fridgeScene.parts = { shell, liner, outer, racks, contact, cup };
  }
  const { shell, liner, outer, racks, contact, cup } = fridgeScene.parts;
  const f = clamp(door),
    yaw = 0.31 + angle - 0.12 * f,
    swing = 2.13 * f + 0.044 * sin(f * 4 * PI) * f ** 3;
  const tilt = 0.145 - 0.052 * f;
  const extraWidth = max(0, -151 * cos(yaw + swing) + 24 * sin(yaw + swing) - 13);
  const camera = pose(I, -extraWidth * 0.48, 54, 0, tilt);
  const M = pose(camera, 0, 0, 0, 0, yaw);
  active.lamp = pose(M, 0, 24, 22);
  active.handle = pose(M, -26, 55, 75);
  const hinge = pose(M, 76, -39, 36, 0, swing);
  const panel = pose(hinge, -76);
  function draw(basis, parts) {
    const a = new Array(12);
    for (const [m, o] of parts) {
      for (let j = 0; j < 12; j += 3)
        for (let i = 0; i < 3; i++)
          a[j + i] =
            basis[i] * m[j] +
            basis[3 + i] * m[j + 1] +
            basis[6 + i] * m[j + 2] +
            (j === 9 ? basis[9 + i] : 0);
      paint(a, o);
    }
  }
  draw(M, shell);
  if (f > 0.001) {
    draw(M, liner);

    shelves.forEach((items, row) => {
      const base = row ? -60.9 : -18.4;
      items.forEach((id, j) => {
        const x = (j - (items.length - 1) * 0.5) * 30.5;
        const entering = arrival < 1 && arrivals.includes(shelfKeys[row][j]);
        const progress = entering ? clamp((arrival - j * 0.045 - row * 0.06) / 0.8) : 1;
        const approach = 1 - ease(progress);
        if (progress === 0) return;
        const u = clamp((progress - 0.76) / 0.24);
        const bounce = 10.4 * u * (1 - u);
        paint(pose(M, x, base + 0.22, 21, 0, 0, 0, 1 - 0.7 * approach), contact);
        if (id === "egg") paint(pose(M, x, base, 21), cup);
        const a = j * 1.73 + 0.3 * row;
        const height = restingHeight[id] ?? 12.7;
        const scale = id === "egg" ? 0.53 : id === "mushroom" ? 0.54 : 0.49;
        ingredient(
          pose(
            M,
            x - 89 * approach,
            base + height + 35 * (1 - ease(progress / 0.76)) + 11 * sin(PI * progress) * approach + bounce,
            21 + 105 * approach,
            0.1 + 0.08 * cos(a) + approach * 0.45,
            0.12 * cos(a) - approach * 1.4,
            0.12 * sin(a) + approach * 0.6,
            scale * (1 + 0.48 * approach) * ease(progress * 4),
          ),
          id,
        );
      });
    });
  }
  draw(panel, outer);
  if (f > 0.35) draw(panel, racks);
}
const restingHeight = {
  egg: 16.8,
  mushroom: 11.2,
  rice: 10.2,
  noodles: 10.2,
  bread: 10.8,
  scallion: 14.1,
  tofu: 9,
  cheese: 9,
  carrot: 15,
  radish: 15,
  fish: 10,
  meat: 10,
  banana: 10.6,
};

// One instance per kind of food first, then visible extra pieces. Weight and
// volume-style quantities are one model, never hundreds of duplicates.
export function sceneStock(items) {
  const visible = items.filter(({ quantity }) => Number.isFinite(quantity) && quantity > 0);
  const foods = visible.map((item) => foodKind(item.name));
  const shelves = [[], []];
  const shelfKeys = [[], []];
  // Keep the closest expiry visible and reserve a place for the most recent addition.
  let indices = foods.slice(0, 8).map((_, i) => i);
  if (foods.length > 8) {
    const latest = visible.reduce(
      (best, item, i) => ((item.id ?? 0) > (visible[best].id ?? 0) ? i : best),
      0,
    );
    if (latest >= 8) indices[7] = latest;
  }
  function place(row, item) {
    shelves[row].push(item.id);
    shelfKeys[row].push(item.key);
  }
  let slots = 8;
  const remaining = indices.map((i) => {
    const n = visible[i].quantity;
    return {
      id: foods[i],
      key: visible[i].id,
      count: Number.isInteger(n) && n <= 4 ? n : 1,
    };
  });
  for (const [i, item] of remaining.entries()) {
    const row = i % 2;
    const take = min(item.count, 4 - shelves[row].length - Math.floor((remaining.length - i - 1) / 2));
    for (let j = 0; j < take; j++) place(row, item);
    slots -= take;
    item.count -= take;
  }
  for (const item of remaining) {
    for (let j = 0; j < item.count && slots; j++, slots--) place(shelves[0].length < 4 ? 0 : 1, item);
  }
  // Additional ingredients can be appended to the recipe. Keep the last
  // selection in view even if the pantry contains dozens of entries.
  const chosen = foods.length <= 6 ? foods : [...foods.slice(0, 5), foods.at(-1)];
  return { foods, chosen, shelves, shelfKeys };
}

function shadePass() {
  const {
    width: W,
    height: H,
    scale,
    depth,
    surface: { data: rgba },
  } = active;
  const small = Math.round(3 * scale),
    middle = Math.round(7 * scale),
    large = Math.round(16 * scale);
  const neighbors = [small, small * W, middle * W + middle, middle * W - middle, large, large * W];
  for (let y = large; y < H - large; y += 2)
    for (let x = large, p = W * y + x; x < W - large; x += 2, p += 2) {
      const z = depth[p];
      if (z < -9000) continue;
      let shade = 0;
      for (let i = 0; i < 6; i++) {
        const d = neighbors[i],
          a = depth[p + d] - z,
          b = depth[p - d] - z,
          r = i < 2 ? 4 : i < 4 ? 11 : 17;
        if (a > 0 && b > -r * 1.4 && a < 5 * r)
          shade += max(0, min(1, (a + min(b, 0)) / r - 0.04)) * (1 - (0.19 * a) / r);
        if (b > 0 && a > -r * 1.4 && b < 5 * r)
          shade += max(0, min(1, (b + min(a, 0)) / r - 0.04)) * (1 - (0.19 * b) / r);
      }
      // A foreground object above and to the left blocks the key light.
      // Fade out depth discontinuities to avoid silhouettes across empty air.
      const d = depth[p - middle * W - middle] - z;
      const contact = d > 7 && d < 48 ? min(1, (d - 7) * 0.21, (48 - d) * 0.05) : 0;
      if (shade > 0.03 || contact) {
        const l = 1 - min(0.33, shade * 0.05 + 0.089 * contact);
        for (let i = 0; i <= 1; i++)
          for (let j = 4 * (p + i * W), s = j + 8; j < s; j += 4) {
            rgba[j] *= l;
            rgba[j + 1] *= l;
            rgba[j + 2] *= 0.11 + 0.89 * l;
          }
      }
    }
}

const iconCache = new Map();
export function foodIcon(kind) {
  if (!iconCache.has(kind)) {
    const target = workspace(144, 144, 2, 72);
    begin(target);
    ingredient(
      pose(
        I,
        0,
        0,
        0,
        kind === "tomato" ? 0.38 : 0.21,
        0.25,
        kind === "egg" ? -0.32 : 0.26,
        kind === "mushroom" ? 1.2 : 1.02,
      ),
      kind,
    );
    flush();
    iconCache.set(kind, target.buffer);
  }
  return iconCache.get(kind);
}

function cookScene(t, spin, p, done, stock, title, incoming, pulse) {
  const boil = ease((p - 0.68) * 2.5);
  const cam = pose(I, 0, 0, 0, done ? 0.72 : 0.38);
  if (done) {
    const k = ease((p - 1.85) / 0.55);
    dish(
      pose(cam, 0, 35 + 13 * sin(PI * k), 0, 0, spin - (1 - k) * 0.86, 0, 0.77 + 0.37 * k),
      stock.foods,
      title,
    );
    return;
  }
  const toss = sin(clamp((p - 0.85) / 0.95) * PI);
  const M = pose(
    cam,
    0,
    1 + sin(34 * p) * boil * 1.65 + toss * (1 + cos(15 * p)) * 3,
    0,
    0,
    spin,
    sin(p * 27) * 0.036 * boil + toss * sin(15 * p) * 0.085,
  );
  pot(M, t, boil, p);
  const chosen = stock.chosen,
    n = chosen.length;
  const gap = n < 3 ? 118 : n === 3 ? 84 : 300 / (n - 1);
  const R = pose(cam, 0, 0, 0, 0, 0.28 * sin(spin));
  chosen.forEach((id, i) => {
    const wait = 0.07 + i * min(0.14, 0.54 / max(1, n - 1)),
      fall = clamp((p - wait) / 0.69);
    if (fall > 0.99) return;
    const a = sin(i * 2 + t * 1.72),
      x = (i - (n - 1) / 2) * gap;
    const y = 143 - min(1, abs(x) / ((gap * (n - 1)) / 2 || 1)) * 26 + a * 5;
    const z = (i % 2 ? -4 : 7) + 6 * sin(i + t);
    const progress = i === incoming && !p ? pulse : 1;
    const launch = 1 - ease(progress * 1.8);
    const settle = 4 * progress * (1 - progress) * sin(progress * 2 * PI);
    const size = (n === 6 ? 0.85 : 1) * (1 - 0.8 * pow(fall, 4)) * (1 - 0.55 * launch);
    ingredient(
      pose(
        R,
        x * (1 - fall * fall - 0.17 * launch),
        y * (1 - fall * fall) + 19 * sin(PI * fall) - launch * 48 + 10 * settle,
        z * (1 - fall),
        (id === "mushroom" ? -0.32 : 0.18) + 0.11 * a,
        spin + fall * 3 - launch * 1.4,
        0.36 * sin(2.1 * i + 0.6) + 0.12 * sin(t * 1.3 + i) + fall * 3.4,
        size,
      ),
      id,
    );
  });
  // Each chopped ingredient leaves the pot after its raw counterpart lands.
  // Short ballistic arcs and the shared depth buffer occlude pieces at the rim.
  if (p > 0.71 && n)
    for (let i = 0; i < 13; i++) {
      const index = i % n;
      const start = min(1.42, 0.71 + index * min(0.14, 0.54 / max(n - 1, 1)) + 0.081 * Math.floor(i / n));
      if (p < start) continue;
      // Land before the waiting loop so a slow recipe never leaves a piece in midair.
      const u = clamp((p - start) / min(1.82 - start, 0.47 + 0.092 * (i % 3)));
      if (u >= 1) continue;
      const arc = 4 * u * (1 - u);
      const a = i * 2.4 + u * 2.65 + spin;
      const r = 18 + 8 * (i % 4) + arc * 11;
      const cut = pose(
        M,
        r * sin(a),
        39 + (41 + 17 * (i % 4)) * arc,
        r * cos(a),
        u * PI * 1.56,
        a,
        u * 3.3,
        0.72 + 0.09 * (i % 4),
      );
      morsel(cut, chosen[index], i);
      paint(pose(cut, 19, 7, 12, 0, 0, 0, 0.72), foam);
    }
}

// Reuse the z-buffer and shaded colour frame across idle updates. A rotating
// stove repaints; a stationary fridge or store reuses its full shaded layer.
let layer;
export function renderFrame(
  canvas,
  {
    width,
    page,
    t,
    door,
    selected,
    angle,
    p,
    finished,
    entry,
    stock,
    title = "",
    arrivals = /** @type {number[]} */ ([]),
    arrival = 1,
    pulse = 1,
    incoming = -1,
  },
) {
  const height = Math.round((width * 308) / 400);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  if (!layer || layer.width !== width) layer = workspace(width, height, width / 400, (199 * width) / 400);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(width / 400, 0, 0, height / 308, 0, 0);
  ctx.clearRect(0, 0, 400, 308);
  const zoom = 0.89 + 0.11 * ease(entry);
  ctx.save();
  ctx.translate(200, 159);
  ctx.scale(zoom, zoom);
  ctx.translate(-200, -159);
  if (page === 2) {
    ctx.save();
    ctx.translate(200, 221);
    ctx.scale(1, 0.37);
    ctx.rotate(t * 0.97);
    for (let i = 0; i < 18; i++) {
      ctx.globalAlpha = 0.014 * (i + 1);
      ctx.fillStyle = "#46b477";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 181, (i - 18) * 0.051, (i - 17) * 0.051);
      ctx.fill();
    }
    ctx.rotate(-t * 0.97);
    for (let i = 0; i < 3; i++) {
      const a = i * 2.17 + 0.37;
      const x = 167 * cos(a),
        y = 167 * sin(a);
      const intensity = 1 - ((t * 0.97 - a + TAU) % TAU) / TAU;
      halo(ctx, x, y, 19, "#58bf5e", intensity ** 3, 2.7);
      ctx.globalAlpha = 0.45 + 0.55 * intensity ** 3;
      ctx.fillStyle = "#2b965b";
      ctx.beginPath();
      ctx.ellipse(x, y, 3.5, 9.4, 0, 0, TAU);
      ctx.fill();
    }
    for (let i = 0; i < 3; i++) {
      const a = (t * 0.39 + i / 3) % 1;
      ctx.globalAlpha = 0.78 * (1 - a);
      ctx.strokeStyle = "#409568";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, 113 + a * 96, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }
  for (let i = 0; i < 9; i++) {
    const x = 200 + (i % 2 ? 1 : -1) * (105 + ((i * 59 + 43) % 62)),
      y = 26 + ((i * 53 + 42) % 184) + 5 * sin(i + t);
    star(ctx, x, y, 3.2 + (i % 3) * 2, 0.6 + 0.36 * sin(t * 2.2 + i));
  }
  const cx = page === 1 ? 200 - 51 * ease(door) : 200;
  const cy = [268, 264, 242, finished ? 246 : 261][page];
  halo(ctx, cx + 18, cy, [148, 126, 188, 153][page], "#84411e", page === 2 ? 0.43 : 0.33, 0.22);
  halo(ctx, cx, cy, [115, 89, 138, finished ? 98 : 86][page], "#452115", 0.44, 0.17);
  if (page === 1) {
    halo(ctx, cx + 132, 258, 96, "#3b6654", 0.32 * ease(door), 0.2);
    for (const x of [-53, 56]) halo(ctx, cx + x, 266, 26, "#422915", 0.35, 0.19);
  }

  if (page === 0) {
    halo(ctx, 93, 267, 36, "#663719", 0.22, 0.23);
    halo(ctx, 316, 267, 39, "#663719", 0.23, 0.22);
  }
  const key =
    page === 1
      ? arrival < 1
        ? null
        : [page, angle, door, ...stock.shelves.map((row) => row.join(":"))].join("/")
      : page === 2 && (!selected || pulse === 1)
        ? [page, angle, selected].join("/")
        : page === 3 && finished && p >= 2.399
          ? [page, angle, dishStyle(title), ...stock.foods, title].join("/")
          : null;
  if (!key || layer.key !== key) {
    begin(layer);
    if (page !== 2) layer.shop = null;
    if (page === 0) homeScene(t, angle, entry);
    else if (page === 1)
      fridgeScene(angle * 0.67, ease(door), stock.shelves, stock.shelfKeys, arrivals, arrival);
    else if (page === 2) drawShop(angle, selected, pulse);
    else
      cookScene(
        t,
        finished ? angle : sin(t * 1.12) * 0.065 + angle,
        p,
        finished,
        stock,
        title,
        incoming,
        pulse,
      );
    shadePass();
    flush();
    layer.key = key;
  }
  ctx.drawImage(layer.buffer, 0, 0, 400, 308);
  if (page === 1) {
    const f = ease(door);
    const x = 200 + layer.lamp[9],
      y = 199 - layer.lamp[10];
    const surge = sin(PI * arrival);
    halo(ctx, x, y + 4, 64, "#c7ffff", f * (0.36 + 0.3 * surge), 0.42);
    halo(ctx, x, y, 46, "#f8fffc", f * 0.83, 0.105);
    // A short puff of cool air leaks out as the gasket opens.
    if (f > 0.2 && f < 1) {
      const u = (f - 0.2) / 0.8;
      for (let i = 0; i < 4; i++) {
        halo(
          ctx,
          x - 46 + 27 * i - 23 * u,
          y + 60 + 6 * i + 42 * u,
          21 + 23 * u,
          "#e0ffff",
          0.35 * sin(PI * u),
          0.47,
        );
      }
    }
    const polish = max(0, cos(1.65 * t)) ** 10;
    const handle = layer.handle;
    halo(ctx, 200 + handle[9], 199 - handle[10], 13, "#fff8ca", 0.89 * polish);
    star(ctx, 200 + handle[9], 199 - handle[10], 7.5 * polish, 0.96, "#fffbed");
    if (surge > 0.01) {
      for (let i = 0; i < 4; i++) {
        star(ctx, x - 47 + i * 31, y + 74 - 56 * arrival + 9 * sin(i * 2.4), 6 * surge, 0.95, "#fff8b4");
      }
    }
  }
  if (page === 2) {
    for (const lamp of layer.lamps) {
      const x = 200 + lamp[9],
        y = 199 - lamp[10];
      halo(ctx, x, y, selected ? 23 : 15, "#ffbb40", selected ? 0.52 : 0.25);
      halo(ctx, x, y, 8, "#fffddc", selected ? 0.96 : 0.61);
    }
    if (selected) {
      const crate = layer.crate;
      const flash = sin(PI * pulse);
      halo(ctx, 200 + crate[9], 199 - crate[10], 35, "#ffe478", 0.42 * flash, 0.7);
      for (let i = -1; i <= 1; i++)
        star(ctx, 200 + crate[9] + i * 17, 190 - crate[10] - 18 * pulse, 6 * flash, 0.95, "#fff2ad");
    }
    ctx.save();
    const pop = sin(pulse * PI) * sin(pulse * TAU);
    ctx.translate(200, 47 - 2.7 * sin(2.2 * t) - 9 * pop);
    if (pulse < 1) {
      ctx.save();
      ctx.strokeStyle = selected ? "#47a46a" : "#e79531";
      ctx.lineWidth = 2.4 * (1 - pulse) + 0.5;
      ctx.globalAlpha = 0.85 * (1 - pulse);
      ctx.beginPath();
      ctx.arc(0, 0, 26 + 33 * ease(pulse), 0, TAU);
      ctx.stroke();
      ctx.restore();
      for (let i = 0; i < 6; i++) {
        const a = (TAU * i) / 6 + pulse * 0.52;
        star(ctx, cos(a) * (27 + 24 * pulse), sin(a) * (27 + 22 * pulse), 5.7 * sin(pulse * PI), 1 - pulse);
      }
    }
    ctx.scale(1 + 0.21 * pop, 1 + 0.21 * pop);
    ctx.rotate(0.06 * cos(t));
    ctx.drawImage(drawMarker(selected), -36, -27.5, 72, 72);
    ctx.restore();
  }
  if (page === 0 || page === 3) {
    const n = page === 0 ? 3 : finished && ["light", "fruit"].includes(dishStyle(title)) ? 0 : 5;
    ctx.save();
    // Tapered plumes follow the rising hot air. Draw one continuous ribbon
    // per emission instead of overlapping round line caps at every sample.
    for (let i = 0; i < n; i++) {
      const a = t * 2.17 + i * 2.33;
      const x = 200 + (i - (n - 1) * 0.5) * (n === 3 ? 48 : 28);
      const y = (page === 0 ? 168 : finished ? 143 : 158) + sin(a) * 4;
      const h = (page === 0 ? 46 : 63) + 9 * sin(a * 0.62);
      const gradient = ctx.createLinearGradient(x, y, x, y - h);
      gradient.addColorStop(0, "#fffad700");
      gradient.addColorStop(0.36, "#fffce5");
      gradient.addColorStop(1, "#fffce500");
      ctx.fillStyle = gradient;
      ctx.globalAlpha = (finished ? 0.25 : 0.41) + 0.11 * sin(a);
      ctx.beginPath();
      for (let j = 0; j <= 36; j++) {
        const u = j < 18 ? j / 18 : 2 - j / 18;
        const r = sin(u * PI) * (2.3 + 6.4 * u);
        const drift = sin(a - u * 6.5) * (3 + 4 * u) + 5 * u;
        ctx.lineTo(x + drift + (j < 18 ? r : -r), y - h * u);
      }
      ctx.fill();
    }
    ctx.restore();
    if (page === 3) {
      if (!finished) halo(ctx, 200, 155, 77, "#ffc132", 0.25 + 0.33 * ease((p - 0.68) * 2.5), 0.42);
      for (let i = 0; i < 12; i++) {
        let f = (i * 0.617 + t * 0.28) % 1;
        star(
          ctx,
          200 + sin(i * 55.25 + f * 2) * (30 + 38 * f),
          (finished ? 136 : 148) - f * 92,
          (2 + (i % 4)) * (1 + ease(p - 0.8)),
          sin(PI * f) * 0.8,
        );
      }
      const flash = finished ? max(0, 1 - (p - 1.85) / 0.38) : 0;
      if (flash > 0) {
        halo(ctx, 200, 159, 218, "#fff8b3", flash);
        halo(ctx, 200, 159, 140, "#ffffe7", flash);
      }
    }
  }
  ctx.restore();
}
