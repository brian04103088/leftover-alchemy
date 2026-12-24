// Local, bounded vocabulary. Match product names before their component words
// (e.g. 雞蛋豆腐 and 雞蛋, 花椰菜 and 青菜). No inventory text becomes markup.
const vocabulary = [
  ["tofu", /豆腐|豆干|豆乾|tofu/],
  ["bread", /麵包|吐司|餐包|三明治|可頌|bagel|bread|toast/],
  ["milk", /牛奶|鮮奶|優酪乳|優格|豆漿|飲料|果汁|milk|yogurt/],
  ["cheese", /起司|乳酪|芝士|cheese/],
  ["rice", /飯糰|便當|米飯|飯|白米|糙米|生米|燕麥|rice/],
  ["noodles", /麵|拉面|米粉|冬粉|意粉|spaghetti|pasta|noodle/],
  ["chicken", /雞胸|雞腿|雞排|雞柳|雞肉|雞翅|chicken/],
  ["meat", /牛肉|牛排|牛腱|豬肉|豬排|里肌|五花|火腿|培根|絞肉|肉片|肉絲|beef|pork|bacon/],
  ["shrimp", /蝦|shrimp|prawn/],
  ["fish", /魚|鮭|鯖|鱈|鮪|fish|salmon|tuna/],
  ["onion", /洋蔥|onion/],
  ["garlic", /大蒜|蒜頭|蒜瓣|garlic/],
  ["corn", /玉米|corn/],
  ["carrot", /胡蘿蔔|紅蘿蔔|紅蘿葡|carrot/],
  ["radish", /白蘿蔔|蘿蔔|radish|daikon/],
  ["mushroom", /菇|蕈|mushroom/],
  ["tomato", /番茄|蕃茄|聖女果|tomato/],
  ["eggplant", /茄子|eggplant|aubergine/],
  ["egg", /蛋|egg/],
  ["sweet", /地瓜(?!葉)|番薯|蕃薯|紅薯|甘薯|sweet potato/],
  ["potato", /馬鈴薯|洋芋|土豆|potato/],
  ["broccoli", /花椰菜|西蘭花|青花菜|綠花椰|broccoli/],
  ["edamame", /毛豆|豌豆|青豆|edamame/],
  ["cabbage", /高麗菜|包心菜|甘藍|結球|萵苣|cabbage|lettuce/],
  ["scallion", /蔥|韭菜|蘆筍|scallion|leek/],
  ["greens", /青菜|菠菜|白菜|空心菜|地瓜葉|青江|油菜|莧菜|九層塔|香菜|小松菜|茼蒿|菜心|spinach|bok choy/],
  ["cucumber", /小黃瓜|胡瓜|櫛瓜|大黃瓜|青瓜|cucumber|zucchini/],
  ["pepper", /甜椒|彩椒|辣椒|紅椒|pepper/],
  ["greenPepper", /青椒/],
  ["pumpkin", /南瓜|pumpkin/],
  ["apple", /蘋果|apple/],
  ["orange", /柳橙|橘|柑|香吉士|orange/],
  ["lemon", /檸檬|lemon/],
  ["banana", /香蕉|banana/],
  ["grape", /葡萄|grape/],
  ["berry", /草莓|strawberr/],
  ["ginger", /生薑|薑|ginger/],
];

