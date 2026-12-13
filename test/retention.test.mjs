import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { writeCheckpoint, verifyCheckpoint } from "../src/checkpoint.mjs";
import { initCheckpointLog } from "../src/checkpoint-log.mjs";
import { decodeCheckpoint } from "../src/retention.mjs";
import { Store } from "../src/store.mjs";

function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "es-retained-"));
  const home = path.join(base, "state"), file = path.join(base, "point.json");
  const store = new Store(home);
  t.after(() => {
    store.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  return { store, home, file, base };
}

test("custodian input accepts one canonical checkpoint and no extra fields", (t) => {
  const { store, file } = setup(t);
  writeCheckpoint(store, file);
  const bytes = fs.readFileSync(file);
  assert.equal(verifyCheckpoint(store, decodeCheckpoint(bytes)).event, 0);
  const original = JSON.parse(bytes);
  for (const delta of [
    { event: -1 }, { tag: null }, { note: "extra" }, { version: 2 },
    { store: "wrong" }, { signature: "0".repeat(64) }, { event: 1 },
  ]) {
    assert.throws(() => decodeCheckpoint(Buffer.from(JSON.stringify({ ...original, ...delta }) + "\n")));
  }
  assert.throws(() => decodeCheckpoint(Buffer.concat([bytes, bytes])));
  assert.throws(() => decodeCheckpoint(bytes.subarray(0, -1)));
  assert.throws(() => decodeCheckpoint(Buffer.alloc(513)), /too_large/);
  const cli = fileURLToPath(new URL("../bin/retain-checkpoint.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "/unused"], { input: Buffer.alloc(513) });
  assert.equal(result.status, 1);
  assert.match(result.stderr.toString(), /retained_record_too_large/);
});

test("broker checks the retained MAC and audit prefix after a local rollback", (t) => {
  const { store, home, file, base } = setup(t);
  store.demoProject();
  const backup = path.join(base, "old");
  fs.mkdirSync(backup, { mode: 0o700 });
  store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  fs.copyFileSync(path.join(home, "state.db"), path.join(backup, "state.db"));
  store.lock(true);
  writeCheckpoint(store, file);
  const c = decodeCheckpoint(fs.readFileSync(file));
  assert.equal(verifyCheckpoint(store, c).event, c.event);
  assert.throws(() => verifyCheckpoint(store, { ...c, tag: "f".repeat(64) }), /invalid_checkpoint/);
  const old = new Store(backup, { keyFile: store.keyFile });
  try {
    assert.throws(() => verifyCheckpoint(old, c), /checkpoint_history_mismatch/);
  } finally { old.close(); }
});

test("a private folder under the broker account cannot count as separate custody", (t) => {
  const { store, home, base } = setup(t);
  const checkpointLog = path.join(base, "local.jsonl");
  const retainedDir = fs.realpathSync(base);
  initCheckpointLog(store, checkpointLog);
  const before = fs.readFileSync(checkpointLog);
  store.lock(true);
  assert.throws(() => new Store(home, { retainedDir }), /retention_requires_checkpoint_log/);
  assert.throws(() => new Store(home, { checkpointLog, retainedDir }), /separate_custodian_required/);
  const alias = path.join(base, "alias");
  fs.symlinkSync(retainedDir, alias);
  assert.throws(() => new Store(home, { checkpointLog, retainedDir: alias }), /canonical_retention/);
  assert.deepEqual(fs.readFileSync(checkpointLog), before);
});

test("retention monitoring fails without a custodian and leaves a lagging log untouched", t => {
  const { store, home, base } = setup(t);
  const log = path.join(base, "local.jsonl");
  const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
  initCheckpointLog(store, log);
  const before = fs.readFileSync(log);
  store.lock(true);
  for (const [args, reason] of [
    [[], /checkpoint_log_required/],
    [["--checkpoint-log", log], /retained_checkpoint_required/],
    [["--checkpoint-log", log, "--retained-dir", fs.realpathSync(base)], /separate_custodian_required/],
    [["--local-only"], /unexpected_local_only/],
    [["--apply"], /invalid_retention_check/],
  ]) {
    const result = spawnSync(process.execPath, [cli, "check-retention", ...args],
      { env: { ENVSHIELD_HOME: home }, timeout: 5000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr.toString(), reason);
    assert.equal(result.stdout.length, 0);
    assert.deepEqual(fs.readFileSync(log), before);
  }
});

test("the custodian pipe emits only the signed checkpoint from an existing store", (t) => {
  const { store, home, file, base } = setup(t);
  const log = path.join(base, "local.jsonl");
  const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, "export-checkpoint", ...args],
    { env: { ENVSHIELD_HOME: home }, timeout: 5000 });
  store.demoProject();
  const grant = store.grant("demo", "developer-agent");
  initCheckpointLog(store, log);
  writeCheckpoint(store, file);
  const result = run("--checkpoint-log", log);
  assert.equal(result.status, 0);
  assert.deepEqual(result.stdout, fs.readFileSync(file));
  assert(!result.stdout.includes(grant.bearer));
  assert(!result.stdout.includes(store.master));
  assert.equal(decodeCheckpoint(result.stdout).event, 3);
  for (const failed of [run(), run("--checkpoint-log", log, "--out", file)]) {
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout.length, 0);
  }
});
