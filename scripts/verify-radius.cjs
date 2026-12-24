// Generate private synthetic observations at known distances in an isolated browser.
// Local URL only. Remove all generated offers even after a failed assertion.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright");
const url = "http://127.0.0.1:" + (process.env.FRONTEND_PORT || 5173);
const home = { latitude: 25.1755, longitude: 121.45 };
const out = process.env.CAPTURE_DIR || "test-results/radius";
fs.mkdirSync(out, { recursive: true });
function forward(m, bearing) {
  const rad = Math.PI / 180;
  const a = home.latitude * rad,
    b = home.longitude * rad,
    course = bearing * rad,
    d = m / 6371000;
  const x = Math.asin(
    Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(course),
  );
  const y =
    b +
    Math.atan2(
      Math.sin(course) * Math.sin(d) * Math.cos(a),
      Math.cos(d) - Math.sin(a) * Math.sin(x),
    );
  return { lat: x / rad, lng: y / rad };
}
async function verify(browser, width) {
  const mobile = width === 390;
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    locale: "zh-TW",
    isMobile: mobile,
    hasTouch: mobile,
    permissions: ["geolocation"],
    geolocation: home,
    timezoneId: "Asia/Taipei",
  });
  const headers = { "X-Pantry-Mode": "live" };
  const p = await context.newPage(),
    ids = [];
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  p.setDefaultTimeout(9000);
  await p.route("https://**/*", (route) => route.abort());
  await p.addInitScript(() => localStorage.setItem("pantry-mode", "live"));
  try {
    await p.goto(url + "/#radar");
    await p.getByText("尚未取得位置", { exact: true }).waitFor();
    const existing = await context.request.get(url + "/api/items", { headers });
    assert.deepEqual(await existing.json(), []);
    const points = [
      [490, 90],
      [499, 225],
      [500, 0],
      [501, 180],
      [510, 270],
    ];
    for (const [d, bearing] of points) {
      const r = await context.request.post(url + "/api/visits", {
        headers,
        data: {
          ...forward(d, bearing),
          store: "隔離測試 " + d + "m",
          name: "測試品" + d,
          price: 12,
          validUntil: new Date(Date.now() + 3600000).toISOString(),
          minutesAgo: 0,
        },
      });
      assert.equal(r.status(), 201);
      ids.push((await r.json()).id);
    }
    const response = p.waitForResponse((r) =>
      r.url().includes("/api/offers?mode=live"),
    );
    await click("開啟定位");
    const res = await response;
    const u = new URL(res.url());
    assert.equal(+u.searchParams.get("lat"), home.latitude);
    assert.equal(+u.searchParams.get("lng"), home.longitude);
    const offers = (await res.json()).offers;
    assert.deepEqual(
      offers.map((o) => o.distance),
      [490, 499, 500],
    );
    const names = () => p.locator(".card .row .grow b").allInnerTexts();
    await click("查看地圖");
    await p.locator(".om-pin").first().waitFor();
    await p.getByText("相對位置").waitFor();
    const summary = await names();
    assert.deepEqual(summary, ["測試品490", "測試品499", "測試品500"]);
    assert.equal(await p.locator(".om-pin").count(), 3);
    assert.equal(await p.evaluate(() => innerWidth), width);
    assert.equal(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await p.locator(".offer-map").evaluate((map) => {
      const top = map.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: Math.max(0, top - 110), behavior: "instant" });
    });
    await p.screenshot({
      path: out + "/boundary-" + width + ".png",
      fullPage: !mobile,
    });
    for (const metres of [490, 499, 500]) {
      const pin = p
        .locator(".om-pin")
        .filter({ hasText: "隔離測試 " + metres + "m" });
      await pin.click();
      assert.deepEqual(await names(), ["測試品" + metres]);
      await p.getByRole("button", { name: /清除篩選/ }).click();
      assert.deepEqual(await names(), summary);
    }
    console.log(
      "PASS",
      width,
      home,
      "input",
      points.map((p) => p[0]),
      "visible",
      summary,
      "3 clickable pins",
    );
  } catch (e) {
    await p.screenshot({ path: out + "/failure.png", fullPage: true });
    console.error(await p.locator("body").innerText());
    throw e;
  } finally {
    for (const id of ids)
      await context.request.delete(url + "/api/visits/" + id, { headers });
    await context.close();
  }
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const w of [390, 628]) await verify(browser, w);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
