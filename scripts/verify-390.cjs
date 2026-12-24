// Isolated, touch-enabled Chrome at exactly 390 CSS pixels. No GPS or system camera.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const out = process.env.CAPTURE_DIR || "test-results/mobile-audit";
const url = "http://127.0.0.1:" + (process.env.FRONTEND_PORT || 5173);
fs.mkdirSync(out, { recursive: true });
async function audit(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    hasTouch: true,
    isMobile: true,
    locale: "zh-TW",
    timezoneId: "Asia/Taipei",
  });
  const p = await context.newPage();
  p.setDefaultTimeout(12000);
  const trace = [],
    errors = [];
  let stage = "first visit";
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    const route = new URL(r.url()).pathname;
    if (!route.startsWith("/api/")) return;
    const req = r.request();
    trace.push({
      stage,
      method: req.method(),
      route,
      status: r.status(),
      mode: req.headers()["x-pantry-mode"],
    });
  });
  await p.route("https://**/*", (r) => r.abort());
  const click = async (name) =>
    p.getByRole("button", { name, exact: true }).first().tap();
  const inventory = async () =>
    p.evaluate(async () => {
      const r = await fetch("/api/items", {
        headers: { "X-Pantry-Mode": "demo" },
      });
      return r.json();
    });
  const screen = async (name) => {
    await p.waitForTimeout(480);
    const dims = await p.evaluate(() => [
      innerWidth,
      innerHeight,
      document.documentElement.scrollWidth,
      visualViewport.width,
    ]);
    assert.deepEqual(dims, [390, 844, 390, 390], name + " width mismatch");
    const buf = await p.screenshot({
      path: path.join(out, name + ".png"),
      fullPage: false,
    });
    assert.equal(buf.readUInt32BE(16), 390);
    assert.equal(buf.readUInt32BE(20), 844);
  };
  const recipe = async () => {
    const request = p.waitForResponse((r) => r.url().endsWith("/api/recipe"));
    await click("產生食譜");
    const response = await request;
    assert.equal(response.status(), 200);
    const dish = await response.json();
    await p.locator(".nutrition").waitFor();
    console.log("recipe", dish.source, dish.title);
  };
  try {
    await p.goto(url);
    await p.locator("button.stock").first().waitFor();
    const original = await inventory();
    assert.equal(original.length, 4);
    assert.equal(
      trace.filter((t) => t.route === "/api/items/batch" && t.status === 201)
        .length,
      1,
    );
    const icon = await p
      .locator("button.stock")
      .filter({ hasText: "番茄" })
      .locator("canvas")
      .evaluate((c) => c.toDataURL().split(",")[1]);
    stage = "reload";
    await p.reload();
    await p.locator("button.stock").first().waitFor();
    assert.deepEqual(await inventory(), original);
    stage = "generate 1";
    await p.locator('nav a[href="#cook"]').tap();
    await recipe();
    assert.deepEqual(await inventory(), original);
    stage = "cancel file chooser";
    await p.locator('nav a[href="#fridge"]').tap();
    await click("拍照入庫");
    const [chooser] = await Promise.all([
      p.waitForEvent("filechooser"),
      click("開啟相機"),
    ]);
    assert.equal(
      await chooser.element().getAttribute("capture"),
      "environment",
    );
    await chooser.setFiles([]);
    await screen("cancelled");
    assert.equal(await p.locator("dialog input[name=name]").count(), 0);
    assert.deepEqual(await inventory(), original);
    await click("關閉");
    stage = "discard suggestion";
    await click("拍照入庫");
    await p
      .locator("input[type=file]")
      .last()
      .setInputFiles({
        name: "tomato.png",
        mimeType: "image/png",
        buffer: Buffer.from(icon, "base64"),
      });
    await p.locator("dialog input[name=name]").first().waitFor();
    assert.equal(
      await p.locator("dialog input[name=name]").first().inputValue(),
      "番茄",
    );
    await screen("candidate");
    await click("關閉");
    assert.deepEqual(await inventory(), original);
    stage = "input after cancel";
    await click("拍照入庫");
    const [cancel] = await Promise.all([
      p.waitForEvent("filechooser"),
      click("開啟相機"),
    ]);
    await cancel.setFiles([]);
    await click("手動輸入");
    await p.locator("dialog input[name=name]").fill("青江菜");
    await p.locator("dialog input[name=quantity]").fill("0.5");
    await p.locator("dialog input[name=unit]").fill("把");
    await screen("manual");
    assert.deepEqual(await inventory(), original);
    stage = "confirm input";
    await click("確認入庫");
    const veg = p.locator("button.stock").filter({ hasText: "青江菜" });
    await veg.waitFor();
    const after = await inventory();
    assert.equal(after.length, 5);
    assert.ok(
      after.some(
        (r) => r.name === "青江菜" && r.quantity === 0.5 && r.unit === "把",
      ),
    );
    stage = "generate 2";
    await p.locator('nav a[href="#cook"]').tap();
    await recipe();
    assert.deepEqual(await inventory(), after);
    stage = "undo test item";
    await p.locator('nav a[href="#fridge"]').tap();
    await veg.tap();
    await click("刪除");
    await click("確認刪除");
    await veg.waitFor({ state: "detached" });
    assert.deepEqual(await inventory(), original);
    assert.deepEqual(
      trace
        .filter((t) => t.method === "POST")
        .map((t) => [t.stage, t.route, t.status]),
      [
        ["first visit", "/api/items/batch", 201],
        ["generate 1", "/api/recipe", 200],
        ["discard suggestion", "/api/scan", 200],
        ["confirm input", "/api/items/batch", 201],
        ["generate 2", "/api/recipe", 200],
      ],
    );
    assert.deepEqual(errors, []);
    console.log("PASS 390x844: stock 4 → 4 → 4 → 5 → 5 → 4");
  } catch (error) {
    await p.screenshot({ path: path.join(out, "failure.png") });
    console.log(stage, await p.locator("body").innerText(), errors);
    throw error;
  } finally {
    console.log(trace.filter((t) => t.method !== "GET"));
    fs.writeFileSync(
      path.join(out, "requests.json"),
      JSON.stringify(trace, null, 2),
    );
    await context.close();
  }
}
(async () => {
  const b = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    await audit(b);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
