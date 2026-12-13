import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { ensure, newFile, ownDir, privateRead, token } from "./common.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = path.join(root, "build");
const filename = "apple-check.json";
const errors = new Set([
  "apple_intelligence_disabled", "device_not_eligible", "on_device_model_not_ready",
  "apple_model_manager_1008", "on_device_model_unavailable", "on_device_generation_failed",
  "apple_tool_call_failed", "apple_mcp_exchange_failed", "apple_client_interrupted",
  "incomplete_model_task", "unexpected_model_lookups", "swift_build_failed", "check_failed",
]);

// A local observation only. Neither this file nor the person running the
// example is an independent attestation authority.
export function appleBuild() {
  const hash = createHash("sha256");
  hash.update(JSON.stringify([process.version, process.arch, os.release()]));
  const src = fs.readdirSync(path.join(root, "src"))
    .filter(name => /\.(mjs|sql)$/.test(name)).sort().map(name => "src/" + name);
  for (const file of ["examples/AppleDemo.swift", "scripts/apple-demo.mjs", ...src]) {
    const data = fs.readFileSync(path.join(root, file));
    hash.update(JSON.stringify([file, data.length])).update(data);
  }
  return hash.digest("hex");
}

export function saveAppleCheck(build, state, reason, dir = directory) {
  ensure(["running", "passed", "failed"].includes(state), "invalid_apple_status");
  ownDir(dir);
  const row = { version: 1, build, state, at: Date.now() };
  if (state === "failed") row.reason = errors.has(reason) ? reason : "check_failed";
  const tmp = path.join(dir, ".apple-" + token());
  newFile(tmp, JSON.stringify(row) + "\n");
  try { fs.renameSync(tmp, path.join(dir, filename)); }
  catch (err) { fs.unlinkSync(tmp); throw err; }
}

export function readAppleCheck(build, dir = directory) {
  try {
    const parent = fs.lstatSync(dir);
    ensure(parent.isDirectory() && parent.uid === process.getuid() &&
      !(parent.mode & 0o077), "private_directory_required");
    const row = JSON.parse(privateRead(path.join(dir, filename), 1024));
    ensure(row?.version === 1 && ["running", "passed", "failed"].includes(row.state) &&
      Number.isSafeInteger(row.at) && row.at > 0 && row.at <= Date.now() &&
      (row.state === "failed" ? errors.has(row.reason) : row.reason === undefined),
      "invalid_apple_status");
    if (row.build !== build || (row.state === "running" && Date.now() - row.at > 420000))
      return { state: "stale" };
    return { state: row.state, at: row.at, ...(row.reason ? { reason: row.reason } : {}) };
  } catch (err) {
    return { state: err.code === "ENOENT" ? "untested" : "unreadable" };
  }
}

export function appleStatusReader() {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    return () => ({ state: "unsupported" });
  try {
    const build = appleBuild();
    return () => readAppleCheck(build);
  } catch {
    return () => ({ state: "unreadable" });
  }
}
