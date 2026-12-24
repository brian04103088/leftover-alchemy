// Local app, fresh browser contexts. Only OPEN_OFFICIAL=1 lets the two
// public guide HTML documents load. No app launch or stock requests.
const { chromium, webkit } = require("playwright");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:" + (process.env.FRONTEND_PORT || 5173);
const out = process.env.CAPTURE_DIR || "test-results/official";
const online = process.env.OPEN_OFFICIAL === "1";
const family = "https://nevent.family.com.tw/map/";
const seven = "https://www.7-11.com.tw/event/lovefood/";
const expected = [
  family,
  "https://app3.family.com.tw/home/RedirectApp?awq=MjAyMTA2MzAy&type=map_module",
  seven,
  "https://apps.apple.com/tw/app/id1014238801",
  "https://play.google.com/store/apps/details?id=tw.net.pic.m.openpoint&hl=zh_TW",
];
fs.mkdirSync(out, { recursive: true });

async function validateLinks(locator, urls) {
  const links = await locator.evaluateAll((nodes) =>
    nodes.map((a) => ({
      href: a.href,
      target: a.target,
      safe: a.relList.contains("noopener") && a.relList.contains("noreferrer"),
      referrer: a.referrerPolicy,
      height: a.getBoundingClientRect().height,
    })),
  );
  assert.deepEqual(
    links.map((a) => a.href),
    urls,
  );
  assert(
    links.every(
      (a) =>
        a.target === "_blank" &&
        a.safe &&
        a.referrer === "no-referrer" &&
        a.height >= 44,
    ),
  );
}

