// Run a single live operation in a disposable broker on the trusted Actions runner.
import { execFile } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  ensure,
  integer,
  keys,
  ref,
  safeError,
  token,
  tx,
} from "../src/common.mjs";
import { manifest } from "../src/policy.mjs";
import { makeServer, writeGrant } from "../src/server.mjs";
import { Store } from "../src/store.mjs";

async function run() {
  ensure(
    process.env.GITHUB_ACTIONS === "true" && process.env.ENVSHIELD_JOB_TOKEN,
    "github_actions_job_required",
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "envshield-quota-"));
  const project = "ci";
  const agent = "quota-reader";
  let store, server;
  try {
    store = new Store(path.join(root, "state"));
    const credential = Buffer.from(process.env.ENVSHIELD_JOB_TOKEN);
    delete process.env.ENVSHIELD_JOB_TOKEN;
    try {
      tx(store.db, () => {
        store.create(project);
        store.put(project, "GITHUB_TOKEN", credential);
      });
    } finally {
      credential.fill(0);
    }
    store.approve(
      manifest(
        project,
        [ref(project, "GITHUB_TOKEN")],
        ["github.rate_limit"],
        agent,
      ),
      0,
    );
    const grant = writeGrant(store, project, agent, { cap: 1, minutes: 1 });
    server = makeServer(store, { port: 0, ticket: token() });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");

    // The CLI receives only the scoped grant and the loopback port.
    const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        cli,
        "request",
        "github_rate_limit",
        "--session",
        grant.file,
        "--port",
        String(server.address().port),
      ],
      { env: {}, timeout: 15000, maxBuffer: 4096 },
    );
    const result = JSON.parse(stdout);
    // The repository job has a higher core allowance than anonymous GitHub calls.
    const anonymousLimit = 60;
    ensure(
      keys(result, ["limit", "remaining", "resetAt"]) &&
        integer(result.limit, anonymousLimit + 1, 1_000_000) &&
        integer(result.remaining, 0, result.limit) &&
        integer(result.resetAt, 1, 9_999_999_999),
      "unexpected_github_quota",
    );
    store.revoke(grant.session);
    ensure(store.verifyAudit(), "audit_integrity_failed");
    const events = store.audit().filter((event) => event.session === grant.session);
    const completed = events.filter((event) => event.kind === "operation.completed");
    ensure(
      completed.length === 1 &&
        completed[0].op === "github.rate_limit" &&
        events.some((event) => event.kind === "quota.reached") &&
        events.some((event) => event.kind === "session.revoked"),
      "unexpected_session_history",
    );
    console.log("GitHub core quota received. Grant revoked and audit verified.");
  } finally {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    store?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

run().catch((error) => {
  console.error("GitHub quota check failed", safeError(error));
  process.exitCode = 1;
});
