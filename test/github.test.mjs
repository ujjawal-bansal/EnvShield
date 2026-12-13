import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import tls from "node:tls";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { githubIdentity, githubRateLimit, projectResponse, razorpayStatus } from "../src/gateway.mjs";
import { dispatch } from "../src/broker.mjs";
import { ref, tx } from "../src/common.mjs";
import { manifest, validate } from "../src/policy.mjs";
import { Store } from "../src/store.mjs";

test("GitHub identity refuses mixed DNS answers before creating a request", async () => {
  let opened = false;
  await assert.rejects(
    githubIdentity(Buffer.from("fixture"), {
      resolve: async () => ["192.0.2.1", "8.8.8.8"],
      request: () => {
        opened = true;
      },
    }),
    /destination_denied/,
  );
  assert.equal(opened, false);
});
test("GitHub and Razorpay authenticate TLS and return only the approved fields", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "envshield-tls-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const payment = (secret, options) => razorpayStatus(Buffer.from("rzp_test_DemoKey1234567"),
    secret, "pay_DemoLookup1234", options);
  for (const [host, operation, expected] of [
    ["api.github.com", githubIdentity, { accountType: "User" }],
    ["api.github.com", githubRateLimit, { limit: 1000, remaining: 0, resetAt: 1800000000 }],
    ["fixture.invalid", githubIdentity, null],
    ["api.razorpay.com", payment, { status: "captured" }],
    ["fixture.invalid", payment, null],
  ]) {
    const cert = path.join(root, host + ".pem"),
      key = path.join(root, host + ".key");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=" + host,
        "-addext",
        "subjectAltName=DNS:" + host,
        "-out",
        cert,
        "-keyout",
        key,
      ],
      { stdio: "ignore" },
    );
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL("./tls-service.mjs", import.meta.url)), key, cert],
      { stdio: ["ignore", "ignore", "ignore", "pipe"], env: {} },
    );
    const agent = new https.Agent({ keepAlive: false });
    agent.createConnection = (opts) =>
      tls.connect({
        ...opts,
        ca: fs.readFileSync(cert),
        socket: child.stdio[3],
      });
    try {
      const run = () =>
        operation(Buffer.from("synthetic-transport-key"), {
          resolve: async (name) => {
            assert.equal(name, operation === payment ? "api.razorpay.com" : "api.github.com");
            return ["8.8.8.8"];
          },
          request: (opts) => {
            assert.equal(opts.hostname, "8.8.8.8");
            assert.equal(opts.rejectUnauthorized, true);
            return https.request({ ...opts, agent });
          },
        });
      if (expected) assert.deepEqual(await run(), expected);
      else await assert.rejects(run(), /upstream_unavailable/);
    } finally {
      agent.destroy();
      child.kill();
    }
  }
});

test("GitHub quota accepts only consistent integer counters and Unix seconds", () => {
  const valid = { limit: 1000, remaining: 750, reset: 1800000000 };
  for (const core of [
    null,
    { ...valid, limit: "1000" },
    { ...valid, remaining: -1 },
    { ...valid, remaining: 1001 },
    { ...valid, remaining: 0.5 },
    { ...valid, reset: 1800000000000 },
  ]) {
    assert.throws(
      () => projectResponse("github.rate_limit", { resources: { core } }),
      /upstream_schema/,
    );
  }
});

test("GitHub quota needs its own approval and consumes one task request", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-quota-"));
  const store = new Store(path.join(root, "state"));
  t.after(() => {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const project = "quota";
  const binding = ref(project, "GITHUB_TOKEN");
  const agent = "developer-agent";
  tx(store.db, () => {
    store.create(project);
    store.put(project, "GITHUB_TOKEN", "fixture");
  });
  assert.throws(
    () => validate(manifest(project, [], ["github.rate_limit"])),
    /missing_reference/,
  );
  store.approve(manifest(project, [binding], ["github.identity"]), 0);
  const identity = store.grant(project, agent);
  let calls = 0;
  const call = (grant, tool, args = {}) =>
    dispatch(store, grant.bearer, { tool, args }, {
      perform: async (_store, _session, op) => {
        calls++;
        assert.equal(op, "github.rate_limit");
        return { limit: 1000, remaining: 750, resetAt: 1800000000 };
      },
    });
  await assert.rejects(call(identity, "github_rate_limit"), /policy_denied/);
  store.approve(manifest(project, [binding], ["github.rate_limit"]), 1);
  const quota = store.grant(project, agent, { cap: 1 });
  await assert.rejects(call(quota, "github_identity"), /policy_denied/);
  await assert.rejects(
    call(quota, "github_rate_limit", { limit: 50 }),
    /invalid_arguments/,
  );
  assert.equal((await call(quota, "github_rate_limit")).remaining, 750);
  await assert.rejects(call(quota, "github_rate_limit"), /session_quota/);
  assert.equal(calls, 1);
  assert(store.verifyAudit());
});
