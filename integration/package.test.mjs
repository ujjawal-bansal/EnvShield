import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

test("an offline tarball supports init, preview, import and review in another project", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-install-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, "QueueLite");
  const source = fileURLToPath(new URL("../", import.meta.url));
  fs.mkdirSync(cwd);
  const env = {
    PATH: process.env.PATH, HOME: root, npm_config_cache: path.join(root, "cache"),
    ENVSHIELD_HOME: path.join(root, "broker"),
  };
  const opts = { cwd, env, encoding: "utf8", timeout: 30000, stdio: "pipe" };
  let archive = process.env.ENVSHIELD_TEST_TARBALL;
  if (!archive) {
    const [pack] = JSON.parse(execFileSync("npm", ["pack", "--offline", "--ignore-scripts",
      "--pack-destination", root, "--json"], { ...opts, cwd: source }));
    archive = path.join(root, pack.filename);
  }
  assert(path.isAbsolute(archive));
  const files = execFileSync("tar", ["-tzf", archive], opts).trim().split("\n")
    .map(name => name.replace(/^package\//, ""));
  assert(!files.some(f => /(^|\/)\.env|\.(key|node|db|vault|session|ticket|receipt|tgz)$|^build\//.test(f)));
  for (const f of ["src/001.sql", "web/app.js", "native/keychain.m", "examples/task.wasm", "src/sdk.d.ts",
    "scripts/pre-commit", "scripts/verify-razorpay.mjs"])
    assert(files.includes(f), f);
  fs.writeFileSync(path.join(cwd, "package.json"), '{"name":"queuelite","private":true}');
  execFileSync("npm", ["install", "--offline", "--ignore-scripts", "--no-fund",
    "--no-audit", archive], opts);
  const cli = (...args) => JSON.parse(execFileSync("npx",
    ["--offline", "--no-install", "envshield", ...args], opts));
  const hook = path.join(cwd, ".git", "hooks", "pre-commit");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  assert.deepEqual(cli("hook", cwd, "--apply"), { installed: true });
  assert.equal(fs.readFileSync(hook, "utf8"), fs.readFileSync(path.join(source, "scripts/pre-commit"), "utf8"));
  fs.accessSync(hook, fs.constants.X_OK);
  assert.throws(() => cli("hook", cwd, "--apply"));
  const dotenv = path.join(cwd, ".env");
  const contents = "GITHUB_TOKEN=dummy-install-fixture\n";
  fs.writeFileSync(dotenv, contents, { mode: 0o600 });
  assert.deepEqual(cli("init"), { project: "queuelite", revision: 0 });
  const receipt = path.join(root, "init.receipt");
  execFileSync("npx", ["--offline", "--no-install", "envshield", "checkpoint-receipt", "--out", receipt], opts);
  assert.equal(cli("check-receipt", "--input", receipt).throughEvent, 0);
  const preview = cli("protect");
  assert.deepEqual(preview.references, ["envshield://queuelite/GITHUB_TOKEN"]);
  assert(!fs.existsSync(path.join(cwd, "envshield.json")));
  assert.equal(cli("protect", "--apply").approved, false);
  assert.equal(fs.readFileSync(dotenv, "utf8"), contents);
  assert.equal(cli("validate", "envshield.json").valid, true);
  for (const f of preview.outputs)
    assert(!fs.readFileSync(path.join(cwd, f), "utf8").includes("dummy-install-fixture"));
  assert.throws(() => cli("grant", "--project", "queuelite"));
  cli("approve", "envshield.json", "--project", "queuelite", "--revision", "0");
  const grant = cli("grant", "--project", "queuelite", "--cap", "1");
  const config = cli("mcp-config", "--session", grant.file, "--port", "4318");
  const mcp = config.mcpServers.envshield;
  assert(path.isAbsolute(mcp.command) && path.isAbsolute(mcp.args[0]));
  assert.deepEqual(mcp.args.slice(1), ["mcp", "--session", grant.file, "--port", "4318"]);
  assert(!JSON.stringify(config).includes(JSON.parse(fs.readFileSync(grant.file)).bearer));
  const sample = 'import { createEnvShieldClient } from "envshield-local";' +
    'const client = createEnvShieldClient(); console.log(typeof client.queueSummary);';
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", sample], {
    ...opts, env: { ...env, ENVSHIELD_SESSION_FILE: grant.file },
  });
  assert.equal(output.trim(), "function");
});
