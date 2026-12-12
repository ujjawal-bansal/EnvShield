import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Store } from "../src/store.mjs";
import { initCheckpointLog } from "../src/checkpoint-log.mjs";
import { backupState, restoreState } from "../src/state-backup.mjs";
import { dispatch } from "../src/broker.mjs";

const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
const runAsync = promisify(execFile);

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-checkpoints-"));
  const home = path.join(root, "broker"), file = path.join(root, "events.jsonl");
  const initial = new Store(home);
  const key = initial.keyFile;
  initCheckpointLog(initial, file);
  initial.close();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const open = () => new Store(home, { checkpointLog: file });
  const lines = () => fs.readFileSync(file, "utf8").trimEnd().split("\n");
  const env = { HOME: root, ENVSHIELD_HOME: home, ENVSHIELD_CHECKPOINT_LOG: file };
  const call = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], {
    env, timeout: 5000, encoding: "utf8", stdio: "pipe",
  }));
  return { root, home, file, key, open, lines, env, call };
}

test("only committed audit heads publish, including denials and completed operations", async (t) => {
  const { open, lines } = fixture(t);
  const store = open();
  try {
    assert.equal(lines().length, 1);
    assert.throws(() => store.transaction(() => {
      store.event("access.locked");
      throw Error("cancel transaction");
    }), /cancel transaction/);
    assert.equal(lines().length, 1);
    store.demoProject();
    const grant = store.grant("demo", "developer-agent");
    await dispatch(store, grant.bearer, { tool: "payment_status", args: { id: 1 } });
    await assert.rejects(
      dispatch(store, grant.bearer, { tool: "github_identity", args: {} }),
      /policy_denied/,
    );
    store.revoke(grant.id);
    assert.deepEqual(lines().map((line) => JSON.parse(line).event), [0, 2, 3, 4, 5, 6, 7]);
    assert(!lines().join("").includes(grant.bearer));
    assert(!lines().join("").includes(grant.id));
    assert(!lines().join("").includes("developer-agent"));
  } finally { store.close(); }
  const copy = open();
  try {
    assert.deepEqual(copy.checkpointLog.inspect(), { throughEvent: 7, currentEvent: 7 });
    assert.equal(lines().length, 7);
  } finally { copy.close(); }
});

test("an older valid database cannot issue a ticket or move the checkpoint back", (t) => {
  const { home, file, call, lines } = fixture(t);
  const db = path.join(home, "state.db");
  call("demo-setup");
  const old = fs.readFileSync(db);
  call("lockdown");
  const latest = lines();
  fs.writeFileSync(db, old);
  assert.throws(
    () => call("dashboard", "--port", "0"),
    (err) => err.status === 1 && err.stderr.includes("checkpoint_history_mismatch"),
  );
  assert(!fs.readdirSync(home).some((x) => x.endsWith(".ticket")));
  assert.deepEqual(lines(), latest);
  fs.unlinkSync(file);
  assert.throws(() => call("doctor"));
  assert(!fs.existsSync(file));
});

test("a broken chain, partial write, alternate store or invalid file is rejected", (t) => {
  const { root, home, file, lines, call, open } = fixture(t);
  call("demo-setup");
  call("lockdown");
  const [a, b, c] = lines();
  const valid = fs.readFileSync(file);
  for (const text of ["", a + "\n" + c + "\n", a + "\n" + b, a + "\n" + a + "\n",
    valid.toString().replace('"event":2', '"event":1'), valid + "{", valid + "x".repeat(600)]) {
    fs.writeFileSync(file, text);
    assert.throws(open, /invalid_checkpoint_log|incomplete_checkpoint_log/);
    assert.equal(fs.readFileSync(file, "utf8"), text);
  }
  fs.writeFileSync(file, valid);
  fs.chmodSync(file, 0o644);
  assert.throws(open, /private_checkpoint_log_required/);
  fs.chmodSync(file, 0o600);
  const link = path.join(root, "link");
  fs.linkSync(file, link);
  assert.throws(open, /private_checkpoint_log_required/);
  fs.unlinkSync(link);
  fs.symlinkSync(file, link);
  assert.throws(() => new Store(home, { checkpointLog: link }), { code: "ELOOP" });
  const other = path.join(root, "other");
  new Store(other).close();
  assert.throws(() => new Store(other, { checkpointLog: file }), /invalid_checkpoint_log/);
  assert.deepEqual(fs.readFileSync(file), valid);
});

test("a live writer refuses replacement, truncation and edits before its next transaction", (t) => {
  const { open, file, home } = fixture(t);
  const store = open();
  try {
    store.demoProject();
    const valid = fs.readFileSync(file);
    fs.truncateSync(file, 0);
    assert.throws(() => store.grant("demo", "developer-agent"), /checkpoint_log_replaced/);
    fs.writeFileSync(file, valid);
    fs.writeFileSync(file, valid.toString().replace('"event":2', '"event":3'));
    assert.throws(() => store.grant("demo", "developer-agent"), /checkpoint_log_changed/);
    fs.renameSync(file, file + ".old");
    fs.writeFileSync(file, valid, { mode: 0o600 });
    assert.throws(() => store.grant("demo", "developer-agent"), /checkpoint_log_replaced/);
    assert.equal(store.one("SELECT COUNT(*) AS n FROM sessions").n, 0);
    assert.throws(() => initCheckpointLog(store, path.join(home, "other")), /separate_storage/);
    assert.throws(() => initCheckpointLog(store, path.join(home + ".keys", "other")), /separate_storage/);
    assert.throws(() => initCheckpointLog(store, file), { code: "EEXIST" });
  } finally { store.close(); }
});

