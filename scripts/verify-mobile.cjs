// No real camera or GPS. Both engines run on the development computer.
// Isolated cookies, fixed coordinates, external hosts blocked.
const { chromium, webkit } = require("playwright");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const url = "http://127.0.0.1:" + (process.env.FRONTEND_PORT || 5173);
const out = process.env.CAPTURE_DIR || "test-results/mobile-quality";
fs.mkdirSync(out, { recursive: true });
const preview = process.env.PREVIEW_ONLY === "1";
async function run(engine, width) {
  const b = await (engine === "webkit" ? webkit : chromium).launch({
    headless: true,
    ...(engine === "chrome" ? { channel: "chrome" } : {}),
  });
  const geo = { latitude: 25.1755, longitude: 121.45, accuracy: 80 };
  const ctx = await b.newContext({
    viewport: { width, height: 844 },
    deviceScaleFactor: 2,
    locale: "zh-TW",
    timezoneId: "Asia/Taipei",
    isMobile: true,
    hasTouch: true,
    geolocation: geo,
    permissions: ["geolocation"],
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  const errors = [],
    requests = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (r.request().method() === "POST")
      requests.push([new URL(r.url()).pathname, r.status()]);
  });
  await p.route("https://**/*", (r) => r.abort());
  const tap = (n) =>
    p.getByRole("button", { name: n, exact: true }).first().tap();
  const jump = (n) => p.locator('nav a[href="#' + n + '"]').tap();
  const shot = async (n) => {
    await p.waitForTimeout(480);
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await p.screenshot({ path: out + "/" + engine + "-" + n + ".png" });
  };
  // Count completed paints on the visible scene, excluding icon canvases and shop overlays.
  await p.addInitScript(() => {
    window.paints = [];
    window.workersSeen = false;
    window.touches = 0;
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (event.pointerType === "touch") window.touches++;
      },
      true,
    );
    const proto = CanvasRenderingContext2D.prototype,
      draw = proto.drawImage;
    proto.drawImage = function (...args) {
      const ret = draw.apply(this, args);
      if (
        this.canvas.classList?.contains("model") &&
        (args.length === 3 || (args[3] === 400 && args[4] === 308))
      ) {
        if (args.length === 3) window.workersSeen = true;
        window.paints.push(performance.now());
      }
      return ret;
    };
  });
  const report = { engine, width, frames: {} };
  async function sample(page) {
    await p.waitForTimeout(1100);
    const result = await p.evaluate(async () => {
      window.paints = [];
      const start = performance.now();
      await new Promise((resolve) => setTimeout(resolve, 2200));
      const duration = performance.now() - start;
      const gaps = window.paints
        .slice(1)
        .map((t, i) => t - window.paints[i])
        .sort((a, b) => a - b);
      return {
        fps: +((window.paints.length * 1000) / duration).toFixed(1),
        p95GapMs: Math.round(gaps[Math.floor(gaps.length * 0.95)] || 0),
        canvasWidth: document.querySelector("canvas.model").width,
      };
    });
    console.log(engine, page, result);
    assert.ok(result.fps > 0);
    report.frames[page] = result;
  }
  try {
    await p.goto(url);
    await p.locator("button.stock").first().waitFor();
    assert.equal(await p.evaluate(() => innerWidth), width);
    await sample("home");
    await shot("home");
    await tap("暫停動畫");
    await p.waitForTimeout(500);
    const model = p.locator("canvas.model");
    const fixed = await model.evaluate((c) => c.toDataURL());
    const box = await model.boundingBox();
    assert.ok(box);
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2, {
      steps: 5,
    });
    await p.waitForTimeout(300);
    assert.ok(
      await model.evaluate((c, prev) => c.toDataURL() !== prev, fixed),
      "no rotation during drag",
    );
    await p.mouse.up();
    await tap("播放動畫");
    await tap("拍照入庫");
    let [choose] = await Promise.all([
      p.waitForEvent("filechooser"),
      tap("開啟相機"),
    ]);
    assert.equal(await choose.element().getAttribute("capture"), "environment");
    await choose.setFiles([]);
    await p.getByText(/已取消選檔/).waitFor();
    await tap("手動輸入");
    await p.locator("dialog input[name=name]").fill("青江菜");
    await p.locator("dialog input[name=quantity]").fill("0.5");
    await p.locator("dialog input[name=unit]").fill("把");
    await tap("關閉");
    assert.deepEqual(requests, [["/api/items/batch", 201]]);
    await jump("fridge");
    await sample("fridge");
    await tap("關上冰箱");
    await tap("打開冰箱");
    if (!preview) {
      const icon = await p
        .locator("button.stock")
        .filter({ hasText: "番茄" })
        .locator("canvas")
        .evaluate((c) => c.toDataURL().split(",")[1]);
      const file = (n) => ({
        name: n + ".png",
        mimeType: "image/png",
        buffer: Buffer.from(icon, "base64"),
      });
      await tap("拍照入庫");
      const photos = p.locator("dialog input[type=file][multiple]");
      await photos.setInputFiles([1, 2, 3, 4, 5].map(file));
      await p.getByRole("alert").filter({ hasText: "還能加入" }).waitFor();
      await photos.setInputFiles([
        file(1),
        {
          name: "broken.png",
          mimeType: "image/png",
          buffer: Buffer.from("bad"),
        },
        file(3),
        file(4),
      ]);
      await p
        .locator(".scan-group")
        .nth(3)
        .getByText("1 項待核對")
        .waitFor({ timeout: 30000 });
      assert.equal(await p.locator(".scan-group").count(), 4);
      assert.deepEqual(
        await p
          .locator("dialog input[name=name]")
          .evaluateAll((es) => es.map((el) => el.value)),
        ["番茄", "番茄", "番茄"],
      );
      await tap("移除照片");
      await tap("關閉");
      assert.equal(await p.locator("button.stock").count(), 4);
      console.log(
        engine,
        "PASS 5 blocked, 4 including 1 unreadable, 3 candidates, discard unchanged",
      );
    }
    await jump("cook");
    await sample("cook");
    if (!preview) {
      const dish = async (button) => {
        const [r] = await Promise.all([
          p.waitForResponse((r) => r.url() === url + "/api/recipe", {
            timeout: 60000,
          }),
          tap(button),
        ]);
        assert.equal(r.status(), 200);
        const value = await r.json();
        await p.locator(".nutrition").waitFor();
        assert.deepEqual(value.agents, ["食材搭配", "料理規劃", "配餐複核"]);
        return value;
      };
      const a = await dish("開始鍊金");
      assert.ok(a.hasAlternative);
      const c = await dish("換一道");
      assert.notEqual(c.style, a.style);
      report.meals = [a.title, c.title];
      assert.equal(c.purchaseTotal, 0);
      await shot("alternate");
      await tap("跟著煮");
      await tap("開始料理");
      await tap("下一步");
      await tap("關閉");
      console.log(engine, "PASS", report.meals);
    }
    await jump("radar");
    await sample("radar");
    await tap("切換使用模式");
    await p.locator("dialog .row").filter({ hasText: "個人模式" }).tap();
    await tap("開啟定位");
    await p.locator(".accuracy").filter({ hasText: "80 公尺" }).waitFor();
    await tap("門市與紀錄");
    await p.locator(".directory .record").first().waitFor();
    assert.equal(await p.locator(".directory .record").count(), 13);
    await p.getByText("相對位置").waitFor();
    const cluster = p.locator(".om-cluster:visible").first();
    await cluster.tap();
    const choices = p.locator("dialog .cluster-choice");
    await choices.first().waitFor();
    const choice = await choices.first().innerText();
    assert.ok((await choices.count()) > 1);
    await shot("cluster");
    await choices.first().tap();
    assert.equal(await p.locator(".directory .record").count(), 1);
    assert.equal(await p.locator(".shop-check b").innerText(), choice);
    await p.getByRole("button", { name: /清除篩選/ }).tap();
    await tap("7-ELEVEN");
    await p.waitForFunction(
      () => document.querySelectorAll(".om-pin").length === 7,
    );
    assert.equal(await p.locator(".record").count(), 7);
    await tap("全家");
    await p.waitForFunction(
      () => document.querySelectorAll(".om-pin").length === 6,
    );
    assert.equal(await p.locator(".record").count(), 6);
    const search = p.locator(".finder input");
    await search.fill("北淡");
    await p.waitForFunction(
      () => document.querySelectorAll(".om-pin").length === 1,
    );
    await p.locator(".om-pin").tap();
    await p.getByRole("button", { name: /北淡店 .*清除篩選/ }).waitFor();
    await p.locator(".shop-check summary").tap();
    await p.getByRole("link", { name: "全家活動名冊" }).waitFor();
    await p
      .locator(".shop-check")
      .evaluate((e) =>
        e.scrollIntoView({ block: "center", behavior: "instant" }),
      );
    await shot("proof");
    await search.fill("沒有這家");
    await tap("清除搜尋條件");
    assert.equal(await p.locator(".record").count(), 13);
    await search.fill("水源街一段１１８");
    await p.waitForFunction(
      () => document.querySelectorAll(".om-pin").length === 1,
    );
    await p.getByRole("button", { name: /記錄 7-ELEVEN 源豐門市/ }).waitFor();
    await tap("查淡江門市");
    assert.equal(await p.locator(".accuracy").count(), 0);
    // Inject standard geolocation errors without requesting the user's location.
    for (const [code, message] of [
      [3, "定位逾時"],
      [2, "暫時無法定位"],
      [1, "定位未授權"],
    ]) {
      await p.evaluate((code) => {
        navigator.geolocation.getCurrentPosition = (_, error) =>
          error({ code });
      }, code);
      await tap(code === 3 ? "重新定位" : "開啟定位");
      await p.getByText(new RegExp(message)).waitFor();
      assert.equal(await p.locator(".om-pin").count(), 0);
    }
    await tap("查淡江門市");
    await p.locator(".directory .record").first().waitFor();
    assert.equal(await p.locator(".directory .record").count(), 13);
    await p
      .locator(".finder")
      .evaluate((e) =>
        e.scrollIntoView({ block: "start", behavior: "instant" }),
      );
    await shot("stores");
    assert.ok(!requests.some(([path]) => path === "/api/visits"));
    assert.deepEqual(errors, []);
    report.interaction = await p.evaluate(() => ({
      touchDowns: window.touches,
      workerPaints: window.workersSeen,
    }));
    assert.ok(report.interaction.touchDowns >= 10);
    console.log(
      "PASS",
      engine,
      "touch, GPS mock success, errors, directory and evidence",
    );
    fs.writeFileSync(
      out + "/" + engine + ".json",
      JSON.stringify({ ...report, requests }, null, 2),
    );
  } catch (e) {
    console.error(
      errors,
      requests,
      (await p.locator("body").innerText()).slice(0, 440),
    );
    await shot("failure").catch(() => {});
    throw e;
  } finally {
    await b.close();
  }
}
(async () => {
  for (const e of (process.env.ENGINES || "chrome,webkit").split(","))
    await run(e, e === "webkit" ? 390 : 412);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
