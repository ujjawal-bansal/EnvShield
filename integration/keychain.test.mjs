import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newFile } from "../src/common.mjs";

// An ephemeral hosted Mac is the only place this test may create an item.
// Use a unique synthetic name. No production Keychain item is modified or removed.
test("native macOS Keychain enrollment, restart and disaster recovery", (t) => {
  assert.equal(process.platform, "darwin");
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-native-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const name = "ci-" + randomBytes(12).toString("hex");
  const input = path.join(root, "recovery", "offline.key");
  fs.mkdirSync(path.dirname(input), { mode: 0o700 });
  const home = path.join(root, "state");
  const image = path.join(root, "snapshot.vault");
  const vault = path.join(root, "project.vault");
  const copy = path.join(root, "copy");
  const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
  function run(...args) {
    const env = { HOME: os.homedir(), PATH: process.env.PATH, TMPDIR: os.tmpdir() };
    return JSON.parse(execFileSync(process.execPath, [cli, ...args], {
      env, timeout: 15000, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8",
    }));
  }
  const provider = ["--home", home, "--keychain", name];
  newFile(input, randomBytes(32));
  assert(run("keychain-enroll", name, "--input", input).enrolled);
  assert.throws(
    () => run("keychain-enroll", name, "--input", input),
    (e) => e.stderr.includes("keychain_item_exists"),
  );
  assert.throws(
    () => run("doctor", "--home", home, "--keychain", name + "-missing"),
    (e) => e.stderr.includes("keychain_item_missing"),
  );
  assert(!fs.existsSync(path.join(home, "state.db")));
  const log = path.join(root, "separate", "broker.checkpoints.jsonl");
  fs.mkdirSync(path.dirname(log), { mode: 0o700 });
  run("init", ...provider);
  run("init-checkpoint-log", log, ...provider);
  provider.push("--checkpoint-log", log);
  const demo = run("demo", ...provider);
  assert.equal(demo.completed.length, 2);
  const doctor = run("doctor", ...provider);
  assert.equal(doctor.keyProvider, "macos-keychain");
  assert.equal(doctor.keyFile, null);
  assert(doctor.auditIntegrity);
  assert(doctor.checkpointLog.throughEvent > 0);
  assert.equal(doctor.checkpointLog.throughEvent, doctor.checkpointLog.currentEvent);
  assert(!fs.existsSync(home + ".keys"));
  run("backup-state", image, ...provider);
  run("backup", vault, ...provider);
  const preview = run("restore-state", image, "--recovery-key", input, "--checkpoint-log", log);
  assert(!preview.restored && preview.checkpointVerified);
  fs.unlinkSync(input);
  const rehearsal = run("check-recovery", image, "--recovery-keychain", name,
    "--home", home, "--checkpoint-log", log, "--local-only");
  assert(rehearsal.brokerDataMatched && rehearsal.rehearsalLocked && !rehearsal.restored);
  const restore = ["--recovery-keychain", name, "--apply"];
  assert(run("restore-state", image, "--home", copy, "--checkpoint-log", log, ...restore).locked);
  assert(run("doctor", "--home", copy, "--keychain", name).auditIntegrity);
  const target = path.join(root, "import");
  assert(!run("restore", vault, "--home", target, "--recovery-keychain", name).restored);
  assert.throws(
    () => run("restore", vault, "--home", target, "--recovery-keychain", name + "-missing", "--apply"),
    (e) => e.stderr.includes("keychain_item_missing"),
  );
  assert(!fs.existsSync(target));
  assert(!fs.existsSync(target + ".keys"));
  assert(run("restore", vault, "--home", target, ...restore).restored);
  assert(!fs.existsSync(copy + ".keys"));
});
