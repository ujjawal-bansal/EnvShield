import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { ensure, equal, mac, tx } from "./common.mjs";
import { manifest, validate, digest } from "./policy.mjs";
export const policyTag = (key, id, rev, json) =>
  mac(key, JSON.stringify(["policy/2", id, rev, json]));
export const tailTag = (key, id, signature) =>
  mac(key, JSON.stringify(["tail/2", id, signature]));

function auditSummary(store, approvals) {
  let id = 0,
    signature = "";
  for (const row of store.db
    .prepare("SELECT id,data,signature FROM events ORDER BY id")
    .iterate()) {
    if (
      row.id !== ++id ||
      !equal(mac(store.logKey, signature + row.data), row.signature)
    )
      return null;
    let event;
    try {
      event = JSON.parse(row.data);
    } catch {
      return null;
    }
    if (event?.id !== id) return null;
    if (approvals && event.kind === "policy.approved")
      approvals.set(event.project, event);
    signature = row.signature;
  }
  return tailTag(store.logKey, id, signature);
}

export function checkAudit(store) {
  // Both statements must observe the same SQLite snapshot when another broker writes.
  const check = () =>
    equal(
      auditSummary(store),
      store.one("SELECT tail FROM integrity WHERE id=1")?.tail,
    );
  if (store.db.isTransaction) return check();
  store.db.exec("BEGIN");
  try {
    return check();
  } finally {
    store.db.exec("ROLLBACK");
  }
}

function matchApproval(row, approvals) {
  const p = validate(JSON.parse(row.policy)),
    a = approvals.get(row.id);
  const matches = a
    ? a.revision === row.revision && a.digest === digest(p)
    : row.revision === 0 && JSON.stringify(manifest(row.id)) === row.policy;
  ensure(p.project === row.id && matches, "unverified_legacy_policy");
  approvals.delete(row.id);
}

export function openVerified(store, allowLegacy) {
  tx(store.db, () => {
    const version = store.one("PRAGMA user_version").user_version;
    ensure([0, 1, 2].includes(version), "unknown_schema_version");
    const existing = store.one(
      "SELECT 1 AS present FROM sqlite_schema WHERE type='table' LIMIT 1",
    );
    ensure(version !== 0 || !existing, "unrecognized_store");
    ensure(version !== 1 || allowLegacy, "legacy_store_use_upgrade_copy");
    const keyProof = (uuid) =>
      mac(store.logKey, JSON.stringify(["EnvShield store key v2", uuid]));
    if (version === 2) {
      const binding = store.one("SELECT uuid,proof FROM integrity WHERE id=1");
      ensure(
        binding && equal(binding.proof, keyProof(binding.uuid)),
        "store_key_mismatch",
      );
      const approvals = new Map();
      ensure(
        equal(
          auditSummary(store, approvals),
          store.one("SELECT tail FROM integrity WHERE id=1")?.tail,
        ),
        "audit_integrity_failed",
      );
      for (const row of store.db.prepare("SELECT * FROM projects").iterate()) {
        ensure(
          equal(
            row.policy_tag,
            policyTag(store.logKey, row.id, row.revision, row.policy),
          ),
          "policy_integrity_failed",
        );
        matchApproval(row, approvals);
      }
      ensure(approvals.size === 0, "missing_approved_project");
      return;
    }
    if (version === 0)
      store.db.exec(
        fs.readFileSync(new URL("./001.sql", import.meta.url), "utf8"),
      );
    const approvals = new Map(),
      tail = auditSummary(store, approvals);
    ensure(tail !== null, "audit_integrity_failed");
    store.db.exec(
      "CREATE TABLE integrity(id INTEGER PRIMARY KEY CHECK(id=1),uuid TEXT NOT NULL,proof TEXT NOT NULL,tail TEXT NOT NULL); ALTER TABLE projects ADD COLUMN policy_tag TEXT",
    );
    const uuid = randomUUID();
    store.run(
      "INSERT INTO integrity VALUES(1,?,?,?)",
      uuid,
      keyProof(uuid),
      tail,
    );
    for (const row of store.all("SELECT id,policy,revision FROM projects")) {
      matchApproval(row, approvals);
      store.run(
        "UPDATE projects SET policy_tag=? WHERE id=?",
        policyTag(store.logKey, row.id, row.revision, row.policy),
        row.id,
      );
    }
    ensure(approvals.size === 0, "missing_approved_project");
    if (version === 1) {
      store.run("UPDATE sessions SET revoked=1");
      store.event("store.upgraded", { schema: 2 });
    }
    store.db.exec("PRAGMA user_version=2");
  });
}
