import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Store } from "../src/store.mjs";
import { newFile, mac, ref } from "../src/common.mjs";
import { seal, subkey } from "../src/crypto.mjs";
import { manifest, digest } from "../src/policy.mjs";
import { upgradeCopy } from "../src/upgrade.mjs";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "envshield-integrity-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, home: path.join(root, "state") };
}
function edit(home, sql) {
  const db = new DatabaseSync(path.join(home, "state.db"));
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}
function v1(root) {
  const home = path.join(root, "v1");
  fs.mkdirSync(home, { mode: 0o700 });
  const master = randomBytes(32);
  newFile(path.join(home, "master.key"), master);
  const db = new DatabaseSync(path.join(home, "state.db"));
  try {
    db.exec(
      fs.readFileSync(new URL("../src/001.sql", import.meta.url), "utf8"),
    );
    const policy = manifest(
      "demo",
      [ref("demo", "MOCK_API_KEY")],
      ["payments.status"],
    );
    db.prepare("INSERT INTO projects VALUES(?,?,?)").run(
      "demo",
      JSON.stringify(policy),
      1,
    );
    db.prepare("INSERT INTO secrets VALUES(?,?,?,1,NULL)").run(
      "demo",
      "MOCK_API_KEY",
      seal(
        subkey(master, "vault"),
        ref("demo", "MOCK_API_KEY"),
        "synthetic-fixture",
      ),
    );
    const data = JSON.stringify({
      id: 1,
      kind: "policy.approved",
      project: "demo",
      revision: 1,
      digest: digest(policy),
    });
    db.prepare("INSERT INTO events VALUES(1,?,?)").run(
      data,
      mac(subkey(master, "audit"), data),
    );
    db.prepare(
      "INSERT INTO sessions VALUES('s','unused','demo','developer-agent',9999999999999,0,'[]',1)",
    ).run();
  } finally {
    db.close();
    master.fill(0);
  }
  fs.chmodSync(path.join(home, "state.db"), 0o600);
  return home;
}
test("fresh database separates key custody and reopens after restart", (t) => {
  const { home } = fixture(t);
  const s = new Store(home);
  assert(!fs.existsSync(path.join(home, "master.key")));
  assert.equal(fs.statSync(s.keyFile).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(s.keyFile)).mode & 0o777, 0o700);
  s.demoProject("demo");
  s.close();
  const reopened = new Store(home);
  try {
    assert.equal(reopened.project("demo").revision, 1);
    assert(reopened.verifyAudit());
  } finally {
    reopened.close();
  }
});
test("isolated database copy cannot mint a replacement key", (t) => {
  const { root, home } = fixture(t);
  const s = new Store(home);
  s.close();
  const copy = path.join(root, "copy");
  fs.cpSync(home, copy, { recursive: true });
  assert.throws(() => new Store(copy));
  assert(!fs.existsSync(copy + ".keys/master.key"));
});
test("an incorrect externally provisioned key fails even on an empty initialized store", (t) => {
  const { root, home } = fixture(t),
    file = path.join(root, "custom.key");
  newFile(file, randomBytes(32));
  new Store(home, { keyFile: file }).close();
  fs.writeFileSync(file, randomBytes(32));
  assert.throws(() => new Store(home, { keyFile: file }), /store_key_mismatch/);
});
test("supplied key permissions and placement are enforced", (t) => {
  const { root, home } = fixture(t);
  fs.mkdirSync(home, { mode: 0o700 });
  const inside = path.join(home, "wrong.key");
  newFile(inside, randomBytes(32));
  assert.throws(
    () => new Store(home, { keyFile: inside }),
    /key_inside_database_directory/,
  );
  const file = path.join(root, "wide.key");
  newFile(file, randomBytes(32));
  fs.chmodSync(file, 0o644);
  assert.throws(
    () => new Store(home, { keyFile: file }),
    /private_file_required/,
  );
});
for (const [name, sql, reason] of [
  [
    "edited event",
    "UPDATE events SET data='{}' WHERE id=1",
    "audit_integrity_failed",
  ],
  [
    "deleted audit suffix",
    "DELETE FROM events WHERE id=(SELECT MAX(id) FROM events)",
    "audit_integrity_failed",
  ],
  [
    "edited policy",
    "UPDATE projects SET revision=revision+1",
    "policy_integrity_failed",
  ],
]) {
  test(
    "dashboard startup rejects " + name + " before issuing a ticket",
    (t) => {
      const { home } = fixture(t);
      const s = new Store(home);
      s.demoProject("demo");
      s.close();
      edit(home, sql);
      const cli = fileURLToPath(
        new URL("../bin/envshield.mjs", import.meta.url),
      );
      assert.throws(
        () =>
          execFileSync(process.execPath, [cli, "dashboard", "--home", home], {
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 3000,
          }),
        (e) => e.status === 1 && e.stderr.toString().includes(reason),
      );
      assert(!fs.readdirSync(home).some((f) => f.endsWith(".ticket")));
    },
  );
}
test("live broker validates its policy signature on access", (t) => {
  const { home } = fixture(t);
  const s = new Store(home);
  try {
    s.demoProject("demo");
    s.run("UPDATE projects SET policy_tag='invalid'");
    assert.throws(
      () => s.grant("demo", "developer-agent"),
      /policy_integrity_failed/,
    );
  } finally {
    s.close();
  }
});
test("v1 upgrade authenticates the copy and revokes inherited sessions", async (t) => {
  const { root, home } = fixture(t),
    old = v1(root),
    file = path.join(old, "state.db");
  const original = fs.readFileSync(file);
  assert.throws(() => new Store(old), /legacy_store_use_upgrade_copy/);
  await upgradeCopy(old, home);
  assert.deepEqual(fs.readFileSync(file), original);
  const s = new Store(home);
  try {
    assert(s.verifyAudit());
    assert.equal(s.project("demo").revision, 1);
    assert.equal(s.one("SELECT revoked FROM sessions").revoked, 1);
    assert.equal(
      s.secret("demo", "MOCK_API_KEY").value.toString(),
      "synthetic-fixture",
    );
  } finally {
    s.close();
  }
  await assert.rejects(upgradeCopy(old, home), { code: "EEXIST" });
});
test("v1 upgrade rejects an unapproved policy and cleans only its new paths", async (t) => {
  const { root, home } = fixture(t),
    old = v1(root);
  edit(old, "UPDATE projects SET revision=2");
  await assert.rejects(upgradeCopy(old, home), /unverified_legacy_policy/);
  assert(!fs.existsSync(home));
  assert(!fs.existsSync(home + ".keys"));
  assert(fs.existsSync(path.join(old, "master.key")));
});