// The second colour describes the cut surface of the cooked food.
const palette = {
  tomato: ["f64123", "ff8452"],
  egg: ["ffb51e", "ffe373"],
  mushroom: ["aa5c32", "ffebc8"],
  carrot: ["ff7d14", "ffc537"],
  radish: ["fff8d1", "f7f4cc"],
  cucumber: ["45954b", "cbdf82"],
  potato: ["e6a454", "ffde85"],
  sweet: ["993d53", "ffab22"],
  cabbage: ["87c23f", "d0e980"],
  greens: ["4da84f", "c9e476"],
  broccoli: ["378a43", "7ec94c"],
  edamame: ["5c9b2c", "b5d852"],
  scallion: ["78b73b", "d6ea96"],
  onion: ["c16589", "ffd6da"],
  garlic: ["efd19a", "fff7da"],
  chicken: ["d88f43", "fff1c4"],
  meat: ["a54f2c", "ea9661"],
  fish: ["f1825c", "ffcc91"],
  shrimp: ["ff865f", "ffcbaf"],
  corn: ["ffc62b", "ffe676"],
  rice: ["f4daae", "fffbea"],
  noodles: ["ffb830", "ffe5a9"],
  eggplant: ["703c86", "ffdc86"],
  tofu: ["fbdfaa", "fff5cf"],
  bread: ["cf732c", "ffdda0"],
  milk: ["ececd8", "fffbea"],
  cheese: ["ffae13", "ffdc64"],
  pumpkin: ["ef7622", "ffc041"],
  pepper: ["ed3920", "ff7943"],
  greenPepper: ["2d8741", "85cb45"],
  apple: ["d92c23", "ffeeb6"],
  orange: ["fb8316", "ffb322"],
  lemon: ["f6bf19", "ffed8a"],
  banana: ["ffc427", "ffea92"],
  grape: ["803485", "b682b6"],
  berry: ["eb242e", "ff9681"],
  ginger: ["da9951", "ffe0a0"],
  jar0: ["f2835e", "fac993"],
  jar1: ["79b64c", "b7df7b"],
  jar2: ["e19737", "ffd981"],
  jar3: ["aa6694", "e59cbf"],
  jar4: ["599ebe", "a6dacf"],
};
export function foodKind(name) {
  const s = String(name ?? "")
    .trim()
    .toLowerCase();
  for (const [key, pattern] of vocabulary) if (pattern.test(s)) return key;
  // Give unfamiliar foods a consistent, neutral pantry jar instead of guessing.
  let hash = 0;
  for (const ch of s) hash = (31 * hash + ch.codePointAt(0)) >>> 0;
  return "jar" + (hash % 5);
}

