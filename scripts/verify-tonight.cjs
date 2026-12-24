// Run only against loopback. New cookies and synthetic observations for each width.
const assert = require("node:assert/strict");
const { chromium, webkit } = require("playwright");
const fs = require("node:fs");
const out = process.env.CAPTURE_DIR || "test-results/tonight";
const base = "http://127.0.0.1:" + (process.env.FRONTEND_PORT || 5173);
const stamp = (offset = 0) =>
  new Date(Date.now() + 8 * 36e5 + offset).toISOString();
const report = [];
fs.mkdirSync(out, { recursive: true });

async function run(b, width, preview) {
  const mobile = width <= 500;
  const ctx = await b.newContext({
    viewport: { width, height: mobile ? 844 : 950 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: "zh-TW",
    timezoneId: "Asia/Taipei",
  });
  const p = await ctx.newPage(),
    calls = [],
    unexpected = [],
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(16000);
  await ctx.route("**/*", (r) => {
    const q = r.request(),
      u = new URL(q.url());
    if (u.origin !== base) {
      if (preview || u.hostname !== "tile.openstreetmap.org")
        unexpected.push(u.hostname);
      return r.abort();
    }
    if (u.pathname.startsWith("/api/")) {
      calls.push({
        path: u.pathname,
        method: q.method(),
        data: q.postDataJSON(),
        search: u.search,
      });
      if (preview) return r.abort();
    }
    return r.continue();
  });
  const button = (name) => p.getByRole("button", { name, exact: true }).first();
  const link = (name) => p.getByRole("link", { name, exact: true }).first();
  async function use(el) {
    if (typeof el === "string") el = button(el);
    if (mobile) return el.tap();
    await el.focus();
    assert(await el.evaluate((e) => document.activeElement === e));
    await p.keyboard.press("Enter");
  }
  async function capture(name, el) {
    if (el)
      await el.evaluate((e) =>
        e.scrollIntoView({ block: "center", behavior: "instant" }),
      );
    await p.locator(".toast").waitFor({ state: "hidden" });
    await p.waitForTimeout(450);
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "overflow " + name,
    );
    await p.screenshot({ path: out + "/" + name + "-" + width + ".png" });
  }
  const priority = async (name) => {
    await p.getByTestId("priority").filter({ hasText: name }).waitFor();
    assert((await p.getByTestId("priority").innerText()).startsWith(name));
  };
  const count = (path) =>
    calls.filter((c) => c.path === "/api/" + path && c.method === "POST")
      .length;
  const actual = (name) =>
    p
      .locator(".usage-line")
      .filter({ hasText: name })
      .locator("input[name=used]");
  const getItems = async () =>
    await (
      await ctx.request.get(base + "/api/items", {
        headers: { "X-Pantry-Mode": "demo" },
      })
    ).json();
  const result = {
    width,
    mode: preview ? "preview" : "workflow",
    input: mobile ? "tap" : "keyboard",
  };
  try {
    await p.goto(base + (preview ? "/#preview" : "/"));
    if (preview) {
      await priority("豆腐");
      await capture("preview");
      await use("4 天後");
      await priority("番茄");
      await use("未設定");
      await priority("番茄");
      await p.getByText(/未設期限 1/).waitFor();
      await use("已過期");
      await priority("番茄");
      await p.getByText(/已過期 1/).waitFor();
      await use("今天");
      await priority("豆腐");
      await use("黃豆");
      await priority("番茄");
      await use("黃豆");
      await priority("豆腐");
      await capture("priority", p.locator(".tonight"));
      await use("下一步，看附近");
      await p.locator(".preview-radar").waitFor();
      assert.equal(await p.locator(".sample-pick").count(), 3);
      await capture("three", p.locator(".preview-radar"));
      await use("18:08");
      assert.equal(await p.locator(".sample-pick:disabled").count(), 1);
      await use("18:16");
      assert.equal(await p.locator(".sample-pick:disabled").count(), 3);
      await capture("elapsed", p.locator(".preview-radar"));
      await use("18:08");
      await use(p.locator(".sample-adjust summary"));
      await p.locator("[name=seen]").fill("18:07");
      await p.locator("[name=count]").fill("7");
      await use("套用模擬紀錄");
      await p.getByText(/當時看到 7 件/).waitFor();
      await use("18:05");
      assert(await p.locator(".sample-pick").first().isDisabled());
      await p.getByText("尚未觀察", { exact: true }).waitFor();
      await use("18:08");
      await use(p.locator(".sample-pick").first());
      await use("模擬完成料理");
      await p.getByText(/另購 蘑菇/).waitFor();
      await actual("豆腐").fill("2");
      await use("試算剩餘量");
      await p.getByText(/用量超過庫存/).waitFor();
      await actual("豆腐").fill("0.25");
      await use("試算剩餘量");
      await p.getByText("餘 0.75 盒").waitFor();
      await capture("trial", p.locator(".usage-review"));
      await use("重設範例");
      await priority("豆腐");
      assert.deepEqual(calls, []);
      assert.equal((await ctx.cookies()).length, 0);
      assert.equal(
        await p.evaluate(() => localStorage.length + sessionStorage.length),
        0,
      );
      Object.assign(result, {
        apiCalls: 0,
        externalRequests: 0,
        storageEntries: 0,
        eligibleCounts: [3, 2, 0],
        simulatedRemaining: 0.75,
      });
    } else {
      await priority("白飯");
      await capture("home");
      await use("加入示範豆腐");
      await p.locator("input[name=expiry]").fill(stamp().slice(0, 10));
      await use("確認入庫");
      await priority("豆腐");
      await use("修改豆腐效期");
      await p.locator("input[name=expiry]").fill(stamp(4 * 864e5).slice(0, 10));
      await use("儲存修改");
      await priority("白飯");
      await use("修改豆腐效期");
      await p.locator("input[name=expiry]").fill(stamp().slice(0, 10));
      await use("儲存修改");
      await priority("豆腐");
      await use("肉類與海鮮");
      await capture("active", p.locator(".tonight"));
      await use(link("下一步，看附近"));
      await p.getByText(/今晚先用 豆腐/).waitFor();
      assert(await button("加入料理雞胸肉").isDisabled());
      await use("加入料理蘑菇");
      await use(link("去配餐"));
      await use("湯品");
      const response = p.waitForResponse(
        (r) => r.url() === base + "/api/recipe",
        { timeout: 90000 },
      );
      await use("產生食譜");
      const res = await response;
      assert.equal(res.status(), 200);
      const recipe = await res.json();
      assert(recipe.usage.some((i) => i.name === "豆腐" && i.planned === 0.4));
      assert(!recipe.usage.some((i) => i.name === "蘑菇"));
      const before = await getItems();
      const finish = async () => {
        await use("跟著煮");
        await use("開始料理");
        for (let i = 1; i < recipe.steps.length; i++) await use("下一步");
        await use("完成料理");
        await p.locator(".usage-review").waitFor();
      };
      await finish();
      await actual("豆腐").fill("0.25");
      await use("回到食譜");
      await finish();
      await p.keyboard.press("Escape");
      await p.locator("dialog").waitFor({ state: "detached" });
      assert.deepEqual(await getItems(), before);
      assert.equal(count("consume"), 0);
      await finish();
      await actual("豆腐").fill("5");
      await use("確認扣除庫存");
      await p.getByText(/用量超過庫存/).waitFor();
      assert.equal(count("consume"), 0);
      await capture("excess");
      await actual("豆腐").fill("0.25");
      await capture("amount");
      const entry = before.find((i) => i.name === "豆腐");
      const put = async (unit) => {
        const { id, ...data } = entry;
        const response = await ctx.request.put(base + "/api/items/" + id, {
          headers: { "X-Pantry-Mode": "demo" },
          data: { ...data, unit },
        });
        assert.equal(response.status(), 200);
      };
      await put("包");
      const bad = p.waitForResponse((r) => r.url() === base + "/api/consume");
      await use("確認扣除庫存");
      assert.equal((await bad).status(), 409);
      await p.getByText(/食材單位已變更/).waitFor();
      assert.deepEqual(
        await getItems(),
        before.map((i) => (i.id === entry.id ? { ...i, unit: "包" } : i)),
      );
      await capture("mismatch");
      await put("盒");
      const good = p.waitForResponse((r) => r.url() === base + "/api/consume");
      await use("確認扣除庫存");
      const ok = await good;
      assert.equal(ok.status(), 200);
      assert.equal((await ok.json()).replayed, false);
      await p.getByText("冰箱已更新", { exact: true }).waitFor();
      await capture("receipt");
      const after = await getItems();
      assert.equal(after.find((i) => i.id === entry.id).quantity, 0.75);
      assert(!after.some((i) => i.name === "白飯"));
      const send = async (mode) =>
        ctx.request.post(base + "/api/consume", {
          headers: { "X-Pantry-Mode": mode },
          data: ok.request().postDataJSON(),
        });
      const retry = await send("demo");
      assert.equal((await retry.json()).replayed, true);
      assert.equal((await send("live")).status(), 422);
      assert.deepEqual(await getItems(), after);
      await use("回到食譜");
      await finish();
      assert.equal(await p.locator(".usage-review input").count(), 0);
      await use("回到食譜");
      await use(link("我的冰箱"));
      await p
        .locator("button.stock")
        .filter({ hasText: "豆腐" })
        .filter({ hasText: "0.75" })
        .waitFor();
      await use("切換使用模式");
      await use(p.locator("dialog .row").filter({ hasText: "個人模式" }));
      await p.getByText("冰箱目前是空的").waitFor();
      await use(link("惜食雷達"));
      await use("查淡江門市");
      await p.locator(".finder input").fill("北淡");
      // WebKit may resolve a locator before React has applied the search.
      await p.waitForFunction(
        () => document.querySelectorAll(".directory .record").length === 1,
      );
      await use(button("記錄 全家 淡水北淡店"));
      const field = (name) => p.locator(".visit input[name=" + name + "]");
      await field("name").fill("測試用蘑菇");
      await field("price").fill("17");
      await field("observedQuantity").fill("3");
      await field("until").fill(stamp(36e5).slice(0, 16));
      await field("observedAt").fill(stamp(-11 * 6e4).slice(0, 19));
      await use("存入我的雷達");
      await p.getByText(/觀察時間已超過/).waitFor();
      assert.equal(count("visits"), 0);
      await field("observedAt").fill(stamp(-6e4).slice(0, 19));
      await capture("visit");
      const posted = p.waitForResponse((r) => r.url() === base + "/api/visits");
      await use("存入我的雷達");
      const rec = await posted;
      assert.equal(rec.status(), 201);
      const record = await rec.json();
      try {
        const observed = p.getByText(/當時看到 3 件，非即時庫存/);
        await observed.waitFor();
        await capture("seen", observed);
        assert.deepEqual(Object.keys(rec.request().postDataJSON()).sort(), [
          "name",
          "observedAt",
          "observedQuantity",
          "price",
          "storeId",
          "validUntil",
        ]);
        assert(
          !calls.some(
            (c) =>
              /[?&](lat|lng)=/.test(c.search) ||
              (c.data && ("lat" in c.data || "lng" in c.data)),
          ),
        );
        const other = await b.newContext();
        try {
          const offers = await other.request.get(
            base + "/api/offers?mode=live&center=campus",
            { headers: { "X-Pantry-Mode": "live" } },
          );
          assert(!(await offers.json()).offers.some((x) => x.id === record.id));
        } finally {
          await other.close();
        }
        await use("刪除紀錄測試用蘑菇");
        await use("確認移除");
        await p.locator(".forget").waitFor({ state: "detached" });
      } finally {
        await ctx.request.delete(base + "/api/visits/" + record.id, {
          headers: { "X-Pantry-Mode": "live" },
        });
      }
      Object.assign(result, {
        priority: ["白飯", "豆腐", "白飯", "豆腐"],
        recipe: recipe.title,
        cancelWrites: 0,
        overdrawWrites: 0,
        unitMismatch: 409,
        confirmed: 200,
        retryDeducted: false,
        wrongMode: 422,
        tofuRemaining: 0.75,
        expiredObservationWrites: 0,
        observation: 201,
        private: true,
        campusCoordinatesSent: false,
      });
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    console.log("PASS", JSON.stringify(result));
    report.push(result);
  } catch (e) {
    await p
      .screenshot({ path: out + "/failure-" + width + ".png" })
      .catch(() => {});
    console.error(
      width,
      preview,
      errors,
      (await p.locator("body").innerText()).slice(-480),
    );
    throw e;
  } finally {
    await ctx.close();
  }
}
(async () => {
  const b =
    process.env.WEBKIT === "1"
      ? await webkit.launch()
      : await chromium.launch({ channel: "chrome" });
  try {
    for (const preview of [true, false]) {
      if (
        (process.env.ONLY === "preview" && !preview) ||
        (process.env.ONLY === "workflow" && preview)
      )
        continue;
      for (const width of (process.env.WIDTHS || "1380,390")
        .split(",")
        .map(Number))
        await run(b, width, preview);
    }
    fs.writeFileSync(
      out + "/report.json",
      JSON.stringify(
        { version: "V5.0", browser: b.version(), report },
        null,
        2,
      ) + "\n",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
