import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { newFile } from "../src/common.mjs";
import { enrollMaster } from "../src/custody.mjs";
import { macKeychain } from "../src/keychain.mjs";
import { Store } from "../src/store.mjs";
import { health } from "../src/overview.mjs";
import { backupState, restoreState } from "../src/state-backup.mjs";
import { writeCheckpoint } from "../src/checkpoint.mjs";

// Only the macOS hosted runner exercises Security.framework. These tests never
// consult the developer's default keychain, including on a Mac.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-custody-"));
  const home = path.join(root, "db");
  const input = path.join(root, "offline.key");
  newFile(input, randomBytes(32));
  const items = new Map();
  const copies = [];
  const fail = (code) => {
    throw Object.assign(new Error("private test diagnostic"), { code });
  };
  t.mock.method(macKeychain, "add", (name, bytes) => {
    copies.push(bytes);
    if (items.has(name)) fail("keychain_item_exists");
    items.set(name, Buffer.from(bytes));
  });
  t.mock.method(macKeychain, "read", (name) => {
    if (name === "locked") fail("keychain_access_denied");
    if (name === "unexpected") fail("unknown_error");
    if (!items.has(name)) fail("keychain_item_missing");
    const copy = Buffer.from(items.get(name));
    copies.push(copy);
    return copy;
  });
  t.after(() => {
    for (const item of items.values()) item.fill(0);
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, home, input, items, copies };
}

test("enrollment validates input, never replaces a key and clears temporary buffers", (t) => {
  const { root, input, copies, items } = fixture(t);
  const second = path.join(root, "other.key");
  newFile(second, randomBytes(32));
  assert.deepEqual(enrollMaster("work", input), {
    enrolled: true, keyProvider: "macos-keychain",
  });
  assert.throws(() => enrollMaster("work", second), /keychain_item_exists/);
  assert.deepEqual(items.get("work"), fs.readFileSync(input));
  assert.throws(() => enrollMaster("invalid name", input), /invalid_keychain_alias/);
  fs.chmodSync(second, 0o644);
  assert.throws(() => enrollMaster("wide", second), /private_file_required/);
  fs.chmodSync(second, 0o600);
  fs.truncateSync(second, 10);
  assert.throws(() => enrollMaster("short", second), /invalid_master_key/);
  assert.equal(items.size, 1);
  assert(copies.every((value) => value.every((n) => n === 0)));
});

test("Keychain failure never creates a database, reads a fallback file or exposes diagnostics", (t) => {
  const { home, items, copies } = fixture(t);
  items.set("short", Buffer.alloc(31, 1));
  for (const [keychain, reason] of [
    ["", "invalid_keychain_alias"],
    ["missing", "keychain_item_missing"],
    ["locked", "keychain_access_denied"],
    ["short", "invalid_master_key"],
    ["unexpected", "keychain_unavailable"],
  ]) {
    assert.throws(() => new Store(home, { keychain }), { message: reason });
  }
  assert(!fs.existsSync(home + ".keys"));
  assert(!fs.existsSync(path.join(home, "state.db")));
  const original = new Store(home);
  const keyFile = original.keyFile;
  original.close();
  assert.throws(() => new Store(home, { keychain: "locked" }), /keychain_access_denied/);
  assert.throws(() => new Store(home, { keychain: "missing", keyFile }), /conflicting_key_providers/);
  items.set("wrong", randomBytes(32));
  assert.throws(() => new Store(home, { keychain: "wrong" }), /store_key_mismatch/);
  assert(copies.every((value) => value.every((n) => n === 0)));
  new Store(home).close();
});

test("Keychain mode reopens and recovers project and broker backups without a sibling key", async (t) => {
  const { root, home, input, copies } = fixture(t);
  const vault = path.join(root, "project.vault");
  const image = path.join(root, "state.vault");
  const checkpoint = path.join(root, "checkpoint");
  const destination = path.join(root, "recovered");
  const keychain = "work";
  enrollMaster(keychain, input);
  const initial = new Store(home, { keychain });
  initial.demoProject();
  initial.close();
  const store = new Store(home, { keychain });
  try {
    assert.equal(store.keyFile, null);
    assert.equal(store.keyProvider, "macos-keychain");
    assert(!fs.existsSync(home + ".keys"));
    assert(health(store, "demo").checks.find((c) => c.label === "Private broker files").ok);
    writeCheckpoint(store, checkpoint);
    store.backup("demo", vault);
    await backupState(store, image, checkpoint);
  } finally {
    store.close();
  }
  const recoveryKeychain = keychain;
  assert(restoreState(image, input, { checkpoint }).checkpointVerified);
  assert.throws(
    () => restoreState(image, input, { recoveryKeychain }),
    /conflicting_recovery_keys/,
  );
  fs.unlinkSync(input);
  const report = restoreState(image, undefined, { recoveryKeychain, checkpoint, destination });
  assert(!report.keyFileRequired && report.locked);
  const restored = new Store(destination, { keychain });
  try {
    assert(restored.verifyAudit() && restored.locked());
    assert(!fs.existsSync(destination + ".keys"));
  } finally {
    restored.close();
  }
  const target = new Store(path.join(root, "target"));
  try {
    assert.throws(() => target.restore(vault, input, true, keychain), /conflicting_recovery_keys/);
    assert(target.restore(vault, undefined, true, keychain).restored);
    assert.equal(target.refs("demo").length, 1);
    assert.throws(() => target.restore(image, undefined, false, keychain), /vault_authentication_failed/);
  } finally {
    target.close();
  }
  assert(copies.every((value) => value.every((n) => n === 0)));
});
