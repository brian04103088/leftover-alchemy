// Only the standalone V5 preview is visited. No seed, no API or external calls.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const out = process.env.CAPTURE_DIR || "test-results/v5-readonly";
fs.mkdirSync(out, { recursive: true });
async function run(b, host, width) {
  const base = "http://" + host + ":" + (process.env.FRONTEND_PORT || 5173);
  const mobile = width === 390;
  const ctx = await b.newContext({
    viewport: { width, height: mobile ? 844 : 950 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: "zh-TW",
    serviceWorkers: "block",
  });
  const unexpected = [],
    writes = [],
    assets = new Set();
  await ctx.route("**/*", (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (
      req.method() !== "GET" ||
      u.origin !== base ||
      !(
        u.pathname === "/" ||
        u.pathname === "/pot.svg" ||
        u.pathname.startsWith("/assets/")
      )
    ) {
      unexpected.push(req.method() + " " + u.pathname);
      return route.abort();
    }
    assets.add(u.pathname);
    return route.continue();
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(9000);
  await p.exposeFunction("recordPreviewWrite", (method) => writes.push(method));
  await p.addInitScript(() => {
    for (const method of ["setItem", "removeItem", "clear"]) {
      const f = Storage.prototype[method];
      Storage.prototype[method] = function (...args) {
        window.recordPreviewWrite(method);
        return f.apply(this, args);
      };
    }
  });
  const click = async (name) => {
    const btn = p.getByRole("button", { name, exact: true });
    if (mobile) return btn.tap();
    await btn.focus();
    await p.keyboard.press("Enter");
  };
  const priority = async (food) =>
    p.getByTestId("priority").filter({ hasText: food }).waitFor();
  try {
    const url = base + "/#preview";
    await p.goto(url);
    await priority("豆腐");
    assert.match(await p.title(), /V5\.1/);
    await click("4 天後");
    await priority("番茄");
    await click("已過期");
    await priority("番茄");
    await p.getByText(/已過期 1/).waitFor();
    await click("今天");
    await priority("豆腐");
    await click("下一步，看附近");
    await p.getByText(/學園店.*當時看到 2 件/).waitFor();
    await click("18:16");
    assert.equal(await p.locator(".sample-pick:disabled").count(), 3);
    await click("模擬完成料理");
    const tofu = p
      .locator(".usage-line")
      .filter({ hasText: "豆腐" })
      .locator("input");
    await tofu.fill("0.25");
    await click("取消試算");
    await priority("豆腐");
    await p.locator(".preview-steps button").last().click();
    assert.equal(await tofu.inputValue(), "0.4");
    await tofu.fill("0.25");
    await click("試算剩餘量");
    await p.getByText("餘 0.75 盒").waitFor();
    await p.reload();
    await priority("豆腐");
    assert.equal(
      await p.locator(".sample-date button[aria-pressed=true]").innerText(),
      "今天",
    );
    assert.equal(
      await p.evaluate(() => localStorage.length + sessionStorage.length),
      0,
    );
    assert.deepEqual(await ctx.cookies(), []);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(writes, []);
    const bundle = [...assets].find((s) => /^\/assets\/index-.*\.js$/.test(s));
    assert(bundle);
    const report = {
      url,
      width,
      bundle,
      apiRequests: 0,
      nonGetRequests: 0,
      externalRequests: 0,
      cookies: 0,
      webStorageWrites: 0,
      webStorageEntries: 0,
      afterCancel: 0.4,
      trialRemaining: 0.75,
      disabledAfterExpiry: 3,
      resetAfterReload: true,
    };
    console.log("PASS", JSON.stringify(report));
    return report;
  } finally {
    await ctx.close();
  }
}
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const checks = [];
    for (const host of ["localhost", "127.0.0.1"])
      for (const width of [1380, 390]) checks.push(await run(b, host, width));
    assert.equal(new Set(checks.map((c) => c.bundle)).size, 1);
    fs.writeFileSync(
      out + "/report.json",
      JSON.stringify(
        { version: "V5.1", chrome: b.version(), checks },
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
