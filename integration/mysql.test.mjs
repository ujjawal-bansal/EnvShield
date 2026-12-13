import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import mysql from "mysql2/promise";
import { Store } from "../src/store.mjs";
import { makeServer, writeGrant } from "../src/server.mjs";
import { agentCall } from "../src/client.mjs";
import { inspect, protect } from "../src/protect.mjs";
import { token } from "../src/common.mjs";
import { createEnvShieldClient } from "envshield-local";

// Never start or connect to an installed service. Use a short private socket
// path so this also fits the macOS Unix socket limit.
test("read only the QueueLite aggregate over a disposable MySQL socket", async t => {
  const root = fs.mkdtempSync("/tmp/es-mysql-");
  const socketPath = path.join(root, "db.sock");
  const args = ["--no-defaults", "--datadir=" + root + "/db", "--socket=" + socketPath,
    "--pid-file=" + root + "/db.pid", "--skip-networking", "--mysqlx=OFF",
    "--secure-file-priv=NULL", "--skip-log-bin", "--innodb-buffer-pool-size=32M",
    "--tmpdir=" + root];
  const opts = { cwd: root, env: { PATH: process.env.PATH, HOME: root }, stdio: "pipe" };
  const original = process.env.ENVSHIELD_MYSQL_SOCKET;
  let child, closed, admin, reader, store, server;
  t.after(async () => {
    if (original === undefined) delete process.env.ENVSHIELD_MYSQL_SOCKET;
    else process.env.ENVSHIELD_MYSQL_SOCKET = original;
    if (server?.listening) await new Promise(done => server.close(done));
    store?.close();
    reader?.destroy();
    admin?.destroy();
    if (child) {
      child.kill("SIGTERM");
      const stop = setTimeout(() => child.kill("SIGKILL"), 10000);
      await closed;
      clearTimeout(stop);
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  execFileSync("mysqld", [...args, "--initialize-insecure"], { ...opts, timeout: 60000 });
  child = spawn("mysqld", args, opts);
  closed = once(child, "close");
  let startup = "";
  child.stderr.on("data", chunk => { if (!admin) startup += chunk; });
  for (let i = 0; i < 200 && !admin && child.exitCode === null; i++) {
    try { admin = await mysql.createConnection({ socketPath, user: "root", connectTimeout: 1000 }); }
    catch { await delay(100); }
  }
  assert(admin, startup.slice(-1000));
  const password = token();
  await admin.query("CREATE DATABASE queuelite");
  await admin.query("USE queuelite");
  await admin.query("CREATE TABLE queue (patient VARCHAR(50), state VARCHAR(10), queued_at DATETIME NOT NULL)");
  await admin.query("CREATE VIEW envshield_waiting AS SELECT queued_at FROM queue WHERE state = 'waiting'");
  await admin.query("CREATE USER 'es_reader'@'localhost' IDENTIFIED BY ?", [password]);
  await admin.query("GRANT SELECT ON queuelite.envshield_waiting TO 'es_reader'@'localhost'");
  reader = await mysql.createConnection({ socketPath, user: "es_reader", password, database: "queuelite" });
  await assert.rejects(reader.query("SELECT patient FROM queue"), { code: "ER_TABLEACCESS_DENIED_ERROR" });

  const cwd = path.join(root, "QueueLite");
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, ".env"),
    "MYSQL_QUEUE_DSN=mysql://es_reader:" + password + "@localhost/queuelite\n", { mode: 0o600 });
  process.env.ENVSHIELD_MYSQL_SOCKET = socketPath;
  store = new Store(path.join(root, "broker"));
  const scan = inspect(cwd, "queuelite");
  protect(store, scan);
  assert.deepEqual(scan.candidate.agents["developer-agent"], ["mysql.queue_summary"]);
  store.approve(scan.candidate, 0);
  const grant = writeGrant(store, "queuelite", "developer-agent", { cap: 2 });
  server = makeServer(store, { port: 0, ticket: token() });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const client = createEnvShieldClient({ sessionFile: grant.file, port });
  const { bearer } = JSON.parse(fs.readFileSync(grant.file));
  const call = (args = {}) => agentCall(port, bearer, { tool: "mysql_queue_summary", args });
  await assert.rejects(call({ sql: "unused" }), /invalid_arguments/);
  assert.deepEqual(await call(), { waitingCount: 0, averageWaitMinutes: 0 });
  await admin.query(`INSERT INTO queue VALUES
    ('fixture-one', 'waiting', UTC_TIMESTAMP() - INTERVAL 10 MINUTE),
    ('fixture-two', 'waiting', UTC_TIMESTAMP() - INTERVAL 20 MINUTE),
    ('fixture-three', 'served', UTC_TIMESTAMP() - INTERVAL 90 MINUTE)`);
  assert.deepEqual(await client.queueSummary(), { waitingCount: 2, averageWaitMinutes: 15 });
  assert.equal((await client.sessionStatus()).remaining.session, 0);
  await assert.rejects(call(), /session_quota/);
  store.revoke(grant.session);
  await assert.rejects(call(), /session_revoked/);
  assert(store.verifyAudit());
  for (const privateValue of [password, "fixture-one", socketPath])
    assert(!JSON.stringify(store.audit()).includes(privateValue));
});
