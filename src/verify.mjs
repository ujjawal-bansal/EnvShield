import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { Store } from "./store.mjs";
import { backupState, restoreState } from "./state-backup.mjs";
import { writeCheckpoint } from "./checkpoint.mjs";
import { initCheckpointLog } from "./checkpoint-log.mjs";
import { hash, token, tx, ref, newFile } from "./common.mjs";
import { dispatch, toolsList } from "./broker.mjs";
import {
  seedOrders,
  ordersFile,
  projectResponse,
  publicV4,
  receive,
} from "./gateway.mjs";
import { manifest, shadow } from "./policy.mjs";
import { runGuest, checkGuest } from "./wasm.mjs";
import { serveMCP } from "./mcp.mjs";
import { inspect, protect } from "./protect.mjs";

export const sampleGuest = fileURLToPath(
  new URL("../examples/task.wasm", import.meta.url),
);
export async function verify() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "envshield-check-")),
    checks = [];
  const run = async (
    category,
    control,
    procedure,
    expected,
    fn,
    limitation = "Local synthetic fixture only.",
    severity = "high",
  ) => {
    try {
      const detail = await fn();
      checks.push({
        category,
        control,
        procedure,
        expected,
        actual: detail || expected,
        status: "PASS",
        severity,
        limitation,
        remediation: "Keep this regression check passing.",
      });
    } catch (e) {
      checks.push({
        category,
        control,
        procedure,
        expected,
        actual:
          e.code === "ERR_ASSERTION"
            ? "Assertion did not match expected result."
            : e.name +
              ": " +
              (/^[a-z_]+$/.test(e.message) ? e.message : "fixture failed"),
        status: "FAIL",
        severity,
        limitation,
        remediation:
          "Review this control before enabling the affected operation.",
      });
    }
  };
  let now = Date.now();
  const st = new Store(path.join(root, "admin"), { clock: () => now });
  const project = "lab",
    agent = "developer-agent",
    labKey = "MOCK_API_KEY";
  const call = (b, tool, args = {}) => dispatch(st, b, { tool, args });
  const reset = (change = () => {}) => {
    const p = st.project(project),
      m = manifest(
        project,
        [ref(project, labKey)],
        ["payments.status", "orders.list"],
      );
    change(m);
    st.approve(m, p.revision);
    return st.grant(project, agent).bearer;
  };
  const denied = async (p, code) =>
    assert.rejects(p, (e) => e.message === code);
  try {
    st.demoProject(project);
    seedOrders(st, project);
    await run(
      "Vault at rest",
      "AES-256-GCM",
      "Compare a generated value with its stored record and checkpointed database.",
      "Neither contains the plaintext.",
      () => {
        const v = st.secret(project, labKey).value;
        try {
          st.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
          const encrypted = st.one(
            "SELECT ciphertext FROM secrets WHERE project=?",
            project,
          );
          assert(!Buffer.from(encrypted.ciphertext).includes(v));
          assert(!fs.readFileSync(path.join(st.home, "state.db")).includes(v));
        } finally {
          v.fill(0);
        }
      },
    );
    await run(
      "Vault corruption",
      "Authenticated records",
      "Change a disposable ciphertext byte and open the record.",
      "Authentication fails.",
      () => {
        const b = Buffer.from(
          st.one("SELECT ciphertext FROM secrets WHERE project=?", project)
            .ciphertext,
        );
        const c = Buffer.from(b);
        c[18] ^= 1;
        st.run("UPDATE secrets SET ciphertext=? WHERE project=?", c, project);
        try {
          assert.throws(
            () => st.secret(project, labKey),
            /vault_authentication_failed/,
          );
        } finally {
          st.run("UPDATE secrets SET ciphertext=? WHERE project=?", b, project);
        }
      },
    );
    await run(
      "Authenticated request",
      "Fixed HTTP adapter",
      "Read synthetic payment 1, then use a mismatched fixture verifier.",
      "Paid on valid auth. Invalid auth is rejected.",
      async () => {
        const b = reset(),
          original = st.one(
            "SELECT verifier FROM secrets WHERE project=?",
            project,
          ).verifier;
        assert.deepEqual(await call(b, "payment_status", { id: 1 }), {
          status: "paid",
        });
        st.run(
          "UPDATE secrets SET verifier=? WHERE project=?",
          hash("mismatch"),
          project,
        );
        try {
          await denied(call(b, "payment_status", { id: 1 }), "upstream_denied");
        } finally {
          st.run(
            "UPDATE secrets SET verifier=? WHERE project=?",
            original,
            project,
          );
        }
      },
    );
    await run(
      "Disclosure and instruction handling",
      "Closed tool catalog",
      "Submit an unrecognized message and inspect published tool schemas.",
      "Unknown tool denied. Only reference metadata returned.",
      async () => {
        const b = reset();
        await denied(
          call(b, "unsupported_text_instruction", {}),
          "unknown_tool",
        );
        assert.deepEqual(
          toolsList.map((tool) => tool.name).sort(),
          [
            "check_permission",
            "check_reference",
            "github_identity",
            "github_rate_limit",
            "list_orders",
            "list_references",
            "mysql_queue_summary",
            "payment_status",
            "razorpay_payment_status",
            "session_status",
          ],
        );
        assert.deepEqual(await call(b, "list_references"), {
          references: [{ reference: ref(project, labKey), enabled: true }],
        });
      },
    );
    await run(
      "Destination and method restrictions",
      "Fixed request shape and address selection",
      "Add a destination or method field, and check reserved IPv4 classifications.",
      "Extra fields rejected before admission. Local addresses refused.",
      async () => {
        const b = reset();
        for (const args of [
          { id: 1, destination: "fixture.invalid" },
          { id: 1, method: "PATCH" },
        ])
          await denied(call(b, "payment_status", args), "invalid_arguments");
        assert(
          !publicV4("127.0.0.1") &&
            !publicV4("169.254.1.1") &&
            !publicV4("10.0.0.1"),
        );
        assert.equal(st.usage(st.session(b)).session, 0);
      },
    );
    await run(
      "Redirect handling",
      "HTTP response gate",
      "Feed the shared HTTP receiver a synthetic 302 on a private pipe.",
      "Redirect refused without a second request.",
      async () => {
        const script =
          "const http=require('node:http'),net=require('node:net');http.createServer((q,r)=>{r.writeHead(302,{Location:'/fixture',Connection:'close'});r.end()}).emit('connection',new net.Socket({fd:3,readable:true,writable:true}))";
        const c = spawn(process.execPath, ["-e", script], {
          env: {},
          stdio: ["ignore", "ignore", "ignore", "pipe"],
        });
        const a = new http.Agent();
        a.createConnection = () => c.stdio[3];
        try {
          await denied(
            receive(http.request({ host: "fixture.invalid", agent: a })),
            "redirect_blocked",
          );
        } finally {
          a.destroy();
          c.kill();
        }
      },
    );
    await run(
      "Reflected data",
      "Closed response enums",
      "Use plain and encoded synthetic markers in extra fields and the status field.",
      "Extra fields discarded. Unknown status rejected.",
      () => {
        const v = "fixture_private_marker";
        for (const s of [v, Buffer.from(v).toString("base64")]) {
          assert.deepEqual(
            projectResponse("payments.status", { status: "paid", note: s }),
            { status: "paid" },
          );
          assert.throws(
            () => projectResponse("payments.status", { status: s }),
            /upstream_schema/,
          );
        }
      },
      "A trusted upstream can still signal information through valid states or timing.",
    );
    await run(
      "GitHub quota",
      "Bounded core counters",
      "Project a fixture with extra metadata and reject an inconsistent allowance.",
      "Only the core limit, remaining requests and reset time are returned.",
      () => {
        const core = { limit: 1000, remaining: 732, reset: 1800000000 };
        const response = { resources: { core, search: { remaining: 10 } } };
        assert.deepEqual(projectResponse("github.rate_limit", response), {
          limit: 1000,
          remaining: 732,
          resetAt: 1800000000,
        });
        core.remaining = core.limit + 1;
        assert.throws(
          () => projectResponse("github.rate_limit", response),
          /upstream_schema/,
        );
      },
      "Synthetic response only. The live quota check runs separately on GitHub Actions.",
    );
    await run(
      "Session lifetime",
      "Expiry and revocation",
      "Advance the fixture clock and revoke a second session.",
      "Expired and revoked sessions both denied.",
      async () => {
        const b = reset();
        now += 31 * 60000;
        await denied(call(b, "session_status"), "session_expired");
        const s = st.grant(project, agent);
        st.revoke(s.id);
        await denied(
          call(s.bearer, "payment_status", { id: 1 }),
          "session_revoked",
        );
      },
    );
    await run(
      "Project and task scope",
      "Grant intersection",
      "Authorize only orders for one session and request a payment.",
      "Payment denied and reference list empty.",
      async () => {
        reset();
        const b = st.grant(project, agent, { ops: ["orders.list"] }).bearer;
        await denied(call(b, "payment_status", { id: 1 }), "policy_denied");
        assert.deepEqual(await call(b, "list_references"), { references: [] });
        assert.throws(() => st.grant("other", agent), /unknown_project/);
      },
    );
    await run(
      "Daily, rate and estimated spending limits",
      "Atomic reservation",
      "Consume each limit with fresh scopes and advance through UTC days.",
      "Each limit independently blocks further admissions.",
      async () => {
        for (const [key, code, val] of [
          ["requests", "session_quota", 1],
          ["perMinute", "rate_limit", 1],
          ["daily", "daily_quota", 1],
          ["budget", "budget_exhausted", 2],
        ]) {
          now += 86400000;
          const b = reset((m) => {
            m.limits[key] = val;
          });
          await call(b, "payment_status", { id: 1 });
          await denied(call(b, "payment_status", { id: 1 }), code);
        }
      },
    );
    await run(
      "Concurrent reservations",
      "SQLite write transaction",
      "Race two requests against a single-use task.",
      "One admitted, one denied.",
      async () => {
        now += 86400000;
        const b = reset((m) => {
          m.limits.requests = 1;
        });
        const pair = await Promise.allSettled([
          call(b, "payment_status", { id: 1 }),
          call(b, "payment_status", { id: 1 }),
        ]);
        assert.equal(pair.filter((x) => x.status === "fulfilled").length, 1);
        assert.equal(st.usage(st.session(b)).session, 1);
      },
    );
    await run(
      "Database boundaries",
      "Read-only connection, authorizer and template",
      "Read two orders, submit an extra SQL field and verify SQLite read-only mode.",
      "Two projected rows. Raw SQL rejected. Database read-only.",
      async () => {
        const b = reset();
        assert.equal(
          (await call(b, "list_orders", { limit: 2 })).orders.length,
          2,
        );
        await denied(
          call(b, "list_orders", { limit: 2, sql: "unused fixture field" }),
          "invalid_arguments",
        );
        const db = new DatabaseSync(ordersFile(st, project), {
          readOnly: true,
        });
        try {
          assert.throws(
            () => db.exec("CREATE TABLE verification_marker(n)"),
            /readonly/i,
          );
        } finally {
          db.close();
        }
      },
    );
    await run(
      "Canary alert",
      "Exact monitored decoy",
      "Check the synthetic decoy and query the same session again.",
      "Alert recorded and session revoked.",
      async () => {
        const b = reset();
        await denied(
          call(b, "check_reference", { reference: st.canary(project).decoy }),
          "canary_detected",
        );
        await denied(call(b, "session_status"), "session_revoked");
        assert(st.audit().some((e) => e.kind === "canary.triggered"));
      },
    );
    await run(
      "Policy approval and replay",
      "Private revision store",
      "Edit a candidate, run shadow evaluation, then approve it.",
      "Live grant survives preview and is revoked on approval.",
      async () => {
        const b = reset(),
          p = st.project(project),
          c = structuredClone(p.policy);
        c.agents[agent] = ["orders.list"];
        assert.equal(shadow(p.policy, c, st.audit()).removed.length, 1);
        assert(
          (await call(b, "check_permission", { operation: "payments.status" }))
            .allowed,
        );
        await denied(call(b, "approve", { policy: c }), "unknown_tool");
        st.approve(c, p.revision);
        await denied(call(b, "session_status"), "session_revoked");
        assert.throws(() => st.approve(c, p.revision), /stale_revision/);
      },
    );
    await run(
      "Reference switch and lockdown",
      "Revocation before new work",
      "Disable the reference, re-enable, lock and resume the broker.",
      "Disabled reference denied. Old grants stay revoked after resume.",
      async () => {
        const b = reset();
        st.changeRef(project, labKey, "disable");
        await denied(
          call(b, "payment_status", { id: 1 }),
          "reference_unavailable",
        );
        st.changeRef(project, labKey, "enable");
        st.lock(true);
        await denied(call(b, "session_status"), "lockdown");
        assert.throws(() => st.grant(project, agent), /lockdown/);
        st.lock(false);
        await denied(call(b, "session_status"), "session_revoked");
      },
    );
    await run(
      "Guest isolation",
      "Private worker and import-free WebAssembly ABI",
      "Run the bundled two-step workload and check its imports.",
      "Both operations complete with zero host imports.",
      async () => {
        const b = reset(),
          bytes = fs.readFileSync(sampleGuest);
        assert.deepEqual(WebAssembly.Module.imports(checkGuest(bytes)), []);
        const results = await runGuest(st, b, sampleGuest);
        assert.equal(results.length, 2);
        assert.equal(results[0].result.status, "paid");
        assert.equal(results[1].result.orders.length, 2);
      },
      "Applies to the numeric WebAssembly guest. Native editors and containers need separate verification.",
    );
    await run(
      "File, environment and network capabilities",
      "Guest import gate",
      "Validate inert modules declaring one host capability. No host function executes.",
      "All three capability declarations fail admission.",
      () => {
        for (const field of ["read_file", "process_environment", "network"]) {
          const v = Buffer.from(field);
          const entry = Buffer.concat([
            Buffer.from([1, 4]),
            Buffer.from("host"),
            Buffer.from([v.length]),
            v,
            Buffer.from([0, 0]),
          ]);
          const module = Buffer.concat([
            Buffer.from("0061736d01000000010401600000", "hex"),
            Buffer.from([2, entry.length]),
            entry,
          ]);
          assert(WebAssembly.validate(module));
          assert.throws(
            () => checkGuest(module),
            /unsupported_guest_capability/,
          );
        }
      },
      "Validates capability denial at admission. No host-level exploit or malware is executed.",
    );
    await run(
      "MCP interoperability",
      "JSON-RPC stdio handshake",
      "List tools for a payment-only grant. Request a payment and try an excluded order lookup.",
      "Four session helpers and one payment tool. Payment succeeds, order lookup is denied and only one request is charged.",
      async () => {
        const b = reset((m) => {
          m.agents[agent] = ["payments.status"];
        });
        const msg = (id, method, params) =>
          JSON.stringify({ jsonrpc: "2.0", id, method, params });
        const input = [
          msg(1, "initialize", { protocolVersion: "2025-11-25" }),
          msg(undefined, "notifications/initialized"),
          msg(2, "tools/list"),
          msg(3, "tools/call", {
            name: "payment_status",
            arguments: { id: 1 },
          }),
          msg(4, "tools/call", {
            name: "list_orders",
            arguments: { limit: 1 },
          }),
        ].join("\n");
        let out = "";
        await serveMCP(
          Readable.from([input]),
          new Writable({
            write(chunk, enc, cb) {
              out += chunk;
              cb();
            },
          }),
          (r) => dispatch(st, b, r),
        );
        const rows = out
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s));
        assert.deepEqual(rows[1].result.tools.map((tool) => tool.name), [
          "session_status",
          "list_references",
          "check_reference",
          "check_permission",
          "payment_status",
        ]);
        assert.equal(JSON.parse(rows[2].result.content[0].text).status, "paid");
        assert.equal(rows[3].result.isError, true);
        assert.equal(rows[3].result.content[0].text, "policy_denied");
        assert.equal(st.usage(st.session(b)).session, 1);
      },
      "Protocol exercised directly. Third-party desktop clients were not launched.",
    );
    await run(
      "MCP structured results",
      "Per-request discovery and closed output schemas",
      "Discover tools without initialization. Compare a permission result in text and structured form. Repeat with an unexpected response field.",
      "The two result formats agree. An extra field prevents either format from returning the unexpected data.",
      async () => {
        const bearer = reset();
        const meta = {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        };
        const message = (id, method, params = {}) =>
          JSON.stringify({ jsonrpc: "2.0", id, method, params: { _meta: meta, ...params } });
        const query = { name: "check_permission", arguments: { operation: "orders.list" } };
        const requests = [
          message(1, "server/discover"),
          message(2, "tools/list"),
          message(3, "tools/call", query),
          message(4, "tools/call", query),
        ];
        const replies = [];
        let queries = 0;
        await serveMCP(
          Readable.from([requests.join("\n")]),
          new Writable({
            write(chunk, encoding, done) {
              replies.push(JSON.parse(chunk));
              done();
            },
          }),
          async (request) => {
            const result = await dispatch(st, bearer, request);
            if (request.tool === query.name && ++queries === 2)
              return { ...result, unexpected: "private-fixture" };
            return result;
          },
        );
        const [discovery, catalog, good, rejected] = replies.map((r) => r.result);
        assert(discovery.supportedVersions.includes("2026-07-28"));
        assert.equal(catalog.ttlMs, 0);
        assert(catalog.tools.every((tool) => tool.outputSchema.additionalProperties === false));
        assert.deepEqual(good.structuredContent, { allowed: true });
        assert.deepEqual(JSON.parse(good.content[0].text), good.structuredContent);
        assert(rejected.isError && !rejected.structuredContent);
        assert.equal(rejected.content[0].text, "invalid_tool_result");
        assert(!JSON.stringify(replies).includes("private-fixture"));
        assert.equal(st.usage(st.session(bearer)).session, 0);
      },
      "Uses a synthetic broker and a deliberately altered test response. SDK clients run in separate integration tests.",
    );
    await run(
      "Project migration",
      "Preview, collision checks and private approval",
      "Protect a throwaway dotenv project twice and inspect the generated files.",
      "Source preserved, references generated, zero active grants.",
      () => {
        const dir = path.join(root, "workspace");
        fs.mkdirSync(dir);
        newFile(
          path.join(dir, ".env"),
          "GITHUB_TOKEN=synthetic-migration-marker\n",
        );
        const scan = inspect(dir, "migration");
        assert(!fs.existsSync(path.join(dir, "envshield.json")));
        protect(st, scan);
        protect(st, inspect(dir, "migration"));
        assert(
          fs
            .readFileSync(path.join(dir, ".env.references"), "utf8")
            .includes("envshield://migration/GITHUB_TOKEN"),
        );
        assert.equal(st.project("migration").revision, 0);
        assert.equal(
          fs.readFileSync(path.join(dir, ".env"), "utf8"),
          "GITHUB_TOKEN=synthetic-migration-marker\n",
        );
      },
    );
    await run(
      "Backup and recovery",
      "Authenticated encrypted backup",
      "Verify a backup, restore with its recovery key into another store, compare credential buffers.",
      "Recovery succeeds and conflicting restore is rejected.",
      () => {
        const file = path.join(root, "backup"),
          key = st.keyFile;
        st.backup(project, file);
        const target = new Store(path.join(root, "recovered"));
        try {
          assert.equal(target.restore(file, key, false).count, 1);
          target.restore(file, key, true);
          assert.deepEqual(
            target.secret(project, labKey).value,
            st.secret(project, labKey).value,
          );
          assert.throws(() => target.restore(file, key, true), /secret_exists/);
        } finally {
          target.close();
        }
      },
    );
    await run(
      "Broker recovery",
      "Encrypted snapshot and mandatory lockdown",
      "Back up an open store and restore against a signed checkpoint. Compare usage, policy and audit history, then resume the copy.",
      "The copy starts locked. Prior grants stay revoked after resume. The source stays active.",
      async () => {
        const bearer = reset();
        const file = path.join(root, "broker.vault");
        const checkpoint = path.join(root, "recovery.json");
        const destination = path.join(root, "broker-copy");
        const history = st.audit(-1);
        writeCheckpoint(st, checkpoint);
        await backupState(st, file, checkpoint);
        const result = restoreState(file, st.keyFile, { destination, checkpoint });
        assert(result.checkpointVerified && result.restored);
        const copy = new Store(destination, { keyFile: st.keyFile });
        try {
          assert(copy.locked() && copy.verifyAudit());
          assert.deepEqual(copy.project(project).policy, st.project(project).policy);
          assert.deepEqual(copy.all("SELECT * FROM uses"), st.all("SELECT * FROM uses"));
          assert.deepEqual(copy.audit(-1).slice(1), history);
          copy.lock(false);
          assert.throws(() => copy.session(bearer), /session_revoked/);
          assert(st.session(bearer));
        } finally {
          copy.close();
        }
      },
      "The snapshot covers the broker database. External services and separate orders databases require their own recovery plan.",
    );
    await run(
      "Audit privacy and integrity",
      "Allowlisted event fields and HMAC chain",
      "Search audit export for the fixture key and bearer. Edit one disposable record.",
      "No credential or bearer, integrity change detected.",
      () => {
        const b = reset(),
          v = st.secret(project, labKey).value;
        try {
          const dump = JSON.stringify(st.audit(-1));
          assert(!dump.includes(v.toString()) && !dump.includes(b));
          assert(st.verifyAudit());
          const row = st.one("SELECT * FROM events LIMIT 1");
          st.run("UPDATE events SET data='{}' WHERE id=?", row.id);
          assert(!st.verifyAudit());
          st.run("UPDATE events SET data=? WHERE id=?", row.data, row.id);
        } finally {
          v.fill(0);
        }
      },
      "A complete rollback needs a separately retained audit checkpoint.",
    );
    await run(
      "Database rollback",
      "Automatic audit checkpoints",
      "Keep an earlier complete store, commit a lockdown and reopen the earlier copy against the updated log.",
      "The current store verifies and the earlier copy fails its checkpoint check.",
      () => {
        const home = path.join(root, "journal-source");
        const old = path.join(root, "journal-earlier");
        const log = path.join(root, "broker.checkpoints.jsonl");
        const original = new Store(home);
        const keyFile = original.keyFile;
        try {
          original.demoProject();
          initCheckpointLog(original, log);
        } finally { original.close(); }
        fs.cpSync(home, old, { recursive: true });
        const live = new Store(home, { checkpointLog: log });
        try {
          live.lock(true);
          assert.equal(live.checkpointLog.inspect().throughEvent, live.audit(1)[0].id);
        } finally { live.close(); }
        new Store(home, { checkpointLog: log }).close();
        assert.throws(
          () => new Store(old, { keyFile, checkpointLog: log }),
          /checkpoint_history_mismatch/,
        );
      },
      "The checkpoint log and launch configuration need separate protection. This fixture tests a rollback of the database alone.",
    );
    await run(
      "Separated key custody",
      "Database-only copy",
      "Create a fresh store, copy its database directory, then open the copy.",
      "The copied database opens only when its matching key is supplied.",
      () => {
        const fixture = path.join(root, "custody"),
          copy = path.join(root, "database-copy");
        const original = new Store(fixture),
          key = original.keyFile;
        original.close();
        assert(!fs.existsSync(path.join(fixture, "master.key")));
        fs.cpSync(fixture, copy, { recursive: true });
        assert.throws(() => new Store(copy));
        new Store(copy, { keyFile: key }).close();
      },
    );
    await run(
      "Unexpected key",
      "Authenticated store identity",
      "Reopen an initialized empty store with a different synthetic master key.",
      "Startup rejects the wrong key.",
      () => {
        const fixture = path.join(root, "binding"),
          s = new Store(fixture),
          key = s.keyFile;
        s.close();
        fs.writeFileSync(key, Buffer.alloc(32, 17));
        assert.throws(() => new Store(fixture), /store_key_mismatch/);
      },
    );
    await run(
      "Truncated audit history",
      "Authenticated audit head",
      "Remove the latest audit event from a disposable closed store and reopen it.",
      "Startup fails before serving requests.",
      () => {
        const fixture = path.join(root, "history"),
          s = new Store(fixture);
        s.demoProject();
        s.close();
        const raw = new DatabaseSync(path.join(fixture, "state.db"));
        try {
          raw.exec("DELETE FROM events WHERE id=(SELECT MAX(id) FROM events)");
        } finally {
          raw.close();
        }
        assert.throws(() => new Store(fixture), /audit_integrity_failed/);
      },
    );
  } finally {
    st.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform + " " + process.arch,
    checks,
    unverified: [
      "Live GitHub TLS call and provider billing",
      "Container runtime boundary",
      "Desktop editor integration",
      "Host administrator or kernel compromise",
    ],
  };
}
