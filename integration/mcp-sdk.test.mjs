import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { Store } from "../src/store.mjs";
import { makeServer, writeGrant } from "../src/server.mjs";
import { seedOrders } from "../src/gateway.mjs";
import { token } from "../src/common.mjs";

const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const cli = here("../bin/envshield.mjs");

for (const sdk of ["TypeScript v1", "TypeScript v2", "Python v1"]) {
  test(sdk + " reads the active grant and loses access on revocation", async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-sdk-"));
    const store = new Store(path.join(root, "state"));
    const server = makeServer(store, { port: 0, ticket: token() });
    let child;
    t.after(async () => {
      if (child?.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      store.close();
      fs.rmSync(root, { recursive: true, force: true });
    });
    store.demoProject();
    seedOrders(store, "demo");
    const python = sdk.startsWith("Python");
    const grant = writeGrant(store, "demo", "developer-agent", {
      cap: 1, minutes: 2, ops: [python ? "orders.list" : "payments.status"],
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const args = python
      ? ["-I", here("clients/python_sdk.py"), process.execPath]
      : [here("clients/typescript-sdk.cjs"), sdk.split(" ")[1]];
    args.push(cli, grant.file, String(server.address().port));
    const env = { HOME: root, TMPDIR: root, PATH: process.env.PATH };
    if (!python) env.NODE_PATH = process.env.NODE_PATH;
    if (python) assert(path.isAbsolute(process.env.ENVSHIELD_TEST_PYTHON ?? ""),
      "Set ENVSHIELD_TEST_PYTHON to the test virtual environment's interpreter");
    child = spawn(python ? process.env.ENVSHIELD_TEST_PYTHON : process.execPath, args, {
      cwd: root, env, stdio: "pipe", timeout: 25000, killSignal: "SIGKILL",
    });
    const closed = once(child, "close");
    let stderr = "", output = "", revoked = false;
    child.stderr.on("data", (data) => { stderr = (stderr + data).slice(-4000); });
    child.stdout.on("data", (data) => {
      output += data;
      if (output === "revoke\n" && !revoked) {
        store.revoke(grant.session);
        revoked = true;
        child.stdin.end("ok\n");
      }
    });
    const [code, signal] = await closed;
    assert.equal(code, 0, stderr || String(signal));
    assert.equal(output, "revoke\n");
    assert(revoked && store.verifyAudit());
    assert.equal(store.one("SELECT count(*) AS n FROM uses").n, 1);
    const events = store.audit();
    assert(events.some((e) => e.kind === "operation.completed"));
    assert(events.some((e) => e.reason === "session_quota"));
    assert(events.some((e) => e.reason === "session_revoked"));
  });
}
