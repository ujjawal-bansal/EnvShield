import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { Store } from "../src/store.mjs";
import { token } from "../src/common.mjs";
import { verify } from "../src/verify.mjs";
import { inspect } from "../src/protect.mjs";
import { manifest, validate } from "../src/policy.mjs";

const source = fileURLToPath(new URL("../", import.meta.url));
test("documented defensive controls pass", async () => {
  const r = await verify();
  assert.deepEqual(
    r.checks.filter((c) => c.status !== "PASS"),
    [],
  );
});
test("policy compiler rejects unbounded grants and missing binding", () => {
  for (const m of [
    manifest("abc", [], ["github.identity"]),
    manifest("abc", [], ["unknown"]),
    { ...manifest("abc"), limits: {} },
  ])
    assert.throws(() => validate(m));
});
test("dotenv discovery skips symlinks and fails on ambiguous values", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-scan-"));
  try {
    fs.writeFileSync(path.join(root, "alternate"), "TOKEN=fixture");
    fs.symlinkSync(path.join(root, "alternate"), path.join(root, ".env.local"));
    assert.equal(inspect(root, "sample").vars.size, 0);
    fs.writeFileSync(path.join(root, ".env"), "API_KEY=one");
    fs.writeFileSync(path.join(root, ".env.dev"), "API_KEY=two");
    assert.throws(() => inspect(root, "sample"), /conflicting_env_values/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("installed CLI entry point runs isolated demo, grant, narrow task and lockdown", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "es-cli-"));
  const cli = (...a) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [path.join(source, "bin/envshield.mjs"), ...a, "--home", path.join(dir,"state")],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ),
    );
  try {
    const demo = cli("demo");
    assert.equal(demo.completed.length, 2);
    assert.equal(demo.denied, "policy_denied");
    const s = cli("grant", "--ops", "payments.status", "--cap", "1");
    const content = fs.readFileSync(s.file, "utf8");
    assert.equal(JSON.parse(content).bearer.length, 43);
    assert(!JSON.stringify(s).includes(JSON.parse(content).bearer));
    assert.equal(cli("lockdown").locked, true);
    assert.equal(cli("doctor").auditIntegrity, true);
    assert.throws(() => cli("run", "--session", s.file));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("HTTP dashboard, admin plane and agent routes across actual HTTP streams", async (t) => {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"es-http-"));
 const home=path.join(temp,"state");
  const store = new Store(home);
  store.demoProject("sample");
  const grant = store.grant("sample", "developer-agent"),
    ticket = token();
  t.after(() => {
    store.close();
    fs.rmSync(temp, { recursive: true, force: true });
  });
  function request(
    url,
    { method = "GET", auth, origin, host = "127.0.0.1:4317", body } = {},
  ) {
    const c = spawn(
      process.execPath,
      [path.join(source, "test/http-fixture.mjs"), home],
      {
        env: { FIXTURE_TICKET: ticket },
        stdio: ["ignore", "ignore", "ignore", "pipe"],
      },
    );
    const agent = new http.Agent();
    agent.createConnection = () => c.stdio[3];
    return new Promise((ok, fail) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: 4317,
          path: url,
          method,
          agent,
          headers: {
            host,
            connection: "close",
            "content-type": "application/json",
            ...(auth ? { authorization: "Bearer " + auth } : {}),
            ...(origin ? { origin } : {}),
          },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (s) => (text += s));
          res.on("end", () => {
            agent.destroy();
            c.kill();
            ok({
              status: res.statusCode,
              data: res.headers["content-type"]?.startsWith("application/json")
                ? JSON.parse(text)
                : text,
              headers: res.headers,
            });
          });
        },
      );
      req.on("error", fail);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }
  const shell = await request("/");
  assert.equal(shell.status, 200);
  assert(shell.data.includes("EnvShield"));
  assert(shell.headers["content-security-policy"]);
  for (const file of ["/app.js", "/style.css"])
    assert.equal((await request(file)).status, 200);
  assert.equal((await request("/api/state")).status, 403);
  assert.equal(
    (await request("/api/state", { auth: grant.bearer })).status,
    403,
  );
  assert.equal(
    (await request("/api/state", { auth: ticket, host: "other.invalid" }))
      .status,
    403,
  );
  assert.equal(
    (
      await request("/api/state", {
        auth: ticket,
        origin: "http://other.invalid",
      })
    ).status,
    403,
  );
  const before = await request("/api/state", { auth: ticket });
  assert.equal(before.data.refs.length, 1);
  assert.equal(
    (
      await request("/api/agent", {
        method: "POST",
        auth: grant.bearer,
        body: { tool: "payment_status", args: { id: 1 } },
      })
    ).data.status,
    "paid",
  );
  const oneUse = store.grant("sample", "developer-agent", { cap: 1 });
  const concurrent = await Promise.all(
    [1, 2].map(() =>
      request("/api/agent", {
        method: "POST",
        auth: oneUse.bearer,
        body: { tool: "payment_status", args: { id: 1 } },
      }),
    ),
  );
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 403]);
  assert.equal(
    concurrent.find((r) => r.status === 403).data.error,
    "session_quota",
  );
  const candidate = before.data.policy;
  candidate.agents["developer-agent"] = ["orders.list"];
  let r = await request("/api/admin", {
    method: "POST",
    auth: ticket,
    body: { action: "shadow", project: "sample", policy: candidate },
  });
  assert.equal(r.data.removed.length, 1);
  r = await request("/api/admin", {
    method: "POST",
    auth: ticket,
    body: {
      action: "approve",
      project: "sample",
      expected: 1,
      policy: candidate,
    },
  });
  assert.equal(r.data.revision, 2);
  assert.equal(
    (
      await request("/api/agent", {
        method: "POST",
        auth: grant.bearer,
        body: { tool: "session_status", args: {} },
      })
    ).data.error,
    "session_revoked",
  );
  assert.equal(
    (
      await request("/api/admin", {
        method: "POST",
        auth: ticket,
        body: { action: "lockdown" },
      })
    ).status,
    200,
  );
  assert((await request("/api/state", { auth: ticket })).data.locked);
});
