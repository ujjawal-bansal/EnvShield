import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Store } from "../src/store.mjs";
import { newFile, tx } from "../src/common.mjs";
import { backupState, restoreState } from "../src/state-backup.mjs";
import { checkCheckpoint, writeCheckpoint } from "../src/checkpoint.mjs";
import { dispatch } from "../src/broker.mjs";
import { snapshot } from "../src/overview.mjs";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-backup-"));
  const home = path.join(root, "source");
  const store = new Store(home);
  t.after(() => {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  store.demoProject();
  return {
    root, home, store, key: store.keyFile,
    file: path.join(root, "backup.vault"),
    checkpoint: path.join(root, "checkpoint.json"),
    destination: path.join(root, "new state"),
  };
}

test("online state backup carries committed policies, quotas and audit across recovery", async (t) => {
  const { store, home, key, file, checkpoint, destination } = fixture(t);
  const now = Date.now();
  const clock = () => now;
  const writer = new Store(home, { clock });
  const name = "GITHUB_TOKEN";
  const value = "synthetic-recovery-fixture";
  try {
    writer.demoProject("second");
    tx(writer.db, () => {
      writer.put("second", name, value);
      writer.run("INSERT INTO workspaces VALUES(?,?)", "demo", "/old/worktree");
    });
    writer.changeRef("second", name, "disable");
    const policy = writer.project("demo").policy;
    policy.limits.daily = 1;
    writer.approve(policy, 1);
    const grant = writer.grant("demo", "developer-agent");
    await dispatch(writer, grant.bearer, { tool: "payment_status", args: { id: 1 } });
    const history = writer.audit(-1);
    const prefix = writeCheckpoint(writer, checkpoint);
    assert(fs.statSync(path.join(home, "state.db-wal")).size > 0);
    const report = await backupState(store, file, checkpoint);
    assert.equal(report.projects, 2);
    assert.equal(report.references, 3);
    assert.equal(report.throughEvent, prefix.event);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const bytes = fs.readFileSync(file);
    for (const item of ["SQLite format 3", value, grant.bearer, name, store.master])
      assert(!bytes.includes(item));

    const preview = restoreState(file, key, { checkpoint });
    assert.equal(preview.restored, false);
    assert.equal(preview.checkpointVerified, true);
    assert(!fs.existsSync(destination));
    const result = restoreState(file, key, { checkpoint, destination });
    assert(result.restored && result.locked);
    assert.equal(fs.statSync(destination).mode & 0o777, 0o700);
    assert(!fs.existsSync(destination + ".keys"));
    assert.deepEqual(fs.readdirSync(destination), ["state.db"]);
    const restored = new Store(destination, { keyFile: key, clock });
    try {
      assert.equal(restored.project("demo").revision, 2);
      assert.deepEqual(restored.project("demo").policy, policy);
      assert.deepEqual(restored.refs("second"), writer.refs("second"));
      assert.throws(() => restored.secret("second", name), /reference_unavailable/);
      assert.deepEqual(restored.all("SELECT * FROM workspaces"), []);
      assert.deepEqual(restored.all("SELECT * FROM history"), writer.all("SELECT * FROM history"));
      assert.deepEqual(restored.all("SELECT * FROM uses"), writer.all("SELECT * FROM uses"));
      assert.deepEqual(restored.audit(-1).slice(1), history);
      assert.equal(restored.audit(1)[0].kind, "store.restored");
      for (const project of ["demo", "second"]) {
        const view = snapshot(restored, project);
        assert.equal(view.events[0].kind, "store.restored");
        assert.equal(view.counts.active, 0);
        assert.equal(view.locked, true);
      }
      assert(checkCheckpoint(restored, checkpoint).verified);
      assert(restored.verifyAudit());
      assert.throws(() => restored.grant("demo", "developer-agent"), /lockdown/);
      restored.lock(false);
      assert.throws(() => restored.session(grant.bearer), /session_revoked/);
      const fresh = restored.grant("demo", "developer-agent");
      const status = await dispatch(restored, fresh.bearer, { tool: "session_status", args: {} });
      assert.equal(status.remaining.budget, policy.limits.budget - 2);
      assert.equal(status.remaining.daily, 0);
      await assert.rejects(
        dispatch(restored, fresh.bearer, { tool: "payment_status", args: { id: 1 } }),
        /daily_quota/,
      );
    } finally {
      restored.close();
    }
    assert(writer.session(grant.bearer));
    assert.deepEqual(writer.audit(-1), history);
  } finally {
    writer.close();
  }
});

test("wrong key, changed or truncated archive and rollback leave no restored state", async (t) => {
  const { root, store, key, file, destination, checkpoint } = fixture(t);
  await backupState(store, file);
  const original = fs.readFileSync(file);
  const other = path.join(root, "different.key");
  newFile(other, randomBytes(32));
  assert.throws(() => restoreState(file, other, { destination }), /vault_authentication_failed/);
  const damaged = Buffer.from(original);
  damaged[damaged.length - 1] ^= 1;
  for (const bytes of [damaged, original.subarray(0, 20)]) {
    fs.writeFileSync(file, bytes);
    assert.throws(() => restoreState(file, key, { destination }), /vault_authentication_failed/);
    assert(!fs.existsSync(destination));
  }
  fs.writeFileSync(file, original);
  store.grant("demo", "developer-agent");
  writeCheckpoint(store, checkpoint);
  assert.throws(
    () => restoreState(file, key, { destination, checkpoint }),
    /checkpoint_history_mismatch/,
  );
  assert(!fs.existsSync(destination));
  assert(!fs.readdirSync(root).some((n) => n.startsWith(".envshield-recovery-")));
});

test("state backups never replace files, restore into existing homes or follow file symlinks", async (t) => {
  const { root, store, home, key, file, destination } = fixture(t);
  await assert.rejects(backupState(store, path.join(home, "copy")), /backup_inside_store/);
  await assert.rejects(backupState(store, path.join(home + ".keys", "copy")), /backup_in_key_directory/);
  await backupState(store, file);
  const original = fs.readFileSync(file);
  store.lock(true);
  await assert.rejects(backupState(store, file), { code: "EEXIST" });
  assert.deepEqual(fs.readFileSync(file), original);
  const link = path.join(root, "link");
  fs.symlinkSync(file, link);
  assert.throws(() => restoreState(link, key, { destination }));
  assert(!fs.existsSync(destination));
  fs.mkdirSync(destination, { mode: 0o700 });
  newFile(path.join(destination, "keep"), "original");
  assert.throws(() => restoreState(file, key, { destination }), { code: "EEXIST" });
  assert.deepEqual(fs.readdirSync(destination), ["keep"]);
  assert.equal(fs.readFileSync(path.join(destination, "keep"), "utf8"), "original");
  assert(!fs.readdirSync(home).some((name) => name.startsWith(".backup-")));
});

test("state backup checks even disabled ciphertext before publishing", async (t) => {
  const { store, file } = fixture(t);
  store.changeRef("demo", "MOCK_API_KEY", "disable");
  store.run("UPDATE secrets SET ciphertext=?", Buffer.alloc(30));
  await assert.rejects(backupState(store, file), /vault_authentication_failed/);
  assert(!fs.existsSync(file));
});

test("CLI verification needs no default home and applying requires an explicit fresh home", (t) => {
  const { root, home, key, file, destination } = fixture(t);
  const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], {
    env: { HOME: root },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 10000,
    encoding: "utf8",
  }));
  assert.throws(() => run("backup-state", file));
  assert(!fs.existsSync(path.join(root, ".envshield")));
  run("backup-state", file, "--home", home);
  const restore = (...args) => run("restore-state", file, "--recovery-key", key, ...args);
  assert.equal(restore("--dry-run").restored, false);
  assert(!fs.existsSync(path.join(root, ".envshield")));
  assert.throws(() => restore("--apply"));
  assert.throws(() => restore("--apply", "--home", destination, "--dry-run"));
  assert(!fs.existsSync(destination));
  assert(restore("--apply", "--home", destination).locked);
  const doctor = run("doctor", "--home", destination, "--key-file", key);
  assert(doctor.locked && doctor.auditIntegrity);
});

test("project previews and failed archive authentication leave the destination untouched", (t) => {
  const { root, store, file, key, destination } = fixture(t);
  const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
  store.backup("demo", file);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, "restore", file, ...args], {
    env: { HOME: root },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 10000,
    encoding: "utf8",
  }));
  const recovery = ["--recovery-key", key];
  const target = ["--home", destination];
  assert.deepEqual(run(...recovery), { project: "demo", count: 1, restored: false });
  assert(!fs.existsSync(path.join(root, ".envshield")));
  assert(!fs.existsSync(path.join(root, ".envshield.keys")));
  assert(!run(...recovery, ...target, "--dry-run").restored);
  const wrong = path.join(root, "wrong.key");
  newFile(wrong, randomBytes(32));
  assert.throws(
    () => run("--recovery-key", wrong, ...target, "--apply"),
    (error) => error.stderr.includes("vault_authentication_failed"),
  );
  assert(!fs.existsSync(destination));
  assert(!fs.existsSync(destination + ".keys"));
  assert(run(...recovery, ...target, "--apply").restored);
  const recovered = new Store(destination);
  try {
    assert.equal(recovered.refs("demo").length, 1);
    assert(recovered.verifyAudit());
  } finally {
    recovered.close();
  }
});