test("external checkpoint accepts appended events and rejects a complete older snapshot", async (t) => {
  const { root, home } = fixture(t);
  const { writeCheckpoint, checkCheckpoint } =
    await import("../src/checkpoint.mjs");
  const file = path.join(root, "checkpoint.json"),
    db = path.join(home, "state.db");
  let s = new Store(home);
  s.demoProject();
  s.close();
  const old = fs.readFileSync(db);
  s = new Store(home);
  s.grant("demo", "developer-agent");
  writeCheckpoint(s, file);
  s.grant("demo", "developer-agent");
  assert(checkCheckpoint(s, file).verified);
  s.close();
  fs.writeFileSync(db, old);
  s = new Store(home);
  try {
    assert.throws(
      () => checkCheckpoint(s, file),
      /checkpoint_history_mismatch/,
    );
  } finally {
    s.close();
  }
  const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [cli, "dashboard", "--home", home, "--checkpoint", file],
        { stdio: ["ignore", "pipe", "pipe"], timeout: 3000 },
      ),
    (e) =>
      e.status === 1 &&
      e.stderr.toString().includes("checkpoint_history_mismatch"),
  );
});

test("startup compares an older valid signed policy to the latest recorded approval", (t) => {
  const { home } = fixture(t);
  const s = new Store(home);
  s.demoProject("demo");
  const first = s.one("SELECT * FROM projects");
  const updated = JSON.parse(first.policy);
  updated.agents["developer-agent"] = ["orders.list"];
  s.approve(updated, first.revision);
  s.run(
    "UPDATE projects SET policy=?,revision=?,policy_tag=?",
    first.policy,
    first.revision,
    first.policy_tag,
  );
  s.close();
  assert.throws(() => new Store(home), /unverified_legacy_policy/);
});
