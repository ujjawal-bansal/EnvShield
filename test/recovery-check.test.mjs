import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Store } from "../src/store.mjs";
import { initCheckpointLog } from "../src/checkpoint-log.mjs";
import { backupState } from "../src/state-backup.mjs";

const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));

async function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-drill-"));
  const home = path.join(root, "private");
  const log = path.join(root, "local.jsonl");
  const archive = path.join(root, "broker.vault");
  const store = new Store(home);
  t.after(() => {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  store.demoProject();
  const grant = store.grant("demo", "developer-agent");
  store.transaction(() => store.run("INSERT INTO workspaces VALUES(?,?)", "demo", "/private/old-workspace"));
  initCheckpointLog(store, log);
  await backupState(store, archive);
  const env = { HOME: root, TMPDIR: root, ENVSHIELD_HOME: home, ENVSHIELD_CHECKPOINT_LOG: log };
  const check = (...args) => JSON.parse(execFileSync(process.execPath,
    [cli, "check-recovery", archive, "--recovery-key", store.keyFile, ...args],
    { env, encoding: "utf8", timeout: 10000, stdio: "pipe" }));
  return { root, home, store, grant, archive, log, check };
}

const fails = (fn, reason) => assert.throws(fn,
  (e) => e.status === 1 && e.stdout === "" && reason.test(e.stderr));

test("a local rehearsal compares the active WAL without changing sessions or publishing", async (t) => {
  const { store, check, grant, log, root, archive } = await setup(t);
  const original = fs.readFileSync(log);
  const before = fs.readdirSync(root);
  const result = check("--local-only");
  assert.equal(result.scope, "local-only");
  assert.equal(result.throughEvent, 3);
  assert.equal(result.retainedThroughEvent, null);
  assert(result.brokerDataMatched && result.rehearsalLocked &&
    result.inheritedSessionsRevoked && result.workspacePathsCleared && !result.restored);
  for (const value of [grant.bearer, grant.id, root, "demo", "old-workspace", "developer-agent"])
    assert(!JSON.stringify(result).includes(value));
  assert.equal(store.session(grant.bearer).id, grant.id);
  assert.equal(store.one("SELECT count(*) n FROM workspaces").n, 1);
  assert(!store.locked());
  assert.deepEqual(fs.readFileSync(log), original);
  assert.deepEqual(fs.readdirSync(root), before);
  const encrypted = fs.readFileSync(archive);
  fails(() => check("--local-only", "--out", archive), /output_exists/);
  assert.deepEqual(fs.readFileSync(archive), encrypted);
});

test("strict rehearsal never quietly drops a custodian or creates a missing broker", async (t) => {
  const { root, check } = await setup(t);
  const blank = path.join(root, "absent");
  fails(() => check(), /retained_checkpoint_required/);
  fails(() => check("--apply", "--local-only"), /invalid_recovery_check/);
  fails(() => check("--local-only", "--retained-dir", root), /retention_cannot_be_ignored/);
  fails(() => check("--local-only", "--home", blank), /file_or_directory_missing/);
  assert(!fs.existsSync(blank) && !fs.existsSync(blank + ".keys"));
});

test("same signed event count cannot hide a missing project in the archive", async (t) => {
  const { check, store } = await setup(t);
  store.transaction(() => store.create("late-project"));
  assert.equal(store.audit(1)[0].id, 3);
  fails(() => check("--local-only"), /recovery_state_mismatch/);
});

test("recovery checks refuse a lagging local log and leave it untouched", async (t) => {
  const { store, log, root, home } = await setup(t);
  const original = fs.readFileSync(log);
  store.lock(true);
  const newer = path.join(root, "newer.vault");
  await backupState(store, newer);
  fails(() => execFileSync(process.execPath, [cli, "check-recovery", newer, "--local-only",
    "--recovery-key", store.keyFile, "--home", home, "--checkpoint-log", log],
    { env: { HOME: root, TMPDIR: root }, encoding: "utf8", timeout: 10000, stdio: "pipe" }),
    /checkpoint_log_behind/);
  assert.deepEqual(fs.readFileSync(log), original);
});
