import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ownDir } from "../src/common.mjs";

if (process.platform !== "darwin") {
  console.error("The optional Keychain module requires macOS.");
  process.exit(1);
}
const root = fileURLToPath(new URL("../", import.meta.url));
const headers = path.resolve(path.dirname(process.execPath), "../include/node");
if (!fs.existsSync(path.join(headers, "node_api.h"))) {
  console.error("Install Node with its matching Node-API headers.");
  process.exit(1);
}
const dir = path.join(root, "build");
ownDir(dir);
const temp = fs.mkdtempSync(path.join(dir, "keychain-"));
try {
  const binary = path.join(temp, "keychain.node");
  execFileSync("/usr/bin/xcrun", [
    "clang", "-arch", process.arch === "arm64" ? "arm64" : "x86_64",
    "-bundle", "-undefined", "dynamic_lookup", "-fobjc-arc", "-O2",
    "-Wall", "-Wextra", "-DNAPI_VERSION=8", "-I", headers,
    "-framework", "Foundation", "-framework", "Security",
    "-framework", "LocalAuthentication", path.join(root, "native/keychain.m"),
    "-o", binary,
  ], { stdio: "inherit", timeout: 90000 });
  fs.chmodSync(binary, 0o500);
  fs.renameSync(binary, path.join(dir, "keychain.node"));
  console.log("Built the optional EnvShield Keychain module.");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
