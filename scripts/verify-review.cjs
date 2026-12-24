// Run from the project root. The review container binds only to loopback and
// shares the existing development API. No credentials are logged.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const { chromium } = require("playwright");

const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8" }).trim();
async function run() {
  const [username, password] = fs
    .readFileSync(".review/credentials.txt", "utf8")
    .trim()
    .split("\n");
  assert.ok(username && password);
  const id = docker(
    "compose",
    "-f",
    "compose.yaml",
    "-f",
    "compose.review.yaml",
    "run",
    "-d",
    "--rm",
    "--no-deps",
    "-p",
    "127.0.0.1::80",
    "web",
  );
  assert.match(id, /^[a-f0-9]{12,64}$/);
  try {
    const endpoint = docker("port", id, "80/tcp");
    assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
    const origin = "http://" + endpoint;
    for (let n = 0; n < 30; n++) {
      if (
        docker("inspect", "--format", "{{.State.Health.Status}}", id) ===
        "healthy"
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.equal(
      docker("inspect", "--format", "{{.State.Health.Status}}", id),
      "healthy",
    );
    for (const path of [
      "/",
      "/api/items",
      "/api/health",
      "/api/recipe",
      "/api/scan",
    ]) {
      const r = await fetch(origin + path, {
        method: path === "/api/recipe" || path === "/api/scan" ? "POST" : "GET",
      });
      assert.equal(r.status, 401, path);
      assert.match(r.headers.get("www-authenticate"), /^Basic /);
    }
    assert.equal((await fetch(origin + "/_ready")).status, 403);
    const b = await chromium.launch({ headless: true, channel: "chrome" });
    try {
      const c = await b.newContext({
        httpCredentials: { username, password, origin },
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        locale: "zh-TW",
      });
      const p = await c.newPage();
      await p.route("https://**/*", (route) => route.abort());
      assert.equal((await p.goto(origin)).status(), 200);
      await p.locator("button.stock").first().waitFor({ timeout: 10000 });
      assert.equal(await p.locator("button.stock").count(), 4);
      await p.locator('nav a[href="#cook"]').tap();
      const reply = p.waitForResponse(
        (r) => r.url() === origin + "/api/recipe",
      );
      await p
        .getByRole("button", { name: "開始鍊金", exact: true })
        .first()
        .tap();
      assert.equal((await reply).status(), 200);
      await p.locator(".nutrition").waitFor({ timeout: 10000 });
      console.log(
        "PASS review: guest 401, internal probe restricted, signed-in Chrome HTTP 200, 4 demo items and recipe.",
      );
    } finally {
      await b.close();
    }
  } finally {
    docker("stop", id);
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
