import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { appleBuild, readAppleCheck, saveAppleCheck } from "../src/apple-check.mjs";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "es-apple-result-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, "apple-check.json"), build: appleBuild() };
}

test("a live check replaces the old result and never records arbitrary errors", (t) => {
  const { dir, file, build } = fixture(t);
  assert.equal(readAppleCheck(build, dir).state, "untested");
  saveAppleCheck(build, "passed", undefined, dir);
  assert.equal(readAppleCheck(build, dir).state, "passed");
  assert.equal(readAppleCheck("older-build", dir).state, "stale");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  saveAppleCheck(build, "running", undefined, dir);
  assert.equal(readAppleCheck(build, dir).state, "running");
  saveAppleCheck(build, "failed", "apple_model_manager_1008", dir);
  assert.equal(readAppleCheck(build, dir).reason, "apple_model_manager_1008");
  saveAppleCheck(build, "failed", "sensitive diagnostic", dir);
  assert.equal(readAppleCheck(build, dir).reason, "check_failed");
  assert(!fs.readFileSync(file, "utf8").includes("sensitive diagnostic"));
  assert.deepEqual(fs.readdirSync(dir), ["apple-check.json"]);
});

test("the dashboard suppresses malformed, expired and unsafe reports", (t) => {
  const { dir, file, build } = fixture(t);
  saveAppleCheck(build, "running", undefined, dir);
  const record = JSON.parse(fs.readFileSync(file));
  const write = delta => fs.writeFileSync(file, JSON.stringify({ ...record, ...delta }));
  write({ at: Date.now() - 600000 });
  assert.equal(readAppleCheck(build, dir).state, "stale");
  write({ state: "failed", reason: "unexpected text" });
  assert.deepEqual(readAppleCheck(build, dir), { state: "unreadable" });
  write({ state: "passed", extra: "private" });
  assert(!JSON.stringify(readAppleCheck(build, dir)).includes("private"));
  fs.chmodSync(file, 0o644);
  assert.equal(readAppleCheck(build, dir).state, "unreadable");
  fs.renameSync(file, file + ".other");
  fs.chmodSync(file + ".other", 0o600);
  fs.symlinkSync(file + ".other", file);
  assert.equal(readAppleCheck(build, dir).state, "unreadable");
});

test("fixed Swift inputs cannot request a live result in either flag order", () => {
  const cli = fileURLToPath(new URL("../scripts/apple-demo.mjs", import.meta.url));
  for (const args of [["--test-bridge", "--record"], ["--record", "--test-bridge"]]) {
    const result = spawnSync(process.execPath, [cli, ...args], { env: {}, timeout: 5000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr.toString(), /unexpected_arguments|expected_mac_live_run/);
  }
});
