import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import tls from "node:tls";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { githubIdentity } from "../src/gateway.mjs";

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
test("GitHub adapter authenticates TLS name and projects only account type", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "envshield-tls-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const host of ["api.github.com", "fixture.invalid"]) {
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
        githubIdentity(Buffer.from("synthetic-transport-key"), {
          resolve: async (name) => {
            assert.equal(name, "api.github.com");
            return ["8.8.8.8"];
          },
          request: (opts) => {
            assert.equal(opts.hostname, "8.8.8.8");
            assert.equal(opts.rejectUnauthorized, true);
            return https.request({ ...opts, agent });
          },
        });
      if (host === "api.github.com")
        assert.deepEqual(await run(), { accountType: "User" });
      else await assert.rejects(run(), /upstream_unavailable/);
    } finally {
      agent.destroy();
      child.kill();
    }
  }
});
