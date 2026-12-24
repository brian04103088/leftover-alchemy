// Tab follows the visible order. The original reproduction can be recorded with BASELINE=1.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:" + (process.env.FRONTEND_PORT || 5173);
const baseline = process.env.BASELINE === "1";
async function check(browser, width) {
  const ctx = await browser.newContext({
    viewport: { width, height: 844 },
    locale: "zh-TW",
    isMobile: width < 500,
    hasTouch: width < 500,
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await p.route("https://**/*", (r) => r.abort());
  const posts = [];
  p.on("request", (r) => {
    if (r.method() === "POST") posts.push(new URL(r.url()).pathname);
  });
  const focused = () =>
    p.evaluate(() => {
      const el = document.activeElement;
      return el.tagName === "BODY"
        ? "BODY"
        : el.matches("canvas.model")
          ? "3D"
          : el.getAttribute("aria-label") || el.innerText.trim();
    });
  try {
    await p.goto(base);
    await p.locator("button.stock").first().waitFor();
    const seq = [];
    for (let i = 0; i < 11; i++) {
      await p.keyboard.press("Tab");
      seq.push(await focused());
    }
    const trigger = p.getByRole("button", { name: "拍照入庫", exact: true });
    await trigger.focus();
    await p.keyboard.press("Enter");
    await p.locator("dialog[open]").waitFor();
    await p.keyboard.press("Escape");
    await p.locator("dialog").waitFor({ state: "detached" });
    await p.waitForTimeout(100);
    const esc = await focused();
    await trigger.click();
    const choose = p.getByRole("button", { name: "開啟相機", exact: true });
    const [dialog] = await Promise.all([
      p.waitForEvent("filechooser"),
      choose.click(),
    ]);
    await dialog.setFiles([]);
    await p.waitForTimeout(200);
    const text = await p.locator("dialog").innerText();
    const hint = /已取消|未選擇照片|沒有選取照片/.test(text);
    const manual = p.getByRole("button", { name: "手動輸入", exact: true });
    console.log(
      JSON.stringify({
        width,
        seq,
        esc,
        hint,
        manual: await manual.isVisible(),
        posts,
      }),
    );
    if (baseline) return;
    const header =
      width <= 820
        ? ["剩食鍊金術", "切換使用模式", "暫停動畫"]
        : [
            "剩食鍊金術",
            "首頁",
            "我的冰箱",
            "惜食雷達",
            "鍊金室",
            "切換使用模式",
            "暫停動畫",
          ];
    assert.deepEqual(seq.slice(0, header.length), header);
    assert.deepEqual(
      seq.slice(header.length, header.length + 3),
      width <= 680
        ? ["3D", "開始鍊金", "拍照入庫"]
        : ["開始鍊金", "拍照入庫", "3D"],
    );
    assert.equal(esc, "拍照入庫");
    assert.ok(hint);
    assert.deepEqual(posts, ["/api/items/batch"]);
    await manual.click();
    await p.locator("dialog input[name=name]").waitFor();
    assert.equal(
      await p
        .locator("dialog input[name=name]")
        .evaluate((el) => el === document.activeElement),
      true,
    );
    await p.locator("dialog input[name=name]").fill("地瓜");
    const [library] = await Promise.all([
      p.waitForEvent("filechooser"),
      p.getByRole("button", { name: "選擇照片" }).click(),
    ]);
    await library.setFiles([]);
    assert.equal(
      await p.locator("dialog input[name=name]").inputValue(),
      "地瓜",
    );
    await p.keyboard.press("Escape");
    await p.locator("dialog").waitFor({ state: "detached" });
    assert.equal(await focused(), "拍照入庫");
    assert.deepEqual(posts, ["/api/items/batch"]);
    assert.equal(await p.locator("nav").count(), 1);
    if (width === 390) {
      await p.setViewportSize({ width: 900, height: 844 });
      await p.locator("header nav").waitFor();
      await p.setViewportSize({ width: 390, height: 844 });
      await p.locator("main + nav").waitFor();
    }
  } finally {
    await ctx.close();
  }
}
(async () => {
  const b = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const w of [390, 628, 768, 1380]) await check(b, w);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
