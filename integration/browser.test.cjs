const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { chromium } = require("playwright-core");
const { Store } = require("../src/store.mjs");
const { initCheckpointLog } = require("../src/checkpoint-log.mjs");
const { token } = require("../src/common.mjs");
const { makeServer } = require("../src/server.mjs");

test("live Chrome sign-in, desktop and mobile navigation, and sign-out", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-browser-"));
  const home = path.join(root, "state");
  const checkpointLog = path.join(root, "audit.jsonl");
  const initial = new Store(home);
  initCheckpointLog(initial, checkpointLog);
  initial.close();
  const store = new Store(home, { checkpointLog });
  const ticket = token();
  const server = makeServer(store, { port: 0, ticket });
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      store.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  store.demoProject();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("http://127.0.0.1:" + server.address().port);
  const file = page.locator("#ticket");
  const choose = (value) =>
    file.setInputFiles({
      name: "dashboard.ticket",
      mimeType: "text/plain",
      buffer: Buffer.from(value),
    });
  await file.waitFor();
  assert.equal(await page.locator("#nav").isVisible(), false);
  await choose(token());
  await page.getByRole("alert").waitFor();
  await choose(ticket);
  await page.getByRole("heading", { name: "Security overview" }).waitFor();
  const links = page.locator("#nav button");
  const count = await links.count();
  assert.equal(count, 13);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (let index = 0; index < count; index++) {
      if (width < 640) await page.locator("#menu").click();
      const link = links.nth(index);
      await link.click();
      assert.equal(await link.getAttribute("aria-current"), "page");
      const heading = await page.locator("main h1").innerText();
      if (heading === "Agent integrations" && process.platform === "linux") {
        const section = page.locator("section").filter({ hasText: "Apple Foundation Models" });
        assert.match(await section.innerText(), /Mac required/);
      }
      if (heading === "Broker settings") {
        const section = page.locator("section").filter({ hasText: "Automatic checkpoints" });
        assert.match(await section.innerText(), /Current locally/);
        assert.match(await section.innerText(), /Not configured/);
        assert.equal(await section.getByText("Event 2", { exact: true }).count(), 2);
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      assert(overflow <= 0, heading + " overflows at " + width + "px");
    }
  }
  await page.getByRole("button", { name: "Sign out" }).click();
  await file.waitFor();
  assert.equal(await page.locator("#project option").count(), 0);
  assert.equal(await page.locator("#sign-out").isVisible(), false);
  assert.deepEqual(errors, []);
});