async function test(browser, width) {
  const mobile = width < 800;
  const ctx = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 950 },
    locale: "zh-TW",
    timezoneId: "Asia/Taipei",
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: "block",
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  const panel = p.getByRole("region", { name: "到官方查庫存" });
  const btn = (name) => p.getByRole("button", { name, exact: true }).first();
  const activate = async (link) => {
    if (mobile) return link.tap();
    await link.focus();
    assert(await link.evaluate((a) => a === document.activeElement));
    await p.keyboard.press("Enter");
  };
  const problems = [],
    results = [],
    requests = [];
  p.on("pageerror", (err) => problems.push(err.message));
  let allowed;
  await ctx.route("**/*", async (route) => {
    const req = route.request(),
      url = req.url();
    if (url.startsWith(base + "/")) return route.continue();
    if (
      req.isNavigationRequest() &&
      url === allowed &&
      req.method() === "GET"
    ) {
      const headers = await req.allHeaders();
      requests.push({
        url,
        referer: headers.referer || "",
        origin: headers.origin || "",
      });
      if (online) return route.continue();
      return route.fulfill({
        contentType: "text/html",
        body: "<title>Local fixture</title>",
      });
    }
    // Never load embedded third-party frames from an official page.
    // Unexpected top-level navigations and app-originated requests still fail.
    let embedded = false;
    try {
      embedded = req.frame().page() !== p && !!req.frame().parentFrame();
    } catch {
      // A new tab may not have a frame yet.
    }
    if (!embedded && (req.isNavigationRequest() || expected.includes(url)))
      problems.push("Unexpected external request to " + new URL(url).hostname);
    return route.abort();
  });
  async function visible() {
    await panel.waitFor();
    assert.match(await panel.innerText(), /本站不顯示官方庫存/);
    await validateLinks(panel.locator("a"), expected);
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "page overflow",
    );
  }
  async function shot(name, focus) {
    if (focus)
      await focus.evaluate((e) =>
        e.scrollIntoView({ block: "center", behavior: "instant" }),
      );
    await p.waitForTimeout(420);
    await p.screenshot({ path: out + "/" + name + "-" + width + ".png" });
  }
  async function visit(href, content) {
    allowed = href;
    const link = panel.locator('a[href="' + href + '"]');
    const [tab, res] = await Promise.all([
      ctx.waitForEvent("page", { timeout: 20000 }),
      ctx.waitForEvent("response", {
        predicate: (r) => r.url() === href && r.request().isNavigationRequest(),
        timeout: 20000,
      }),
      activate(link),
    ]);
    await tab.waitForLoadState("domcontentloaded", { timeout: 20000 });
    assert.equal(tab.url(), href);
    assert.equal(res.status(), 200);
    assert.deepEqual(requests.at(-1), { url: href, referer: "", origin: "" });
    const pageData = await tab.evaluate(() => ({
      opener: window.opener === null,
      referrer: document.referrer,
      title: document.title,
    }));
    assert(pageData.opener && !pageData.referrer);
    if (online)
      assert(
        content.test(await tab.content()),
        "unexpected guide content at " + href,
      );
    results.push({
      href,
      title: pageData.title,
      http: online ? res.status() : null,
      noOpener: pageData.opener,
      noReferrer: true,
    });
    await tab.close();
    allowed = undefined;
    await p.bringToFront();
    console.log(width, results.at(-1));
  }
  try {
    await p.goto(base + "/#radar");
    await p.locator(".round.select").first().waitFor();
    assert.equal(await p.locator(".round.select").count(), 4);
    await p.getByText(/門市、價格與商品均為模擬資料/).waitFor();
    assert.equal(await p.locator(".store-lookup").count(), 0);
    await visible();
    assert.equal(requests.length, 0);
    await shot("radar");
    await shot("lookup", panel);
    await visit(family, /地圖趣|友善食光/);
    await visit(seven, /i珍食|i 珍食|愛珍食|珍食時光/i);
    assert.equal(requests.length, 2);
    await activate(btn("查看地圖"));
    await p.locator(".om-pin").first().waitFor();
    const resultsRegion = p.getByRole("region", { name: "附近查詢結果" });
    await shot("map");
    const mapState = await resultsRegion.evaluate((e) => ({
      focused: e === document.activeElement,
      top: e.getBoundingClientRect().top,
      bottom: e.querySelector(".offer-map").getBoundingClientRect().bottom,
    }));
    console.log(width, "map", mapState);
    assert(
      mapState.focused &&
        mapState.top >= 0 &&
        mapState.bottom < (mobile ? 760 : 950),
    );
    await activate(btn("收起地圖"));
    await btn("切換使用模式").click();
    await p.locator("dialog .row").filter({ hasText: "個人模式" }).click();
    await p.getByText("尚未取得位置", { exact: true }).waitFor();
    await visible();
    await shot("no-gps", panel);
    await btn("查淡江門市").click();
    const rows = p.locator(".directory .row");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 13);
    await p.waitForFunction(
      () =>
        document.activeElement?.className === "radar-results" &&
        document.activeElement.getBoundingClientRect().top < 100,
    );
    let count = 0;
    for (const row of await rows.all()) {
      const store = (await row.locator(".shop-check b").innerText()).trim();
      assert.match(store, /^(全家|7-ELEVEN) .+/);
      const isFamily = store.startsWith("全家 ");
      if (isFamily) count++;
      const anchor = row.locator(".store-lookup a");
      await validateLinks(anchor, [isFamily ? family : seven]);
      assert((await anchor.getAttribute("aria-label")).includes(store));
    }
    assert.equal(count, 6);
    await visible();
    const search = p.locator(".finder input");
    for (const [word, to] of [
      ["北淡", family],
      ["淡大門市", seven],
    ]) {
      await search.fill(word);
      await p.waitForFunction(
        () => document.querySelectorAll(".om-pin").length === 1,
      );
      assert.equal(await rows.count(), 1);
      await validateLinks(rows.locator(".store-lookup a"), [to]);
      await activate(rows.locator(".shop-check summary"));
      await rows.locator(".shop-check[open] a").first().waitFor();
      assert(
        (await rows.locator(".store-guide span").innerText()).includes(word),
      );
      await visible();
      await shot(to === family ? "family" : "seven", rows);
    }
    await search.fill("缺少的門市");
    await btn("清除搜尋條件").waitFor();
    await visible();
    await btn("清除搜尋條件").click();
    assert.equal(await rows.count(), 13);
    await btn("附近即期品").click();
    await p.getByText("尚未設定即期品來源").waitFor();
    assert.equal(await p.locator(".round.select").count(), 0);
    await visible();
    await shot("empty", panel);
    assert.deepEqual(problems, []);
    assert.equal(requests.length, 2);
    return {
      width,
      interaction: mobile ? "tap" : "Enter",
      guides: results,
      stores: { family: count, seven: 13 - count },
      demoOffers: 4,
      personalOffers: 0,
      states: ["demo", "noGPS", "campus", "noSearchResults", "emptyFeed"],
    };
  } finally {
    await ctx.close();
  }
}

(async () => {
  const engine = process.env.WEBKIT === "1" ? "webkit" : "chrome";
  const b =
    engine === "webkit"
      ? await webkit.launch()
      : await chromium.launch({ channel: "chrome" });
  try {
    const report = { engine, version: b.version(), online, runs: [] };
    for (const w of (process.env.WIDTHS || "1380,390").split(",").map(Number)) {
      const run = await test(b, w);
      report.runs.push(run);
      console.log("PASS", w, run.stores, run.states);
    }
    fs.writeFileSync(
      out + "/report.json",
      JSON.stringify(report, null, 2) + "\n",
    );
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
