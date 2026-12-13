// Container-only drill. The setup process owns a fresh tmpfs. All broker and
// custodian commands run without root under different UIDs and one shared GID.
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

test("separate custody detects rollback of both broker files and survives recovery", () => {
  assert.equal(process.env.ENVSHIELD_RETENTION_DRILL, "disposable");
  assert.equal(process.getuid(), 0);
  const broker = 21001, custodian = 21002, group = 21003;
  const base = "/drill/broker", dir = "/drill/retained";
  fs.mkdirSync(base, { mode: 0o700 });
  fs.mkdirSync(dir, { mode: 0o750 });
  fs.chownSync(base, broker, group);
  fs.chownSync(dir, custodian, group);

  const run = (uid, args, { env = {}, input, failure } = {}) => {
    const child = spawnSync(process.execPath, args, {
      uid, gid: group, input, env, timeout: 10000, encoding: "utf8",
    });
    assert.ifError(child.error);
    assert.equal(child.status, failure ? 1 : 0, child.stderr);
    if (failure) assert.match(child.stderr, failure);
    return child.stdout;
  };
  const env = { TMPDIR: base, ENVSHIELD_HOME: base + "/state" };
  const cli = (args, failure) => run(broker, ["bin/envshield.mjs", ...args], { env, failure });
  const keep = (input, failure) =>
    run(custodian, ["bin/retain-checkpoint.mjs", dir], { input, failure });
  const script = (uid, code) => run(uid, ["-e", 'const fs=require("node:fs"),assert=require("node:assert/strict");' + code]);
  const inspect = () => JSON.parse(cli(["doctor"])).checkpointLog;

  cli(["demo-setup"]);
  const log = base + "/local.jsonl";
  cli(["init-checkpoint-log", log]);
  env.ENVSHIELD_CHECKPOINT_LOG = log;
  const first = cli(["export-checkpoint"]);
  env.ENVSHIELD_RETAINED_DIR = dir;
  cli(["doctor"], /empty_retention_directory/);
  assert.deepEqual(JSON.parse(keep(first)), { event: 2, added: true });
  assert.deepEqual(JSON.parse(keep(first)), { event: 2, added: false });
  assert.equal(inspect().retainedThroughEvent, 2);
  assert.deepEqual(JSON.parse(cli(["check-retention"])), inspect());
  script(broker, `
    const file = "/drill/retained/2.json";
    assert.throws(() => fs.writeFileSync(file, "no"), {code:"EACCES"});
    assert.throws(() => fs.unlinkSync(file), {code:"EACCES"});
    assert.throws(() => fs.chmodSync(file, 0o600), {code:"EPERM"});
    assert.throws(() => fs.renameSync("/drill/retained","/drill/moved"), {code:"EACCES"});
    fs.copyFileSync("/drill/broker/state/state.db","/drill/broker/old.db");
    fs.copyFileSync("/drill/broker/local.jsonl","/drill/broker/old.jsonl");
  `);
  script(custodian, `
    assert.throws(() => fs.readFileSync("/drill/broker/state.keys/master.key"), {code:"EACCES"});
    assert.throws(() => fs.readFileSync("/drill/broker/state/state.db"), {code:"EACCES"});
  `);
  console.log("The broker cannot write, unlink or replace retained state. The custodian cannot read the key or DB.");

  const archive = base + "/old.vault", fresh = base + "/fresh.vault";
  const key = base + "/state.keys/master.key";
  cli(["backup-state", archive]);
  const rehearse = (file, failure) =>
    cli(["check-recovery", file, "--recovery-key", key], failure);
  assert.equal(JSON.parse(rehearse(archive)).scope, "separate-account");
  cli(["lockdown"]);
  assert.deepEqual(inspect(), { throughEvent: 3, currentEvent: 3, retainedThroughEvent: 2 });
  cli(["check-retention"], /retained_checkpoint_behind/);
  assert.equal(JSON.parse(cli(["backup-state", fresh])).retainedThroughEvent, 2);
  rehearse(fresh, /retained_checkpoint_behind/);
  const second = cli(["export-checkpoint"]);
  assert.deepEqual(JSON.parse(keep(second)), { event: 3, added: true });
  keep(first, /retained_checkpoint_regressed/);
  keep(second.replace(/"tag":"./, (s) => s.slice(0, -1) + (s.endsWith("0") ? "1" : "0")), /retained_event_conflict/);
  assert.equal(JSON.parse(cli(["snapshot"])).checkpointLog.retainedThroughEvent, 3);
  assert.deepEqual(JSON.parse(cli(["check-retention"])), inspect());
  script(broker, 'fs.copyFileSync("/drill/broker/old.jsonl", "/drill/broker/local.jsonl")');
  cli(["check-retention"], /checkpoint_log_behind/);
  script(broker, `
    assert.deepEqual(fs.readFileSync("/drill/broker/local.jsonl"), fs.readFileSync("/drill/broker/old.jsonl"));
  `);
  assert.equal(inspect().throughEvent, 3);
  const report = JSON.parse(rehearse(fresh));
  assert.equal(report.retainedThroughEvent, 3);
  assert(report.brokerDataMatched && report.rehearsalLocked &&
    report.inheritedSessionsRevoked && report.workspacePathsCleared && !report.restored);
  console.log("Recovery rehearsal refused lagging custody and passed after capture.");
  const restore = ["--recovery-key", key, "--apply", "--home", base + "/restored"];
  assert.equal(JSON.parse(cli(["restore-state", fresh, ...restore])).locked, true);

  script(custodian, 'fs.chmodSync("/drill/retained/3.json",0o640)');
  cli(["doctor"], /unsafe_retained_checkpoint/);
  cli(["check-retention"], /unsafe_retained_checkpoint/);
  script(custodian, 'fs.chmodSync("/drill/retained/3.json",0o440)');
  script(broker, `
    fs.copyFileSync("/drill/broker/old.db", "/drill/broker/state/state.db");
    fs.copyFileSync("/drill/broker/old.jsonl", "/drill/broker/local.jsonl");
  `);
  cli(["dashboard", "--port", "0"], /checkpoint_history_mismatch/);
  cli(["check-retention"], /checkpoint_history_mismatch/);
  rehearse(archive, /checkpoint_history_mismatch/);
  cli(["restore-state", archive, "--recovery-key", key, "--apply", "--home", base + "/stale"],
    /checkpoint_history_mismatch/);
  script(broker, `
    assert.equal(fs.existsSync("/drill/broker/stale"), false);
    assert(!fs.readdirSync("/drill/broker/state").some(f => f.endsWith(".ticket")));
  `);
  assert.deepEqual(JSON.parse(script(custodian,
    'console.log(JSON.stringify(fs.readdirSync("/drill/retained").sort()))')), ["2.json","3.json"]);
  console.log("A current snapshot restored locked. Joint rollback blocked startup and stale recovery.");
});
