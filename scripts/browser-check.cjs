// Run against a local instance using disposable browser contexts.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const out = process.env.CAPTURE_DIR || "test-results";
const url = "http://127.0.0.1:" + (process.env.FRONTEND_PORT || 5173);
fs.mkdirSync(out, { recursive: true });
async function check(browser, width) {
  const mobile = width < 800;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 950 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: "zh-TW",
    timezoneId: "Asia/Taipei",
    geolocation: { latitude: 25.1755, longitude: 121.45 },
    permissions: ["geolocation"],
  });
  const p = await context.newPage(),
    errors = [];
  p.setDefaultTimeout(8500);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (r.status() >= 400 && r.url().startsWith(url))
      console.log("http", r.status(), r.url());
  });
  await p.route("https://**/*", (route) =>
    process.env.ALLOW_MAP_TILES === "1" &&
    new URL(route.request().url()).hostname === "tile.openstreetmap.org"
      ? route.continue()
      : route.abort(),
  );
  const click = async (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  const jump = async (page) => p.locator('nav a[href="#' + page + '"]').click();
  const shot = async (name) => {
    await p.waitForTimeout(900);
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "overflow " + name,
    );
    assert.ok(
      await p.evaluate(() => {
        const c = document.querySelector("canvas.model");
        return c
          .getContext("2d")
          .getImageData(0, 0, c.width, c.height)
          .data.some((b) => b > 0);
      }),
      "blank " + name,
    );
    await p.locator(".toast").waitFor({ state: "hidden" });
    await p.screenshot({
      path: path.join(out, name + "-" + width + ".png"),
      fullPage: !mobile,
    });
  };
  try {
    await p.goto(url);
    await p.locator("button.stock").first().waitFor();
    await shot("home");
    await click("暫停動畫");
    await click("播放動畫");
    if (width === 390) {
      const checkFrames = async (playing) => {
        await p.locator("canvas.model").evaluate(async (canvas, playing) => {
          const wait = (ms) =>
            new Promise((resolve) => setTimeout(resolve, ms));
          await wait(550);
          const first = canvas.toDataURL();
          await wait(500);
          if ((first !== canvas.toDataURL()) !== playing)
            throw Error(
              playing ? "No 3D animation" : "3D animation not paused",
            );
        }, playing);
      };
      await p.emulateMedia({ reducedMotion: "reduce" });
      await p.getByRole("button", { name: "播放動畫" }).waitFor();
      await checkFrames(false);
      await click("播放動畫");
      await checkFrames(true);
      await p.reload();
      await p.locator("button.stock").first().waitFor();
      await p.getByRole("button", { name: "播放動畫" }).waitFor();
      await checkFrames(false);
      await p.emulateMedia({ reducedMotion: "no-preference" });
      await p.getByRole("button", { name: "暫停動畫" }).waitFor();
      await checkFrames(true);
      console.log("PASS 390 reduced motion, manual play, reload and restore");
    }
    await jump("fridge");
    await shot("fridge");
    await click("關上冰箱");
    await click("打開冰箱");
    await click("新增食材");
    if (!mobile) await shot("entry");
    await p.locator("input[name=name]").fill("高麗菜");
    await p.locator("input[name=quantity]").fill("2");
    await click("確認入庫");
    const cabbage = p.locator("button.stock").filter({ hasText: "高麗菜" });
    await cabbage.waitFor();
    await p.reload();
    await cabbage.click();
    await p.locator("input[name=quantity]").fill("0.5");
    await click("儲存修改");
    await cabbage.filter({ hasText: "0.5" }).click();
    await click("刪除");
    await click("確認刪除");
    await cabbage.waitFor({ state: "detached" });
    await click("拍照入庫");
    const photo = await p
      .locator("button.stock")
      .filter({ hasText: "番茄" })
      .locator("canvas")
      .evaluate((c) => c.toDataURL().split(",")[1]);
    const scan = p.waitForResponse((r) => r.url().endsWith("/api/scan"));
    await p
      .locator("input[type=file]")
      .last()
      .setInputFiles({
        name: "test.png",
        mimeType: "image/png",
        buffer: Buffer.from(photo, "base64"),
      });
    const scanned = await scan;
    assert.equal(scanned.status(), 200);
    const match = await scanned.json();
    console.log("local vision on generated tomato icon", match);
    assert.ok(match.items.some((item) => item.name === "番茄"));
    await p.locator("input[name=name]").first().waitFor();
    assert.equal(
      await p.locator("input[name=quantity]").first().inputValue(),
      "",
    );
    await shot("scan");
    await click("關閉");
    assert.equal(await p.locator("button.stock").count(), 4);
    await jump("radar");
    await click("查看地圖");
    await p.locator(".om-pin").first().waitFor();
    if (process.env.ALLOW_MAP_TILES === "1") {
      await p
        .waitForFunction(() =>
          Array.from(document.querySelectorAll(".leaflet-tile")).some(
            (img) => img.complete && img.naturalWidth,
          ),
        )
        .catch(() => console.log("tiles unavailable"));
    } else {
      await p.getByText("相對位置").waitFor();
    }
    await shot("radar");
    console.log("map tiles", await p.locator(".leaflet-tile-loaded").count());
    await p.locator(".om-pin").filter({ hasText: "學園店" }).first().click();
    await p.getByRole("button", { name: /學園店.*清除篩選/ }).click();
    await click("加入料理蘑菇");
    await jump("cook");
    await shot("cook");
    const response = p.waitForResponse((r) => r.url().endsWith("/api/recipe"));
    await click("開始鍊金");
    if (mobile) await click("略過動畫");
    const recipe = await response;
    assert.equal(recipe.status(), 200);
    const data = await recipe.json();
    console.log(width, data.title, data.ingredients, data.protein);
    assert.ok(data.ingredients.some((x) => x.includes("蘑菇")));
    console.log("planner", data.source, data.agents);
    assert.ok(data.checks.length >= 2 && data.rationale);
    if (process.env.TEST_AI === "1") assert.equal(data.agents.length, 3);
    await p.locator(".nutrition").waitFor();
    await p.locator(".reason summary").click();
    await shot("dish");
    await click("跟著煮");
    await p.locator(".guide .row").first().click();
    await click("開始料理");
    await shot("guide");
    await click("下一步");
    await click("上一步");
    for (let i = 1; i < data.steps.length; i++) await click("下一步");
    await click("完成料理");
    await click("回到食譜");
    await click("重新搭配");
    await click("切換使用模式");
    await p.locator("dialog .row").filter({ hasText: "個人模式" }).click();
    await p.getByText("先去建檔").waitFor();
    await jump("radar");
    await click("開啟定位");
    await p.getByText("尚未設定即期品來源").waitFor();
    await context.clearPermissions();
    await click("重新定位");
    await p.getByText("定位未授權", { exact: false }).waitFor();
    assert.equal(await p.locator(".om-pin").count(), 0);
    assert.equal(await p.getByRole("button", { name: "查看地圖" }).count(), 0);
    await jump("fridge");
    await p.getByText("冰箱目前是空的").waitFor();
    await click("新增食材");
    await p.locator("input[name=name]").fill("番茄");
    await click("確認入庫");
    await p.locator("button.stock").first().waitFor();
    await jump("radar");
    await click("查淡江門市");
    await p.locator(".directory .record").first().waitFor();
    assert.equal(await p.locator(".directory .record").count(), 13);
    await p.locator(".om-pin").first().waitFor();
    await shot("stores");
    await p.locator(".directory .record").first().click();
    await p.locator(".visit input[name=name]").fill("豆腐");
    await p.locator(".visit input[name=price]").fill("13");
    await p.locator(".visit input[name=observedQuantity]").fill("3");
    await p
      .locator(".visit input[name=until]")
      .fill(new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16));
    await click("存入我的雷達");
    await click("加入料理豆腐");
    await jump("cook");
    await click("湯品");
    const generated = p.waitForResponse((r) => r.url().endsWith("/api/recipe"));
    await click("開始鍊金");
    const other = await (await generated).json();
    assert.ok(other.ingredients.some((x) => x.includes("豆腐")));
    assert.ok(other.style.includes("湯"));
    await p.locator(".nutrition").waitFor();
    await jump("radar");
    await click("刪除紀錄豆腐");
    await click("確認移除");
    await p.locator(".forget").waitFor({ state: "detached" });
    await jump("cook");
    await click("開始鍊金");
    await p.locator(".nutrition").waitFor();
    await click("切換使用模式");
    await p.locator("dialog .row").filter({ hasText: "淡江示範" }).click();
    await jump("fridge");
    await p.locator("button.stock").first().waitFor();
    assert.equal(await p.locator("button.stock").count(), 4);
    assert.deepEqual(errors, []);
    console.log("PASS", width);
  } catch (e) {
    console.log(await p.locator("body").innerText(), errors);
    await p.screenshot({ path: path.join(out, "failure.png"), fullPage: true });
    throw e;
  } finally {
    await context.close();
  }
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const width of (process.env.WIDTHS || "1380,390,320")
      .split(",")
      .map(Number))
      await check(browser, width);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
