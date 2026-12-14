import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-receipt-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "state");
  const file = path.join(root, "snapshot.receipt");
  const env = { ENVSHIELD_HOME: home, HOME: root };
  function run(...args) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args], {
      env, cwd: root, encoding: "utf8", timeout: 8000,
    });
    assert.equal(status, 0, stderr);
    return stdout;
  }
  function fail(reason, ...args) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args], {
      env, cwd: root, encoding: "utf8", timeout: 8000,
    });
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, reason);
    assert(!stderr.includes("ES1-"));
  }
  return { home, file, env, root, run, fail };
}

test("paper receipt verifies the original prefix after later events and exposes only the event and tag", t => {
  const { run, fail, root, file } = setup(t);
  run("demo-setup");
  const point = path.join(root, "signed.json");
  run("checkpoint", point);
  const record = JSON.parse(fs.readFileSync(point));
  const code = run("checkpoint-receipt");
  assert.match(code, /^ES1-2-[a-f0-9]{8}(-[a-f0-9]{8}){7}\n$/);
  assert.equal(code.trim().split("-").slice(2).join(""), record.tag);
  assert.equal(run("checkpoint-receipt", "--out", file), "");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fail(/output_exists/, "checkpoint-receipt", "--out", file);
  assert.equal(fs.readFileSync(file, "utf8"), code);
  run("lockdown");
  fs.writeFileSync(file, code.toUpperCase().trim() + "\r\n");
  assert.deepEqual(JSON.parse(run("check-receipt", "--input", file)),
    { verified: true, throughEvent: 2, currentEvent: 3, laterEvents: 1 });
  assert.deepEqual(JSON.parse(run("check-receipt", "--input", file, "--checkpoint", point)).throughEvent, 2);
  fail(/retained_checkpoint_required/, "check-retention", "--checkpoint-log", point);
});

test("a saved receipt rejects joint rollback and an alternate history at the same event", t => {
  const { root, run, fail, home, file, env } = setup(t);
  const log = path.join(root, "audit.jsonl");
  run("demo-setup");
  run("init-checkpoint-log", log);
  env.ENVSHIELD_CHECKPOINT_LOG = log;
  const db = path.join(home, "state.db");
  const oldDb = fs.readFileSync(db), oldLog = fs.readFileSync(log);
  run("lockdown");
  run("checkpoint-receipt", "--out", file);
  fs.writeFileSync(log, oldLog);
  fail(/checkpoint_log_behind/, "check-receipt", "--input", file);
  fail(/checkpoint_log_behind/, "checkpoint-receipt");
  assert.deepEqual(fs.readFileSync(log), oldLog);
  fs.writeFileSync(db, oldDb);
  fail(/checkpoint_history_mismatch/, "check-receipt", "--input", file);
  run("grant", "--cap", "1");
  assert.equal(JSON.parse(run("doctor")).checkpointLog.currentEvent, 3);
  fail(/invalid_checkpoint/, "check-receipt", "--input", file);
});

test("empty history, wrong store, malformed inputs and missing state are distinguished", t => {
  const { root, home, file, run, fail } = setup(t);
  fail(/file_or_directory_missing/, "checkpoint-receipt");
  assert(!fs.existsSync(home));
  run("init");
  run("checkpoint-receipt", "--out", file);
  assert.equal(JSON.parse(run("check-receipt", "--input", file)).throughEvent, 0);
  const other = path.join(root, "other");
  run("init", "--home", other);
  fail(/invalid_checkpoint/, "check-receipt", "--input", file, "--home", other);
  fail(/interactive_receipt_or_input_required/, "check-receipt");
  fail(/invalid_receipt_options/, "check-receipt", "ES1-ignored");
  fail(/invalid_receipt_options/, "checkpoint-receipt", "--apply");
  const code = fs.readFileSync(file, "utf8");
  for (const invalid of [code.trim() + "x", code.replace("-0-", "-01-"),
    code.replace("-0-", "-9007199254740992-"), code.trim().slice(0, -1)]) {
    fs.writeFileSync(file, invalid);
    fail(/invalid_receipt/, "check-receipt", "--input", file);
  }
  fs.writeFileSync(file, code);
  fs.chmodSync(file, 0o644);
  fail(/private_file_required/, "check-receipt", "--input", file);
});
