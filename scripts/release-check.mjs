// Build from one committed Git tree. No registry login, user npm config,
// package lifecycle hooks or network access is needed for this rehearsal.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: repo, maxBuffer: 16 * 1024 * 1024 });
const commit = git("rev-parse", "--verify", "HEAD").toString().trim();
assert.match(commit, /^[a-f0-9]{40}$/);
assert.equal(git("status", "--porcelain", "--untracked-files=no").length, 0,
  "Commit tracked changes before building the release candidate");
const files = git("ls-tree", "-r", "--name-only", "-z", commit).toString().split("\0").filter(Boolean);
for (const name of files) {
  assert(name === ".env.example" ||
    !/(^|\/)(\.env($|\.)|\.npmrc$|build\/|node_modules\/)|\.(key|ticket|session|db|vault|receipt|node|jsonl|tgz)$/.test(name),
    "Remove private files and build artifacts from the commit before packaging");
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "es-release-"));
const env = { PATH: process.env.PATH, HOME: tmp, npm_config_cache: path.join(tmp, "cache"),
  npm_config_userconfig: path.join(tmp, "empty.npmrc"), npm_config_offline: "true" };
const source = path.join(tmp, "source");
const opts = { env, cwd: tmp, encoding: "utf8", timeout: 90000 };
const sha256 = data => createHash("sha256").update(data).digest("hex");

try {
  const snapshot = git("archive", "--format=tar.gz", "--prefix=source/", commit);
  execFileSync("tar", ["-xzf", "-"], { ...opts, input: snapshot });
  const pkgFile = path.join(source, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgFile));
  const driverLock = fs.readFileSync(path.join(source, "integration/mysql-driver/package-lock.json"));
  assert.equal(JSON.parse(driverLock).packages["node_modules/mysql2"].version, pkg.peerDependencies.mysql2);
  assert.equal(pkg.private, true);
  assert.equal(pkg.name, "envshield-local");
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  delete pkg.private;
  // Keep only commands that run from files shipped in the package.
  pkg.scripts = Object.fromEntries(["demo", "build:keychain", "demo:apple", "test:swift",
    "dashboard", "verify", "verify:razorpay"].map(name => [name, pkg.scripts[name]]));
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");

  const [pack] = JSON.parse(execFileSync("npm", ["pack", "--offline", "--json",
    "--ignore-scripts", "--pack-destination", tmp], { ...opts, cwd: source }));
  assert.equal(pack.filename, pkg.name + "-" + pkg.version + ".tgz");
  const archive = path.join(tmp, pack.filename);
  const allowed = new Set(["README.md", "LICENSE", "package.json", ...pkg.files.flatMap(pattern =>
    fs.globSync(pattern, { cwd: source }))]);
  assert.deepEqual(pack.files.map(entry => entry.path).sort(), [...allowed].sort());
  for (const name of allowed) {
    assert(files.includes(name) && fs.lstatSync(path.join(source, name)).isFile());
  }
  const bytes = fs.readFileSync(archive);
  const digest = "sha512-" + createHash("sha512").update(bytes).digest("base64");
  assert.equal(pack.integrity, digest);
  execFileSync(process.execPath, ["--test", "integration/package.test.mjs"], {
    ...opts, cwd: source, env: { ...env, ENVSHIELD_TEST_TARBALL: archive }, stdio: "inherit",
  });
  const report = JSON.parse(execFileSync("npm", ["publish", archive, "--dry-run", "--offline",
    "--access=public", "--registry=https://registry.npmjs.org/", "--ignore-scripts", "--json"], opts));
  // npm versions return a single report or a map keyed by package name.
  const preview = report[pkg.name] ?? report;
  assert.equal(preview.name, pkg.name);
  assert.equal(preview.version, pkg.version);
  assert.equal(preview.integrity, digest);

  const sourceFile = "EnvShield-" + commit.slice(0, 12) + "-source.tar.gz";
  const evidence = {
    commit, source: "https://github.com/ujjawal-bansal/EnvShield/tree/" + commit,
    node: process.version, npm: execFileSync("npm", ["--version"], opts).trim(),
    name: pkg.name, version: pkg.version, files: [...allowed].sort(),
    peerDependencies: pkg.peerDependencies, peerDependenciesMeta: pkg.peerDependenciesMeta,
    mysqlIntegrationLockSha256: sha256(driverLock),
    integrity: digest, offlineInstall: "passed", publishDryRun: "passed",
    registryPublication: "not performed", independentReview: "pending",
  };
  const output = path.join(repo, "build");
  fs.mkdirSync(output, { recursive: true, mode: 0o700 });
  assert(fs.lstatSync(output).isDirectory());
  const dir = fs.mkdtempSync(path.join(output, "candidate-" + commit.slice(0, 12) + "-"));
  const artifacts = [[pack.filename, bytes], [sourceFile, snapshot],
    ["review.json", JSON.stringify(evidence, null, 2) + "\n"]];
  const sums = artifacts.map(([name, data]) => sha256(data) + "  " + name + "\n").join("");
  for (const [name, data] of [...artifacts, ["SHA256SUMS", sums]])
    fs.writeFileSync(path.join(dir, name), data, { flag: "wx", mode: 0o600 });
  console.log("Offline install and npm publish dry run passed. Nothing was published.");
  console.log(dir);
  console.log(sums.trim());
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
