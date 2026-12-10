import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
test(
  "native loopback broker, CLI, scoped session and shutdown",
  { timeout: 20000 },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-live-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const env = {
      PATH: process.env.PATH,
      ENVSHIELD_HOME: path.join(root, "db"),
    };
    const call = (...args) =>
      JSON.parse(
        execFileSync(process.execPath, [cli, ...args], {
          env,
          encoding: "utf8",
          timeout: 5000,
          stdio: ["ignore", "pipe", "pipe"],
        }),
      );
    call("demo-setup");
    const grant = call("grant", "--cap", "2");
    const server = spawn(process.execPath, [cli, "dashboard", "--port", "0"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = once(server, "close");
    const lines = createInterface({ input: server.stdout })[
      Symbol.asyncIterator
    ]();
    let err = "";
    server.stderr.on("data", (b) => (err += b));
    try {
      const first = await lines.next();
      assert(!first.done, "Local listener could not start: " + err.trim());
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(first.value);
      assert(match);
      const base = match[0],
        port = match[1];
      await lines.next();
      const { value: ticketFile } = await lines.next();
      const response = await fetch(base + "/api/state", {
        headers: {
          authorization: "Bearer " + fs.readFileSync(ticketFile, "utf8"),
        },
        signal: AbortSignal.timeout(4000),
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).project, "demo");
      assert.equal(
        call(
          "request",
          "payment_status",
          "--session",
          grant.file,
          "--args",
          '{"id":1}',
          "--port",
          port,
        ).status,
        "paid",
      );
      call("revoke", grant.session);
      assert.throws(
        () =>
          call(
            "request",
            "session_status",
            "--session",
            grant.file,
            "--port",
            port,
          ),
        (e) => e.stderr.toString().includes("session_revoked"),
      );
      server.kill("SIGTERM");
      await closed;
      assert(!fs.existsSync(ticketFile));
    } finally {
      server.kill("SIGKILL");
      await closed;
    }
  },
);