export function foodModels({ pose, paint, ball, box, mesh, ring, mushroom, tomato, egg }) {
  const { cos, sin, PI } = Math;
  const cache = new Map();
  const cream = "fff2c8",
    leaf = "66b240",
    dark = "4d9235";
  // Assemble each model once. Components store their pose relative to a
  // 60-unit specimen, shared by shelf, floating ingredient and thumbnail.
  function build(id) {
    const pieces = [];
    const put = (model, ...position) => pieces.push([model, position]);
    const B = (x, y, z, w, h, d, r, c, a = 0) => put(box(w, h, d, r, c, 0.21), x, y, z, 0, 0, a);
    const S = (x, y, z, w, h, d, c, a = 0, n = 9) => put(ball(w, h, d, c, 0.2, n), x, y, z, 0, 0, a);
    const [skin, cut] = palette[id];
    switch (id) {
      case "ginger":
        S(0, -5, 0, 26, 11, 12, skin, 0.16);
        for (let i of [-1, 1]) {
          S(i * 11, 4, 0, 9, 18, 10, skin, -0.33 * i);
          S(i * 15, 18, 0, 7, 3, 8, cut, -0.3 * i);
          for (let j = 0; j < 3; j++) S(i * 12, 5 * j, 9, 5, 0.8, 1, "a96335", -0.33 * i);
        }
        break;
      case "berry":
        put(ball(21, 25, 21, skin, 0.32, 17, -0.42));
        for (let i = 0; i < 35; i++) {
          const h = 1.45 * (i / 34 - 0.5),
            a = 2.4 * i,
            r = 21 * Math.sqrt(1 - h * h) * (1 + 0.42 * h);
          S(r * sin(a), h * 25, r * cos(a), 1.1, 1.8, 1.1, "ffe89b", 0, 5);
        }
        for (let i = 0; i < 5; i++)
          put(ball(4, 2.5, 11, leaf, 0.18, 7), 10 * sin(i * 1.257), 23, 10 * cos(i * 1.257), 0.38, i * 1.257);
        S(0, 26, 0, 2.3, 6, 2.3, dark, -0.3);
        break;
      case "grape":
        S(3, 22, 0, 2, 9, 2, "7d4e29", -0.4);
        S(-8, 21, 2, 12, 6, 6, leaf, -0.36);
        for (let i = 0; i < 16; i++) {
          const r = 3.6 + Math.sqrt(i) * 3;
          S(r * sin(i * 2.4), i * 2.45 - 23, r * cos(i * 2.4), 9, 10, 9, i % 3 ? skin : "a952a1");
        }
        break;
      case "carrot":
      case "radish":
        put(
          mesh(
            [
              [0, -31],
              [3, -30],
              [8, -19],
              [13, 3],
              [13, 13],
              [10, 17],
              [0, 18],
            ],
            32,
            skin,
            0.24,
          ),
        );
        for (let i = -1; i <= 1; i++) S(i * 6, 22, 0, 4, 10, 4, i ? leaf : dark, -i * 0.63);
        for (let i = 0; i < 3; i++)
          S(
            i % 2 ? 5 : -4,
            8 - i * 9,
            12.3 - i * 0.94,
            4.8,
            1.1,
            1.3,
            id === "carrot" ? "db5926" : "edcb9a",
            0.19,
          );
        break;
      case "onion":
      case "garlic":
        for (let i = 0; i < 7; i++) {
          const a = (i * PI * 2) / 7;
          S(11 * cos(a), -4, 11 * sin(a), 11, 19, 11, i % 2 ? skin : cut);
        }
        put(
          mesh(
            [
              [0, -22],
              [17, -18],
              [18, 2],
              [14, 12],
              [6, 18],
              [4, 26],
              [0, 26],
            ],
            28,
            skin,
            0.26,
          ),
        );
        S(0, -22, 0, 8, 2, 8, "b6834d");
        break;
      case "cucumber":
      case "eggplant":
        put(ball(13, 28, 13, skin, 0.32, 16, id === "cucumber" ? 0.06 : 0.36));
        S(0, 26, 0, 2.8, 5, 2.8, dark, 0.31);
        if (id === "eggplant") S(0, 20, 0, 10, 5, 10, leaf);
        else for (let i = -1; i <= 1; i++) S(i * 5, 0, 11 - Math.abs(i), 0.9, 21, 1.8, "86b554");
        break;
      case "potato":
      case "sweet":
      case "lemon":
        S(0, 0, 0, 20, 26, 20, skin, 0.37, 15);
        if (id !== "lemon")
          for (let i = 0; i < 6; i++) {
            const a = i * 2.4;
            S(13 * cos(a), 15 * sin(a), 15.8, 1.5, 1.1, 1.5, id === "potato" ? "b37944" : "7a3346");
          }
        else for (let k of [-1, 1]) S(9 * k, -23 * k, 0, 4, 5, 4, skin, 0.37);
        break;
      case "cabbage":
      case "greens":
        S(0, 0, 0, 22, 24, 19, cut, 0, 13);
        for (let k of [-1, 1]) {
          S(13 * k, -2, 3, 12, 23, 17, skin, -0.49 * k);
          S(10 * k, -6, 12, 12, 19, 10, k === 1 ? "99cc45" : "7cb739", -0.45 * k);
          S(7 * k, -10, 21, 1.6, 13, 1.5, cut, -0.5 * k);
        }
        S(0, -22, 2, 8, 5, 9, cream);
        break;
      case "edamame":
        for (let i = -1; i <= 1; i++) {
          S(i * 10, 4 * i * i - 4, 0, 14.3, 11, 8, skin, i * 0.55);
          S(i * 12, 4 * i * i - 2, 4.3, 8.8, 8.9, 7.5, cut, i * 0.5);
        }
        S(21, 9, 0, 2.5, 8, 3, dark, -0.45);
        break;
      case "broccoli":
        S(0, -10, 0, 7, 16, 7, cut);
        for (let i = 0; i < 6; i++) {
          const a = (i * PI) / 3;
          S(9 * cos(a), -8, 6 * sin(a), 3.8, 12, 3.8, cut, -0.9 * cos(a));
          S(14 * cos(a), 6, 12 * sin(a), 11, 11, 11, i % 2 ? skin : "56a844");
        }
        S(0, 15, 1, 15, 13, 16, "72b43e");
        break;
      case "scallion":
        for (let i = -1; i <= 1; i++) {
          S(i * 5.7, -12, i === 0 ? 4 : 0, 4, 16, 4, cream, -i * 0.14);
          S(i * 10.5, 10, i === 0 ? 4 : 0, 4, 19, 4, i ? leaf : dark, -i * 0.21);
        }
        B(0, -7, 0, 24, 7, 15, 3, "ef5340");
        break;
      case "corn":
        S(0, 1, 0, 14, 24, 14, skin);
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 2; j++) S(i * 7, j * 8, 12.7 - i * i * 2.4 - j * j, 4.2, 4.1, 4.6, cut);
        for (let k of [-1, 1]) S(k * 11, -12, 5, 7, 18, 11, k === 1 ? leaf : dark, -k * 0.73);
        break;
      case "pepper":
      case "greenPepper":
      case "pumpkin":
        for (let i = 0; i < 6; i++) {
          const a = (i * PI) / 3;
          S(12 * cos(a), -3, 12 * sin(a), 12, id === "pumpkin" ? 17 : 21, 12, skin, -0.09 * cos(a));
        }
        S(0, 16, 0, 7, 4, 7, dark);
        S(1, 22, 0, 3, 7, 3, leaf, -0.26);
        break;
      case "apple":
      case "orange":
        for (let i of [-1, 1]) S(i * 6, 0, 0, 18, 22, 22, skin, -0.12 * i, 14);
        S(0, 22, 0, 1.9, 7, 2, "95522b", -0.19);
        S(9, 26, 1, 11, 5, 4, leaf, 0.35);
        break;
      case "banana":
        for (let i = 0; i < 9; i++) {
          const a = (1.15 * (i - 4)) / 4;
          S(27 * sin(a), 15 - 27 * cos(a), 0, 9 - i * 0.32, 9 - i * 0.28, 9 - i * 0.27, skin, a);
        }
        S(-26, 8, 0, 3, 8, 3, dark, 0.23);
        S(26, 6, 0, 2.8, 2.8, 2.8, "77442c");
        break;
      case "chicken":
        B(-13, -12, 0, 9, 25, 10, 4.3, cream, -0.79);
        S(-24, -18, 0, 5, 5, 6, cream);
        S(-17, -24, 0, 5, 5, 6, cream);
        put(ball(18, 23, 18, skin, 0.28, 15, -0.22), 5, 6, 0, 0, 0, -0.76);
        for (let j = -1; j <= 1; j++) S(5 + j * 6, 6 + j * 5, 17 - j * j, 1.25, 9, 1.2, "a55224", 0.79);
        break;
      case "meat":
      case "fish":
        S(0, 0, 0, 29, 19, 15, id === "fish" ? "708882" : cream, 0.28, 15);
        S(0, 0, 5, 26, 16, 13, id === "fish" ? skin : "dc5242", 0.28, 15);
        for (let i = -1; i <= 1; i++)
          S(11 * i, 3 * i, 16 - 1.5 * i * i, 1.3, 13, 2, id === "fish" ? cut : "fac2a6", 0.28);
        break;
      case "shrimp":
        for (let i = 0; i <= 6; i++) {
          const a = (i - 3) * 0.62;
          S(-15 * cos(a), 15 * sin(a), 0, 9 - i * 0.66, 11 - i * 0.56, 10 - i * 0.64, i % 2 ? cut : skin, -a);
        }
        for (let i of [-1, 1]) S(14, 14 + i * 4, 0, 10, 4, 4, skin, i * 0.49);
        break;
      case "rice":
      case "noodles":
        put(
          mesh(
            [
              [0, -20],
              [12, -20],
              [12, -17],
              [22, -12],
              [27, -4],
              [28, 5],
              [0, 5],
            ],
            32,
            "4fa599",
            0.29,
          ),
        );
        put(ring(26, 2, cream, 0.2, 28), 0, 4);
        S(0, 6, 0, 25, 12, 25, cut);
        if (id === "rice") {
          for (let i = 0; i < 18; i++) {
            const r = 4.6 * Math.sqrt(i);
            S(r * sin(i * 2.4), 17 - r * r * 0.022, r * cos(i * 2.4), 2, 2, 4.5, i % 3 ? cut : cream);
          }
        } else {
          for (let i = 0; i < 4; i++)
            put(ring(22 - i * 3, 2.5, skin, 0.25, 24), 0, 6 + 3 * i, 0, 0.08 * sin(i), 0, 0.13 * cos(i));
          for (let i of [-1, 1]) S(15 + i * 2, 13, 0, 1.6, 20, 1.7, "9c4c2c", -0.52 + i * 0.08);
        }
        break;
      case "cheese":
      case "tofu":
        B(0, 0, 0, 46, 35, 39, 5, cut);
        if (id === "cheese")
          for (let i = -1; i <= 1; i++) S(i * 12, 7 * (i ? 1 : -1), 19.2, 5, 5, 1.3, "e89517");
        else for (let i = -1; i <= 1; i++) S(i * 6, 17, i * 5, 4, 1.8, 2, leaf, 0.2);
        break;
      case "bread":
        B(0, -3, 0, 44, 36, 27, 6, skin);
        B(0, -3, 8, 37, 30, 16, 6, cut);
        B(0, 12, 0, 53, 21, 27, 10, skin);
        B(0, 12, 8, 46, 15, 16, 7, cut);
        break;
      case "milk":
        put(
          mesh(
            [
              [0, -26],
              [13, -26],
              [15, -24],
              [15, 9],
              [13, 13],
              [9, 17],
              [8, 23],
              [0, 23],
            ],
            28,
            "fffbed",
            0.4,
          ),
        );
        put(
          mesh(
            [
              [0, 22],
              [10, 22],
              [10, 28],
              [8, 29],
              [0, 29],
            ],
            28,
            "509ec9",
            0.41,
          ),
        );
        put(
          mesh(
            [
              [15.2, -17],
              [15.2, 5],
            ],
            28,
            "74c9e7",
            0.17,
          ),
        );
        S(0, -5, 15, 6, 7, 1, cream);
        break;
      default:
        B(0, -4, 0, 43, 40, 35, 8, cut);
        B(0, 17, 0, 44, 9, 36, 4, skin);
        B(0, -4, 17, 28, 23, 3, 1.4, cream);
        for (const i of [-1, 1]) S(4 * i, -3, 19, 3.5, 7, 1.1, i === 1 ? dark : leaf, -0.77 * i);
    }
    return pieces;
  }
  function model(M, id) {
    if (id === "egg") return paint(M, egg);
    if (id === "mushroom") return mushroom(M);
    if (id === "tomato") return tomato(M);
    if (!cache.has(id)) cache.set(id, build(id));
    for (const [part, position] of cache.get(id)) paint(pose(M, ...position), part);
  }
  const cuts = new Map();
  // Prepare fruit and vegetable cross-sections in local space once, then
  // reuse them for both the cooking arc and the plated result.
  function sliced(id) {
    const [skin, cut] = palette[id];
    const parts = [];
    const put = (model, ...position) => parts.push([model, position]);
    if (id === "apple" || id === "orange" || id === "lemon") {
      const flesh = id === "apple" ? cut : id === "lemon" ? "ffe359" : "ffab20";
      put(ball(19, 7.6, 10, skin, 0.27, 9));
      put(ball(18.3, 5.3, 9.6, "fff2c6", 0.16, 8), 0, 3, 0.5);
      put(ball(17.6, 4.9, 9, flesh, 0.19, 8), 0, 4.1, 1);
      if (id !== "apple") {
        const pith = ball(0.68, 0.94, 7.4, "ffe598", 0.11, 5);
        for (let i = -1; i <= 1; i++) put(pith, i * 8, 8 - 0.8 * i * i, 1, 0, 0.29 * i, -0.2 * i);
      }
    } else if (id === "banana" || id === "cucumber" || id === "carrot" || id === "radish") {
      const banana = id === "banana";
      put(
        mesh(
          [
            [0, -5],
            [10, -5],
            [12, -4],
            [12, 3.5],
            [11, 4.7],
            [0, 4.7],
          ],
          18,
          banana ? "edd17d" : skin,
          0.15,
        ),
      );
      put(ball(10.1, 1.3, 10.1, cut, 0.15, 7), 0, 4.2);
      const pip = ball(1.05, 0.65, 2.1, banana ? "bc8038" : id === "cucumber" ? "fff1bd" : skin, 0.1, 5);
      for (let i = 0; i < 3; i++) {
        const a = (i * PI * 2) / 3;
        put(pip, sin(a) * 3.1, 5.4, cos(a) * 3.1, 0, a);
      }
    } else if (id === "grape" || id === "edamame") {
      const bean = id === "edamame";
      put(ball(12, bean ? 6 : 10, bean ? 8 : 11, bean ? cut : skin, 0.34, 10));
      put(ball(3, 1.1, 1.4, bean ? "82ae31" : "bb78ad", 0.14, 5), -1, bean ? 5.3 : 9.3, 1, 0, 0.2);
    } else if (id === "greens" || id === "cabbage") {
      put(ball(8, 3, 16, skin, 0.19, 8), -5, 0, 0, 0.1, 0.39, 0.45);
      put(ball(9, 4.8, 15, skin, 0.18, 8), 5, 1, 0, 0.11, -0.34, -0.4);
      put(ball(3.2, 2.6, 15, cut, 0.16, 7), 0, 3, 4, 0.19);
      const vein = ball(1.1, 1.2, 6.5, cut, 0.16, 5);
      for (let i of [-1, 1]) put(vein, i * 6, 5.5, -1, 0.19, -i * 0.87);
    }
    return parts;
  }
  const slices = new Map();
  function cooked(M, id) {
    if (id === "mushroom") return mushroom(pose(M, 0, 2, 0, 0.1, 0, 1.25, 0.53));
    if (id === "scallion") {
      if (!cuts.has(id))
        cuts.set(id, [ring(5, 1.95, "4a9b28", 0.22, 14), ring(4.7, 1.5, "a3d940", 0.22, 14)]);
      const [top, cut] = cuts.get(id);
      paint(M, top);
      paint(pose(M, 0, 2, 0), cut);
      return;
    }
    if (["tofu", "meat", "chicken", "fish", "cheese"].includes(id)) {
      const [skin, cut] = palette[id];
      const grill = id !== "tofu" && id !== "cheese";
      paint(M, box(27, grill ? 13 : 20, 22, 3.1, grill ? skin : cut, 0.19));
      if (grill)
        for (let i = -1; i <= 1; i++) paint(pose(M, 6 * i, 6.5, 0, 0, 0.25), box(2, 1.2, 15, 0.6, "853e1e"));
      return;
    }
    if (id === "berry" || id === "broccoli" || id === "shrimp") {
      model(pose(M, 0, 1, 0, id === "shrimp" ? 1.05 : 0.6, 0, 0.4, 0.58), id);
      return;
    }
    if (!slices.has(id)) slices.set(id, sliced(id));
    const parts = slices.get(id);
    if (parts.length) {
      for (const [part, position] of parts) paint(pose(M, ...position), part);
      return;
    }
    if (!cuts.has(id)) {
      const [skin, cut] = palette[id];
      const outside = ball(16, 10, 12, skin, 0.23, 9);
      const inside = ball(13, 7, 9, cut, 0.19, 9);
      cuts.set(id, [outside, inside]);
    }
    const [outside, inside] = cuts.get(id);
    paint(M, outside);
    paint(pose(M, 1, 5, 3, 0, 0.05, 0.21), inside);
  }
  return { model, cooked };
}
