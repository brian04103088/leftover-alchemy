// Run against the built, read-only #preview. Check placement before Playwright
// can scroll a covered action into view. Safari's own toolbar needs a device.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const base = "http://localhost:" + Number(process.env.FRONTEND_PORT || 5173);

async function verify(browser, width, height) {
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: true,
    hasTouch: true,
    locale: "zh-TW",
    serviceWorkers: "block",
  });
  try {
    const blocked = [];
    await context.route("**/*", (route) => {
      const req = route.request();
      const u = new URL(req.url());
      if (
        u.origin === base &&
        req.method() === "GET" &&
        /^\/(?:assets\/[\w.-]+|pot\.svg|manifest\.webmanifest)?$/.test(
          u.pathname,
        )
      )
        return route.continue();
      blocked.push(u.pathname);
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const tap = (name) => page.getByRole("button", { name, exact: true }).tap();
    const fields = page.locator(".usage-line input");
    const check = async (selector) => {
      const metrics = await page.locator(selector).evaluate(async (area) => {
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const buttons = [...area.querySelectorAll("button")];
        const bottom = visualViewport.offsetTop + visualViewport.height;
        return {
          gap: bottom - area.getBoundingClientRect().bottom,
          overflow: document.documentElement.scrollWidth - innerWidth,
          reachable:
            buttons.length > 0 &&
            buttons.every((b) => {
              const r = b.getBoundingClientRect();
              return (
                r.height >= 44 &&
                b.contains(
                  document.elementFromPoint(
                    r.x + r.width / 2,
                    r.y + r.height / 2,
                  ),
                )
              );
            }),
        };
      });
      const detail = [width, height, selector, JSON.stringify(metrics)].join(
        " ",
      );
      assert.ok(metrics.overflow <= 0 && metrics.reachable, detail);
      assert.ok(metrics.gap >= 95, detail); // 96px with subpixel rounding.
    };
    await page.goto(base + "/#preview");
    const steps = page.locator(".preview-steps button");
    await steps.nth(2).tap();
    assert.equal(await fields.count(), 4);
    await check(".usage-actions");
    for (const [field, value] of [
      [fields.first(), "0.125"],
      [fields.last(), "1.5"],
    ]) {
      await field.tap();
      await field.fill(value);
      await field.press("Enter");
      await check(".usage-actions");
    }
    await tap("試算剩餘量");
    await check(".usage-actions");
    assert.match(
      await page.locator(".usage-record").first().innerText(),
      /0\.875/,
    );
    await tap("返回範例");
    await check(".usage-actions");
    assert.equal(await fields.first().inputValue(), "0.4");
    await steps.nth(1).tap();
    await tap("試填一筆觀察紀錄");
    await check(".observation-actions");
    assert.deepEqual(blocked, []);
    console.log(width, height, "PASS");
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [w, h] of [
      [320, 568],
      [375, 667],
      [390, 664],
      [430, 932],
      [440, 900],
    ])
      await verify(browser, w, h);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