test("concurrent CLI writers publish a single increasing chain and a running store catches up", async (t) => {
  const { env, lines, call, open } = fixture(t);
  const observer = open();
  try {
    await Promise.all(Array.from({ length: 6 }, () =>
      runAsync(process.execPath, [cli, "lockdown"], { env, timeout: 15000 })));
    assert.deepEqual(observer.checkpointLog.inspect(), { throughEvent: 6, currentEvent: 6 });
    // Cross a read buffer boundary and verify every line again on restart.
    for (let i = 0; i < 60; i++) observer.lock(true);
    const events = lines().map((l) => JSON.parse(l).event);
    assert.equal(events[0], 0);
    assert.equal(events.at(-1), 66);
    assert(events.every((n, i) => !i || n > events[i - 1]));
    assert.deepEqual(call("doctor").checkpointLog, { throughEvent: 66, currentEvent: 66 });
  } finally { observer.close(); }
});

test("post-commit publication failure blocks the live broker until a verified restart", (t) => {
  const { open, lines } = fixture(t);
  const store = open();
  try {
    store.demoProject();
    const grant = store.grant("demo", "developer-agent");
    t.mock.method(store.checkpointLog, "publish", () => { throw Error("synthetic disk error"); });
    assert.throws(() => store.lock(true), /checkpoint_publication_failed_after_commit/);
    assert(store.locked());
    assert.throws(() => store.lock(false), /checkpoint_restart_required/);
    assert.throws(() => store.session(grant.bearer), /checkpoint_restart_required/);
    assert.equal(JSON.parse(lines().at(-1)).event, 3);
  } finally { store.close(); }
  const resumed = open();
  try {
    assert(resumed.locked() && resumed.verifyAudit());
    assert.equal(JSON.parse(lines().at(-1)).event, 4);
  } finally { resumed.close(); }
});

test("recovery verifies the current log without appending a staged restore event", async (t) => {
  const { open, lines, root, key, file, call } = fixture(t);
  const archive = path.join(root, "broker.vault");
  const destination = path.join(root, "copy");
  const store = open();
  try {
    store.demoProject();
    assert((await backupState(store, archive)).checkpointVerified);
    const before = lines();
    assert(call("restore-state", archive, "--recovery-key", key).checkpointVerified);
    assert(restoreState(archive, key, { checkpointLog: file, destination }).locked);
    assert.deepEqual(lines(), before);
    store.lock(true);
    const stale = path.join(root, "too-old");
    assert.throws(
      () => restoreState(archive, key, { checkpointLog: file, destination: stale }),
      /checkpoint_history_mismatch/,
    );
    assert(!fs.existsSync(stale));
  } finally { store.close(); }
});

test("log initialization is explicit and a configured log cannot bootstrap a missing store", (t) => {
  const { root, home, call, file } = fixture(t);
  const blank = path.join(root, "missing");
  assert.throws(() => call("init", "--home", blank));
  assert(!fs.existsSync(blank) && !fs.existsSync(blank + ".keys"));
  assert.throws(() => call("doctor", "--checkpoint", file), (e) =>
    e.stderr.includes("conflicting_checkpoint_sources"));
  assert.throws(() => call("doctor", "--checkpoint-log", ""), (e) =>
    e.stderr.includes("checkpoint_log_path_required"));
  const other = path.join(root, "second-log");
  const init = () => JSON.parse(execFileSync(process.execPath, [cli, "init-checkpoint-log", other], {
    env: { ENVSHIELD_HOME: home }, encoding: "utf8", stdio: "pipe", timeout: 5000,
  }));
  assert.equal(init().event, 0);
  assert.throws(init, (e) => e.stderr.includes("output_exists"));
  assert.equal(fs.statSync(other).mode & 0o777, 0o600);
});

test("loss of the separate log blocks grants while emergency lockdown still takes effect", (t) => {
  const { open, file } = fixture(t);
  const store = open();
  try {
    store.demoProject();
    store.grant("demo", "developer-agent");
    fs.unlinkSync(file);
    assert.throws(() => store.grant("demo", "developer-agent"), { code: "ENOENT" });
    assert.throws(() => store.lock(true), /checkpoint_publication_failed_after_commit/);
    assert(store.locked());
    assert.equal(store.one("SELECT count(*) n FROM sessions WHERE revoked=0").n, 0);
    assert.throws(() => store.lock(false), /checkpoint_restart_required/);
    assert(!fs.existsSync(file));
  } finally { store.close(); }
});
