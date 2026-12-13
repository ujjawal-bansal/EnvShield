const { JSDOM, VirtualConsole } = require(
    process.env.ENVSHIELD_JSDOM || "jsdom",
  ),
  fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  os = require("node:os"),
  http = require("node:http"),
  { spawn } = require("node:child_process"),
  { pathToFileURL } = require("node:url");
const base = path.resolve(__dirname, "..");
const id = (w, x) => w.document.getElementById(x);
async function until(f) {
  for (let i = 0; i < 120; i++) {
    if (f()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw Error("DOM condition did not settle");
}
(async () => {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(e.message));
  let dom = new JSDOM(
    fs.readFileSync(path.join(base, "reports/EnvShield-Demo.html"), "utf8"),
    {
      runScripts: "dangerously",
      url: "http://127.0.0.1:4317/",
      virtualConsole: vc,
      beforeParse(w) {
        w.scrollTo = () => {};
      },
    },
  );
  let w = dom.window;
  assert.equal(w.document.querySelector("h1").textContent, "Security overview");
  const links = [...w.document.querySelectorAll("nav button")].map(
    (b) => b.dataset.value,
  );
  for (const k of links) {
    w.document.querySelector('nav [data-value="' + k + '"]').click();
    assert(w.document.querySelector("main h1"));
    assert.equal(w.document.querySelector("nav .active").dataset.value, k);
  }
  w.document.querySelector('nav [data-value="activity"]').click();
  const f = id(w, "filter");
  f.value = "policy_denied";
  f.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert(id(w, "eventrows").textContent.includes("policy_denied"));
  id(w, "theme").click();
  assert.equal(w.document.documentElement.dataset.theme, "light");
  id(w, "menu").click();
  assert(w.document.body.classList.contains("menu-open"));
  w.close();
  const { Store } = await import(
      pathToFileURL(path.join(base, "src/store.mjs"))
    ),
    { demo } = await import(pathToFileURL(path.join(base, "src/demo.mjs")));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "es-dom-"));
  const store = new Store(path.join(tmp,"state"));
  const ticket = require("node:crypto").randomBytes(32).toString("base64url");
  await demo(store);
  function localFetch(input, init) {
    const agent = new http.Agent(),
      c = spawn(
        process.execPath,
        [path.join(base, "test/http-fixture.mjs"), path.join(tmp,"state")],
        {
          env: { FIXTURE_TICKET: ticket },
          stdio: ["ignore", "ignore", "ignore", "pipe"],
        },
      );
    agent.createConnection = () => c.stdio[3];
    return new Promise((ok, no) => {
      const r = http.request(
        {
          port: 4317,
          host: "127.0.0.1",
          path: input,
          agent,
          method: init.method,
          headers: { ...init.headers, connection: "close" },
        },
        (res) => {
          let out = "";
          res.on("data", (v) => (out += v));
          res.on("end", () => {
            agent.destroy();
            c.kill();
            ok({
              ok: res.statusCode === 200,
              json: async () => JSON.parse(out),
            });
          });
        },
      );
      r.on("error", no);
      r.end(init.body);
    });
  }
  try {
    let html = fs
      .readFileSync(path.join(base, "web/index.html"), "utf8")
      .replace(
        /<script\s+src="\/app\.js"\s+defer><\/script>/,
        () =>
          "<script>" +
          fs.readFileSync(path.join(base, "web/app.js"), "utf8") +
          "</script>",
      );
    dom = new JSDOM(html, {
      runScripts: "dangerously",
      url: "http://127.0.0.1:4317/",
      virtualConsole: vc,
      beforeParse(w) {
        w.scrollTo = () => {};
        w.fetch = localFetch;
        w.HTMLDialogElement.prototype.showModal = function () {
          this.open = true;
        };
      },
    });
    w = dom.window;
    const ticketInput = id(w, "ticket");
    assert(ticketInput);
    Object.defineProperty(ticketInput, "files", {
      value: [{ name: "test.ticket", size: ticket.length, text: async () => ticket }],
    });
    ticketInput.dispatchEvent(new w.Event("change", { bubbles: true }));
    await until(
      () => w.document.querySelector("h1")?.textContent === "Security overview",
    );
    const go = (k) =>
        w.document.querySelector('nav [data-value="' + k + '"]').click(),
      act = (a) =>
        w.document.querySelector('main [data-action="' + a + '"]').click();
    go("policy");
    act("compile");
    await until(() =>
      id(w, "toast").textContent.includes("Candidate generated"),
    );
    act("shadow");
    await until(() =>
      id(w, "comparison").textContent.includes("changedLimits"),
    );
    go("agents");
    assert.equal(id(w, "grant-scope").value, "payments.status");
    id(w, "grant-scope").value = "orders.list";
    act("grant");
    await until(() =>
      id(w, "grant-result")?.textContent.includes("Session file"),
    );
    const active = store.one("SELECT ops, cap FROM sessions WHERE revoked=0 ORDER BY rowid DESC LIMIT 1");
    assert.deepEqual(JSON.parse(active.ops), ["orders.list"]);
    assert.equal(active.cap, 2);
    go("code");
    assert(id(w, "main").textContent.includes("Razorpay"));
    go("database");
    assert(id(w, "main").textContent.includes("mysql.queue_summary"));
    go("settings");
    act("lockdown");
    const d = id(w, "dialog");
    await until(() => d.open);
    d.returnValue = "confirm";
    d.dispatchEvent(new w.Event("close"));
    await until(() => store.locked());
    await until(() => w.document.querySelector('main [data-action="resume"]'));
    assert.deepEqual(errors, []);
    console.log(
      "PASS: recorded views " +
        links.length +
        ", timeline search, theme, mobile menu state; live sign-in, compile, shadow, grant and lockdown across production HTTP handlers.",
    );
    w.close();
  } finally {
    store.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
